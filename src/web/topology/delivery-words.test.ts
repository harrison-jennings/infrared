import { describe, expect, it } from "vitest";
import type {
  DeliveryLineView,
  ListingState,
  HeartbeatLineView,
  HeartbeatShownState,
} from "../../shared/api";
import type { CertificateView, HostDomainView, RunView } from "../../shared/api";
import {
  ageText,
  attachedWords,
  cadenceWords,
  missedWords,
  certificateExpiryText,
  certificateSawFact,
  certificateWarningText,
  deliveryWords,
  domainReadWords,
  domainSawFacts,
  domainWarningText,
  durationOf,
  ciStageWord,
  firstCheckWords,
  isNotable,
  heartbeatStatus,
  itemWords,
  runDuration,
  listingPartWords,
  liveWords,
  publishedWords,
  renewsText,
  scheduleWords,
  stagesLabel,
  versionStageWord,
  pullRequestCiWords,
  runMeta,
  runRelation,
  runStage,
  siteName,
  stepsLabel,
  stillOn,
  versionMeta,
} from "./delivery-words";
import { clockOrDay } from "./provider-words";

const NOW = new Date(2026, 10, 29, 23, 0).getTime();
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const SHA = "4d7e2b9".padEnd(40, "0");
const text = (view: DeliveryLineView) => deliveryWords(view, NOW).text;

describe("ageText", () => {
  it("uses one unit", () => {
    expect(ageText(ago(41_000), NOW)).toBe("41 s");
    expect(ageText(ago(12 * 60_000), NOW)).toBe("12 min");
    expect(ageText(ago(3 * 3_600_000), NOW)).toBe("3 h");
    expect(ageText(ago(7 * 86_400_000), NOW)).toBe("7 d");
  });
});

describe("deliveryWords", () => {
  it("words a repository's CI or, without a verdict, its newest commit", () => {
    expect(text({ line: "ci", state: "passed", branch: "main", sha: SHA })).toBe(
      "CI passing · main 4d7e2b9",
    );
    expect(text({ line: "ci", state: "failed", branch: "main", sha: SHA })).toBe(
      "CI failing · main 4d7e2b9",
    );
    expect(text({ line: "ci", state: "running", branch: "main", sha: SHA })).toBe(
      "CI running · main 4d7e2b9",
    );
    expect(text({ line: "check", state: "failed", branch: "main", sha: SHA })).toBe(
      "Check failing · main 4d7e2b9",
    );
    expect(text({ line: "commit", branch: "main", sha: SHA, at: ago(15 * 60_000) })).toBe(
      "main 4d7e2b9 · 15 min ago",
    );
  });

  it("words a delivery's newest deploy in each state", () => {
    const deploy = (state: "passed" | "failed" | "running" | "queued" | "cancelled") =>
      text({ line: "deploy", state, sha: SHA, at: ago(state === "running" ? 41_000 : 3_600_000) });
    expect(deploy("passed")).toBe("Deployed 4d7e2b9 · 1 h ago");
    expect(deploy("failed")).toBe("Failed 4d7e2b9 · 1 h ago");
    expect(deploy("cancelled")).toBe("Cancelled 4d7e2b9 · 1 h ago");
    expect(deploy("running")).toBe("Deploying 4d7e2b9 · 41 s");
    expect(deploy("queued")).toBe("Queued 4d7e2b9");
  });

  it("words a runtime's version, nothing stored, and a connector that hasn't read", () => {
    expect(text({ line: "version", sha: SHA, version: null, at: ago(7 * 86_400_000) })).toBe(
      "Version 4d7e2b9 · 7 d",
    );
    // From Cloudflare, with no known commit: the Worker version's own ID.
    expect(
      text({
        line: "version",
        sha: null,
        version: "90c180ed-1111-4000-8000-000000000000",
        at: ago(8 * 3_600_000),
      }),
    ).toBe("Version 90c180ed · 8 h");
    expect(text({ line: "none", what: "deploys" })).toBe("No deploys in 90 days");
    expect(text({ line: "stale", connector: "GitHub", since: null })).toBe("GitHub not read yet");
    expect(text({ line: "stale", connector: "GitHub", since: ago(3_600_000) })).toMatch(
      /^GitHub not read since \S/,
    );
  });

  it("says what's known of a listing against its release", () => {
    const listing = (state: ListingState) =>
      deliveryWords({ line: "listing", state, version: "1.1.7", release: "v1.1.8", at: null }, NOW);
    expect(listing("publishing")).toMatchObject({
      tone: "queued",
      text: "1.1.7 live · v1.1.8 publishing",
    });
    expect(listing("pending")).toMatchObject({
      tone: "none",
      text: "1.1.7 live · v1.1.8 not listed yet",
    });
    expect(listing("behind")).toMatchObject({
      tone: "attention",
      text: "1.1.7 live · release is v1.1.8",
    });
  });

  it("sets each commit apart, so it can be shown in the monospaced face", () => {
    expect(
      deliveryWords({ line: "ci", state: "passed", branch: "main", sha: SHA }, NOW).parts,
    ).toEqual(["CI passing", "·", "main", { sha: "4d7e2b9" }]);
  });

  it("gives each line its icon, and marks failed and in-progress lines as notable", () => {
    const tone = (view: DeliveryLineView) => deliveryWords(view, NOW).tone;
    expect(tone({ line: "deploy", state: "failed", sha: SHA, at: null })).toBe("failed");
    expect(tone({ line: "commit", branch: "main", sha: SHA, at: ago(0) })).toBe("commit");
    expect(tone({ line: "stale", connector: "GitHub", since: null })).toBe("stale");
    expect(isNotable("failed")).toBe(true);
    expect(isNotable("running")).toBe(true);
    expect(isNotable("operational")).toBe(false);
  });
});

