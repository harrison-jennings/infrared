import { describe, expect, it } from "vitest";
import { BUILT_IN_PROVIDER_IDS, builtInProvider, providerDirectory } from "../../shared/providers";
import type { RunRecord } from "../../shared/records";
import type { FeedStatus, StoredComponent } from "../db/providers";
import {
  deliveryAttachments,
  repositoryAttachments,
  runtimeAttachments,
  scheduledItems,
} from "./attached";
import type { ProviderData } from "./provider-status";

const NOW = Date.parse("2026-11-29T12:00:00Z");
const fresh: FeedStatus = {
  lastReadAt: "2026-11-29T11:58:00Z",
  lastAttemptAt: "2026-11-29T11:58:00Z",
  failures: 0,
  problem: null,
  httpStatus: null,
};
const component = (provider: StoredComponent["provider"], name: string): StoredComponent => ({
  provider,
  name,
  state: "operational",
  changedAt: "2026-11-29T10:00:00Z",
});

function data(components: StoredComponent[]): ProviderData {
  return {
    directory: providerDirectory(BUILT_IN_PROVIDER_IDS.map((id) => builtInProvider(id))),
    statuses: { cloudflare: fresh, github: fresh },
    components,
    events: [],
    now: NOW,
  };
}

function run(overrides: Partial<RunRecord>): RunRecord {
  return {
    id: "r",
    node: "repo",
    kind: "scheduled",
    name: "Weekly check",
    number: 7,
    state: "passed",
    branch: "main",
    startedAt: "2026-11-29T09:00:00Z",
    endedAt: "2026-11-29T09:02:00Z",
    sha: null,
    steps: [],
    failedStep: null,
    errors: [],
    url: "https://github.com/example/site/actions/runs/7",
    version: null,
    ...overrides,
  };
}

describe("runtimeAttachments", () => {
  it("lists bindings, then cron triggers, with a chip only for a component the page lists", () => {
    const items = runtimeAttachments(
      "worker",
      [
        { node: "worker", type: "schedule", name: "17 3 * * *" },
        { node: "worker", type: "d1", name: "SESSIONS_DB" },
        { node: "worker", type: "kv", name: "CACHE" },
      ],
      data([component("cloudflare", "D1")]),
    );
    expect(items.map((item) => item.kind)).toEqual(["binding", "binding", "cron"]);
    const [d1, kv, cron] = items;
    expect(d1).toMatchObject({ type: "d1", name: "SESSIONS_DB" });
    expect(d1?.kind === "binding" ? d1.providerStatus.map((view) => view.provider) : []).toEqual([
      "cloudflare",
    ]);
    // Workers KV isn't on this status page, so no chip claims anything about it.
    expect(kv?.kind === "binding" ? kv.providerStatus : null).toEqual([]);
    expect(cron).toEqual({
      kind: "cron",
      id: "worker:cron:17 3 * * *",
      schedule: "17 3 * * *",
      heartbeat: null,
    });
  });
});

/** Workflows by name, each with its runs newest first. */
const workflows = (...runs: RunRecord[][]) =>
  new Map(runs.map((list) => [list[0]?.name ?? "", list] as const));

/** Weekly runs of one workflow, the newest `newestDaysAgo` days before NOW. */
function weekly(name: string, count: number, newestDaysAgo: number): RunRecord[] {
  return Array.from({ length: count }, (_, index) => {
    const start = NOW - (newestDaysAgo + 7 * index) * 86_400_000;
    return run({
      id: `${name}-${String(index)}`,
      name,
      startedAt: new Date(start).toISOString(),
      endedAt: new Date(start + 120_000).toISOString(),
    });
  });
}