const run = (overrides: Partial<RunView>): RunView => ({
  id: "actions:1:1",
  node: "deploy",
  kind: "deploy",
  name: "Deploy",
  number: 182,
  state: "failed",
  branch: "main",
  startedAt: ago(15 * 60_000),
  endedAt: ago(15 * 60_000 - 192_000),
  sha: SHA,
  steps: [],
  failedStep: null,
  errors: [],
  url: null,
  version: null,
  reference: { kind: "run", id: "#182" },
  message: null,
  commitUrl: null,
  ...overrides,
});

describe("panel wording", () => {
  it("says how long a run took, and its stage", () => {
    expect(durationOf(ago(49_000), ago(0))).toBe("49 s");
    expect(durationOf(ago(192_000), ago(0))).toBe("3 min 12 s");
    expect(durationOf(ago(120_000), ago(0))).toBe("2 min");
    expect(durationOf(ago(0), null)).toBeNull();
    expect(runStage(run({}), NOW)).toBe("Failed · 3 min 12 s");
    expect(runStage(run({ state: "running", endedAt: null, startedAt: ago(41_000) }), NOW)).toBe(
      "Running · 41 s",
    );
    expect(runStage(run({ state: "queued", endedAt: null }), NOW)).toBe("Waiting");
    expect(runStage(run({ state: "skipped" }), NOW)).toBe("Skipped");
  });

  it("refers to a run as the provider does", () => {
    expect(runMeta(run({}), NOW)).toEqual({ term: "Run", detail: "#182 on main · 3 min 12 s" });
    const building = runMeta(
      run({ reference: { kind: "build", id: "17f71da7" }, state: "running", endedAt: null }),
      NOW,
    );
    expect(building?.term).toBe("Build");
    expect(building?.detail).toMatch(/^17f71da7 on main · started \S/);
    expect(runMeta(run({ reference: null }), NOW)).toBeNull();
    expect(versionMeta("8745f0c9-1111-4000-8000-000000000000", "site")).toBe("8745f0c9 on site");
  });

  it("says what a runtime still serves, with the comma against the commit", () => {
    expect(stillOn("relay", { sha: SHA, at: ago(2 * 86_400_000) }, NOW)?.text).toBe(
      "relay is still on 4d7e2b9, deployed 2 d ago.",
    );
    expect(stillOn("relay", { sha: null, at: null }, NOW)).toBeNull();
  });

  it("names known sites, and steps for screen readers", () => {
    expect(siteName("https://github.com/o/r/actions/runs/1")).toBe("GitHub");
    expect(siteName("https://dash.cloudflare.com/x/builds/y")).toBe("Cloudflare");
    expect(siteName("https://ci.example.com/run/1")).toBe("ci.example.com");
    expect(
      stepsLabel([
        { name: "Test", state: "passed" },
        { name: "Deploy Worker", state: "failed" },
        { name: "Smoke test", state: "skipped" },
      ]),
    ).toBe("Steps: 1 passed, Deploy Worker failed, 1 skipped");
  });

  it("relates a provider event's start to the run's, and words a pull request's CI", () => {
    expect(runRelation(ago(20 * 60_000), ago(14 * 60_000))).toBe(
      "Began 6 min before this run started",
    );
    expect(runRelation(ago(10 * 60_000), ago(14 * 60_000))).toBe(
      "Began 4 min after this run started",
    );
    expect(runRelation(ago(0), ago(0))).toBe("Began as this run started");
    expect(pullRequestCiWords("passing", SHA)?.text).toBe("CI passing · 4d7e2b9");
    expect(pullRequestCiWords("none", SHA)).toBeNull();
  });
});

describe("heartbeat wording", () => {
  const line = (state: HeartbeatShownState, extra: Partial<HeartbeatLineView> = {}) => ({
    id: "session-cleanup",
    label: "Session cleanup",
    state,
    due: ago(3_600_000),
    at: ago(3_598_600),
    durationMs: 1_400,
    ...extra,
  });
  const due = clockOrDay(ago(3_600_000), NOW);

  it("says how long a run took", () => {
    expect(runDuration(1_400)).toBe("1.4 s");
    expect(runDuration(52_000)).toBe("52 s");
    expect(runDuration(184_000)).toBe("3 min");
  });

  it("words each state of a heartbeat's newest run from fixed templates", () => {
    const words = (state: HeartbeatShownState, extra: Partial<HeartbeatLineView> = {}) => {
      const status = heartbeatStatus(line(state, extra), NOW);
      return [status.tone, status.text];
    };
    expect(words("ran")).toEqual(["operational", `Reported ${due} · 1.4 s`]);
    expect(words("ran", { durationMs: null })).toEqual(["operational", `Reported ${due}`]);
    expect(words("late", { at: ago(60_000) })).toEqual([
      "attention",
      `Late · reported ${clockOrDay(ago(60_000), NOW)}`,
    ]);
    expect(words("missed")).toEqual(["failed", `Missed ${due}`]);
    expect(words("failed")).toEqual(["failed", `Failed ${due}`]);
    expect(words("running", { at: ago(120_000) })).toEqual(["running", "Started 2 min ago"]);
    expect(words("waiting", { due: null, at: null })).toEqual(["none", "Not reported yet"]);
  });

  it("names a heartbeat's row, with its schedule as written", () => {
    const merged = attachedWords(
      { kind: "cron", id: "c", schedule: "17 3 * * *", heartbeat: line("missed") },
      NOW,
    );
    expect([merged.name, merged.detail, merged.status.text]).toEqual([
      "Session cleanup",
      "17 3 * * *",
      `Missed ${due}`,
    ]);
    const own = attachedWords(
      { kind: "heartbeat", id: "h", schedule: "Every 6 h", heartbeat: line("ran") },
      NOW,
    );
    expect([own.name, own.detail]).toEqual(["Session cleanup", "Every 6 h"]);
  });

  it("puts a missed or failed heartbeat in its project's header", () => {
    const item = {
      node: "w",
      heartbeat: "h",
      label: "Session cleanup",
      due: ago(19 * 3_600_000),
    };
    expect(itemWords({ kind: "heartbeat-missed", ...item }, NOW)).toBe(
      "Session cleanup missed · due 19 h ago",
    );
    expect(itemWords({ kind: "heartbeat-failed", ...item }, NOW)).toBe(
      "Session cleanup failed · due 19 h ago",
    );
  });
});