describe("repositoryAttachments", () => {
  it("gives each scheduled workflow its newest run, timed by its end, or its start while running", () => {
    const items = repositoryAttachments(
      "repo",
      workflows([run({})], [run({ name: "Nightly", state: "running", endedAt: null })]),
      data([component("github", "Actions")]),
      NOW,
      true,
    );
    expect(items).toMatchObject([
      { kind: "workflow", name: "Weekly check", state: "passed", at: "2026-11-29T09:02:00Z" },
      { kind: "workflow", name: "Nightly", state: "running", at: "2026-11-29T09:00:00Z" },
    ]);
    expect(
      items[0]?.kind === "workflow" ? items[0].providerStatus.map((view) => view.provider) : [],
    ).toEqual(["github"]);
  });

  it("marks a workflow missed once well overdue, but only from fresh records", () => {
    const quiet = workflows(weekly("Spec check", 8, 13));
    expect(repositoryAttachments("repo", quiet, data([]), NOW, true)).toMatchObject([
      { name: "Spec check", missedDue: new Date(NOW - 6 * 86_400_000).toISOString() },
    ]);
    expect(repositoryAttachments("repo", quiet, data([]), NOW, false)).toMatchObject([
      { name: "Spec check", missedDue: null },
    ]);
  });
});

describe("scheduledItems", () => {
  it("adds a header item for a failed scheduled workflow, and nothing for any other state", () => {
    expect(
      scheduledItems(
        "repo",
        workflows(
          [run({ state: "failed" })],
          [run({ name: "Nightly" })],
          [run({ name: "Hourly", state: "running", endedAt: null })],
        ),
        NOW,
      ),
    ).toEqual([
      { kind: "scheduled-failed", node: "repo", label: "Weekly check", at: "2026-11-29T09:02:00Z" },
    ]);
  });

  it("takes a newer run by hand as the latest result", () => {
    const runs = weekly("Audit", 8, 3);
    runs[0] = { ...(runs[0] ?? run({})), state: "failed" };
    const byHand = run({
      id: "by-hand",
      name: "Audit",
      byHand: true,
      startedAt: new Date(NOW - 86_400_000).toISOString(),
      endedAt: new Date(NOW - 86_400_000 + 120_000).toISOString(),
    });
    expect(scheduledItems("repo", workflows(runs), NOW)).toMatchObject([
      { kind: "scheduled-failed", label: "Audit" },
    ]);
    expect(scheduledItems("repo", workflows([byHand, ...runs]), NOW)).toEqual([]);
    expect(
      repositoryAttachments("repo", workflows([byHand, ...runs]), data([]), NOW, true),
    ).toMatchObject([{ name: "Audit", state: "passed", missedDue: null, byHand: true }]);
    expect(
      repositoryAttachments("repo", workflows(runs), data([]), NOW, true)[0],
    ).not.toHaveProperty("byHand");
  });

  it("never lets a run by hand hide a missed schedule", () => {
    const runs = weekly("Spec check", 8, 13);
    const byHand = run({
      id: "by-hand",
      name: "Spec check",
      byHand: true,
      startedAt: new Date(NOW - 3_600_000).toISOString(),
      endedAt: new Date(NOW - 3_480_000).toISOString(),
    });
    const due = new Date(NOW - 6 * 86_400_000).toISOString();
    expect(scheduledItems("repo", workflows([byHand, ...runs]), NOW)).toEqual([
      { kind: "scheduled-missed", node: "repo", label: "Spec check", due },
    ]);
    expect(
      repositoryAttachments("repo", workflows([byHand, ...runs]), data([]), NOW, true),
    ).toMatchObject([{ name: "Spec check", missedDue: due }]);
  });

  it("says a workflow was missed in place of its last run failing", () => {
    const runs = weekly("Spec check", 8, 13);
    runs[0] = { ...(runs[0] ?? run({})), state: "failed" };
    expect(scheduledItems("repo", workflows(runs), NOW)).toEqual([
      {
        kind: "scheduled-missed",
        node: "repo",
        label: "Spec check",
        due: new Date(NOW - 6 * 86_400_000).toISOString(),
      },
    ]);
  });
});

describe("deliveryAttachments", () => {
  it("lists a delivery's declared schedules, as written", () => {
    expect(
      deliveryAttachments({
        id: "dataform",
        kind: "delivery",
        reportedBy: null,
        tool: null,
        label: "Production release",
        pipeline: "dataform",
        providers: [],
        source: null,
        schedules: [{ name: "Compile main", cron: "0 9 * * *", timezone: "Australia/Melbourne" }],
      }),
    ).toEqual([
      {
        kind: "schedule",
        id: "dataform:schedule:Compile main",
        name: "Compile main",
        cron: "0 9 * * *",
        timezone: "Australia/Melbourne",
      },
    ]);
  });
});