describe("change wording", () => {
  it("words a project's header items in their nodes' words", () => {
    expect(
      itemWords({ kind: "deploy-failed", node: "d", label: "Deploy", at: ago(12 * 60_000) }, NOW),
    ).toBe("Deploy failed · 12 min ago");
    expect(
      itemWords({ kind: "ci-failing", node: "r", branch: "main", at: ago(4 * 60_000) }, NOW),
    ).toBe("CI failing on main · 4 min");
    expect(itemWords({ kind: "check-failing", node: "r", branch: "main", at: null }, NOW)).toBe(
      "Check failing on main",
    );
    expect(
      itemWords(
        { kind: "scheduled-failed", node: "r", label: "Weekly check", at: ago(3 * 3_600_000) },
        NOW,
      ),
    ).toBe("Weekly check failed · 3 h ago");
  });

  it("words attached items: what each is, and only a workflow's own run as status", () => {
    const binding = attachedWords(
      { kind: "binding", id: "b", type: "d1", name: "SESSIONS_DB", providerStatus: [] },
      NOW,
    );
    expect([binding.name, binding.detail, binding.status.text]).toEqual([
      "SESSIONS_DB",
      "D1 binding",
      "Not monitored",
    ]);
    const cron = attachedWords(
      { kind: "cron", id: "c", schedule: "17 3 * * *", heartbeat: null },
      NOW,
    );
    expect([cron.name, cron.detail, cron.status.text]).toEqual([
      "17 3 * * *",
      "Cron Trigger",
      "Not monitored",
    ]);
    const workflow = (state: RunView["state"], at: string | null) =>
      attachedWords(
        {
          kind: "workflow",
          id: "w",
          name: "Weekly check",
          state,
          at,
          url: null,
          missedDue: null,
          providerStatus: [],
        },
        NOW,
      ).status;
    expect(workflow("passed", ago(3 * 3_600_000))).toMatchObject({
      tone: "operational",
      text: "Passed · 3 h ago",
    });
    expect(workflow("failed", ago(12 * 60_000)).text).toBe("Failed · 12 min ago");
    expect(workflow("running", ago(41_000)).text).toBe("Running · 41 s");
    expect(workflow("queued", ago(5_000)).text).toBe("Waiting");
  });

  it("words a missed workflow's panel line with a run by hand since, never in place of the miss", () => {
    const due = ago(6 * 86_400_000);
    const run = {
      state: "passed" as const,
      startedAt: ago(2 * 86_400_000 + 120_000),
      endedAt: ago(2 * 86_400_000),
    };
    expect(missedWords(due, run, NOW)).toBe("Missed · due 6 d ago");
    expect(missedWords(due, { ...run, byHand: true }, NOW)).toBe(
      "Missed · due 6 d ago · passed by hand 2 d ago",
    );
    expect(missedWords(due, { ...run, state: "failed", byHand: true }, NOW)).toBe(
      "Missed · due 6 d ago · failed by hand 2 d ago",
    );
  });

  it("words a declared schedule as a daily time where it is one, else its cron", () => {
    expect(scheduleWords("0 9 * * *", "Australia/Melbourne")).toBe("Daily 09:00 · Melbourne");
    expect(scheduleWords("30 7 * * *", "America/New_York")).toBe("Daily 07:30 · New York");
    expect(scheduleWords("0 10 * * 1-5", null)).toBe("0 10 * * 1-5 · UTC");
    const item = attachedWords(
      { kind: "schedule", id: "s", name: "Compile main", cron: "0 9 * * *", timezone: null },
      NOW,
    );
    expect([item.name, item.detail, item.status.text]).toEqual([
      "Compile main",
      "Daily 09:00 · UTC",
      "Not monitored",
    ]);
  });

  it("words a missed workflow by when its run was due, on the map, the header and its panel", () => {
    const missed = attachedWords(
      {
        kind: "workflow",
        id: "w",
        name: "Spec check",
        state: "passed",
        at: ago(13 * 86_400_000),
        url: null,
        missedDue: ago(6 * 86_400_000),
        providerStatus: [],
      },
      NOW,
    ).status;
    expect(missed).toMatchObject({ tone: "attention", text: "Missed · due 6 d ago" });
    expect(
      itemWords(
        { kind: "scheduled-missed", node: "r", label: "Spec check", due: ago(6 * 86_400_000) },
        NOW,
      ),
    ).toBe("Spec check missed · due 6 d ago");
    expect(
      cadenceWords(
        { everyMs: 7 * 86_400_000, recent: Array.from({ length: 8 }) },
        ago(13 * 86_400_000),
        NOW,
      ),
    ).toBe("Every 7 d, from its last 8 runs · last ran 13 d ago");
    expect(cadenceWords({ everyMs: null, recent: [1] }, ago(3_600_000), NOW)).toBeNull();
  });

  it("words a change's stages, versions, first checks and liveness", () => {
    const stages = {
      ci: "passed",
      deploy: "failed",
      version: "skipped",
      check: "skipped",
      release: null,
    } as const;
    expect(stagesLabel(stages)).toBe(
      "CI passed, Deploy failed, Version skipped, First check skipped",
    );
    expect(stagesLabel({ ...stages, release: "failed" })).toBe(
      "CI passed, Deploy failed, Version skipped, First check skipped, Release failed",
    );
    // Stages a project can't produce get no dot.
    expect(stagesLabel({ ...stages, ci: null, check: null })).toBe(
      "Deploy failed, Version skipped",
    );
    expect(versionStageWord(stages)).toBe("No new version");
    expect(firstCheckWords({ outcome: "success", checkedAt: ago(0), secondsAfter: 38 })).toBe(
      "Passed 38 s after deploy",
    );
    expect(firstCheckWords(null, true)).toBe("Waiting");
    expect(firstCheckWords(null)).toBe("Skipped");
    expect(ciStageWord("not-run", "main")).toBe("Not run on main");
    expect(ciStageWord("not-run", null)).toBe("Not run");
    expect(ciStageWord("skipped", "main")).toBe("Skipped");
    expect(
      stagesLabel({ ci: "not-run", deploy: "passed", version: null, check: null, release: null }),
    ).toBe("CI not run, Deploy passed");
    expect(publishedWords({ listed: 1, of: 2 })).toBe("On 1 of 2 listings");
    const part = { version: "1.1.8", listed: false, live: "1.1.7", waiting: false };
    expect(listingPartWords(part)).toBe("Not published · still 1.1.7");
    expect(listingPartWords({ ...part, waiting: true })).toBe("Not listed yet");
    expect(listingPartWords({ ...part, version: null, waiting: true })).toBe("Waiting");
    expect(listingPartWords({ ...part, listed: true, live: "1.1.8" })).toBe("Live");
    expect(listingPartWords({ ...part, listed: true, live: "1.1.9" })).toBe("Published");
    expect(liveWords({ serving: 2, of: 2 })).toBe("Live on 2 of 2 runtimes");
    expect(liveWords({ serving: 0, of: 1 })).toBe("Live on 0 of 1 runtime");
  });
});

describe("domain wording", () => {
  const DAY = 86_400_000;
  const ahead = (ms: number) => new Date(NOW + ms).toISOString();

  it("says when a domain renews, or how long ago it lapsed", () => {
    expect(renewsText(ahead(9 * DAY + 60_000), NOW)).toBe("Renews in 9 d");
    expect(renewsText(ahead(3_600_000), NOW)).toBe("Renews today");
    expect(renewsText(ago(3_600_000), NOW)).toBe("Lapsed today");
    expect(renewsText(ago(3 * DAY + 60_000), NOW)).toBe("Lapsed 3 d ago");
  });

  it("words each warning, on its endpoint's row and in its project's header", () => {
    const expiring = {
      kind: "expiring" as const,
      at: ahead(9 * DAY + 60_000),
      source: "registry" as const,
    };
    const servers = { kind: "name-servers" as const, at: ago(2 * DAY) };
    expect(domainWarningText(expiring, NOW)).toBe("Renews in 9 d");
    expect(domainWarningText(servers, NOW)).toBe("Name servers changed · 2 d ago");
    expect(domainWarningText({ kind: "dnssec" }, NOW)).toBe("DNSSEC broken");
    expect(
      itemWords(
        {
          kind: "domain-warning",
          node: "e",
          monitor: "m",
          domain: "example.com",
          warning: servers,
        },
        NOW,
      ),
    ).toBe("example.com name servers changed · 2 d ago");
    expect(
      attachedWords(
        {
          kind: "domain",
          id: "e:domain:dnssec",
          domain: "example.com",
          warning: { kind: "dnssec" },
        },
        NOW,
      ),
    ).toEqual({
      name: "example.com",
      detail: "Domain",
      status: expect.objectContaining({ tone: "attention", text: "DNSSEC broken" }) as unknown,
    });
  });

  it("says what DNS last said about a failing endpoint's domain", () => {
    const domain: HostDomainView = {
      name: "example.com",
      hosts: [{ host: "www.example.com", resolves: false }],
      nameServers: ["ns1.example.net"],
      nameServersSince: ago(400 * DAY),
      nameServersChangedAt: ago(2 * DAY),
      dnssec: "broken",
      expires: { at: ahead(9 * DAY + 60_000), source: "registry" },
      registrar: null,
      statuses: [],
      dns: {
        readAt: ago(2 * 3_600_000),
        attemptedAt: ago(2 * 3_600_000),
        problem: null,
        stale: false,
      },
      registration: { readAt: null, attemptedAt: null, problem: null, stale: true, server: null },
      host: "www.example.com",
      resolves: false,
      warnings: [
        { kind: "expiring", at: ahead(9 * DAY + 60_000), source: "registry" },
        { kind: "dnssec" },
        { kind: "name-servers", at: ago(2 * DAY) },
      ],
    };
    expect(domainSawFacts(domain, NOW)).toEqual([
      { label: "DNS", text: "www.example.com has no address · read 2 h ago", tone: "outage" },
      { label: "DNSSEC", text: "Broken: answers fail validation", tone: "outage" },
      { label: "Domain", text: "example.com renews in 9 d; name servers changed · 2 d ago" },
    ]);
    // Before DNS has answered, there's nothing to say about it.
    expect(
      domainSawFacts(
        {
          ...domain,
          resolves: null,
          dnssec: null,
          warnings: [],
          dns: { readAt: null, attemptedAt: null, problem: null, stale: true },
        },
        NOW,
      ),
    ).toEqual([]);
  });
});

describe("domainReadWords", () => {
  const MIN = 60_000;
  const HOUR = 60 * MIN;

  it("says when a read last answered, and nothing more while it's current", () => {
    expect(
      domainReadWords(
        "DNS",
        { readAt: ago(2 * HOUR), attemptedAt: ago(2 * HOUR), problem: null, stale: false },
        NOW,
      ),
    ).toEqual({ tone: "operational", state: "Read 2 h ago", reason: null, retry: null });
  });

  it("keeps a failed try that is being retried plain, saying why without the source's name", () => {
    expect(
      domainReadWords(
        "Registration",
        {
          readAt: ago(25 * HOUR),
          attemptedAt: ago(50 * MIN),
          problem: "Registration read failed · HTTP 429",
          stale: false,
        },
        NOW,
      ),
    ).toEqual({
      tone: "operational",
      state: "Read 25 h ago",
      reason: "read failed · HTTP 429",
      retry: "Last try 50 min ago: read failed · HTTP 429. Trying again hourly.",
    });
  });

  it("needs attention once stale, and says nothing before a first try", () => {
    const stale = domainReadWords(
      "DNS",
      {
        readAt: ago(14 * HOUR),
        attemptedAt: ago(20 * MIN),
        problem: "Not found in DNS",
        stale: true,
      },
      NOW,
    );
    expect(stale.tone).toBe("attention");
    expect(stale.state).toMatch(/^Not read since \S/);
    expect(stale.retry).toBe("Last try 20 min ago: not found in DNS. Trying again hourly.");
    expect(
      domainReadWords("DNS", { readAt: null, attemptedAt: null, problem: null, stale: true }, NOW),
    ).toEqual({ tone: "none", state: "Not read yet", reason: null, retry: null });
  });
});

describe("certificate wording", () => {
  const DAY = 86_400_000;
  const warning = (days: number) => ({
    kind: "renewal-overdue" as const,
    at: new Date(NOW + days * DAY).toISOString(),
  });
  const view = (days: number | null): CertificateView => ({
    host: "www.example.com",
    certificate: {
      notBefore: new Date(NOW - 80 * DAY).toISOString(),
      notAfter: new Date(NOW + (days ?? 60) * DAY).toISOString(),
      issuer: "Google Trust Services",
      issuerDn: null,
      names: ["www.example.com"],
    },
    found: true,
    read: { readAt: null, attemptedAt: null, problem: null, stale: false },
    warning: days === null ? null : warning(days),
  });

  it("says when an overdue certificate expires, or expired", () => {
    expect(certificateExpiryText(warning(9.5), NOW)).toBe("Expires in 9 d");
    expect(certificateExpiryText(warning(0.5), NOW)).toBe("Expires today");
    expect(certificateExpiryText(warning(-2.5), NOW)).toBe("Expired 2 d ago");
    expect(certificateWarningText(warning(9.5), NOW)).toBe("Certificate expires in 9 d");
  });

  it("puts it on the endpoint's row and the project's header", () => {
    expect(
      attachedWords(
        { kind: "certificate", id: "x", host: "www.example.com", warning: warning(9.5) },
        NOW,
      ),
    ).toMatchObject({
      name: "www.example.com",
      detail: "Certificate",
      status: { tone: "attention", text: "Expires in 9 d" },
    });
    expect(
      itemWords(
        {
          kind: "certificate-warning",
          node: "n",
          monitor: "m",
          host: "www.example.com",
          warning: warning(-1.5),
        },
        NOW,
      ),
    ).toBe("www.example.com certificate expired 1 d ago");
  });

  it("gives an incident the certificate's expiry and issuer, in outage once expired", () => {
    expect(certificateSawFact(view(null), NOW)?.text).toMatch(
      /^Expires \S.* · Google Trust Services$/,
    );
    expect(certificateSawFact(view(-1.5), NOW)).toEqual({
      label: "Certificate",
      text: "Expired 1 d ago · Google Trust Services · not renewed",
      tone: "outage",
    });
    expect(certificateSawFact({ ...view(null), certificate: null }, NOW)).toBeNull();
  });

  it("keeps Cert Spotter's name as written in a retried read", () => {
    expect(
      domainReadWords(
        "Certificate",
        {
          readAt: new Date(NOW - 3 * 3_600_000).toISOString(),
          attemptedAt: new Date(NOW - 20 * 60_000).toISOString(),
          problem: "Cert Spotter limited reads · HTTP 429",
          stale: false,
        },
        NOW,
      ).retry,
    ).toBe("Last try 20 min ago: Cert Spotter limited reads · HTTP 429. Trying again hourly.");
  });
});
