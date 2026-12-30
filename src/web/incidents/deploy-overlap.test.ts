import { describe, expect, it } from "vitest";
import type { IncidentDeployView, IncidentDeploysView } from "../../shared/api";
import {
  deployMoment,
  deployRelation,
  deploySpanText,
  deploySummaryLines,
  deployTitle,
  previousText,
  servingText,
} from "./deploy-overlap";

const NOW = new Date(2026, 10, 28, 23, 50).getTime();
const at = (hours: number, minutes: number) => new Date(2026, 10, 28, hours, minutes).toISOString();
const clock = (iso: string) =>
  new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(
    Date.parse(iso),
  );
const SHA = "a91f3c0".padEnd(40, "4");
const OPENED = at(22, 40);

const run = (state: "passed" | "failed" | "running", ended: string | null): IncidentDeployView => ({
  kind: "run",
  node: "website-build",
  label: "Deploy main",
  platform: "Workers Builds",
  mark: null,
  runtime: "website",
  run: {
    id: "workers-builds:1",
    node: "website-build",
    kind: "deploy",
    name: "Workers Builds: website",
    number: null,
    state,
    branch: "main",
    sha: SHA,
    startedAt: at(22, 34),
    endedAt: ended,
    steps: [],
    failedStep: null,
    errors: [],
    url: null,
    version: null,
    reference: null,
    message: "Add the consent region header",
    commitUrl: null,
  },
  previous: { sha: "ac39280".padEnd(40, "2"), at: at(20, 34) },
});

const rollback: IncidentDeployView = {
  kind: "deployment",
  node: "website-worker",
  label: "website",
  deployment: {
    id: "dep-1",
    createdAt: at(22, 55),
    source: "dashboard",
    triggeredBy: "rollback",
    versions: [
      {
        version: "2c90d417-0000-4000-8000-000000000000",
        percent: 100,
        origin: "pipeline",
        sha: "ac39280".padEnd(40, "2"),
        message: null,
        commitUrl: null,
        reference: null,
        delivery: null,
      },
    ],
  },
  previous: { sha: SHA, version: "5449d7ab-0000-4000-8000-000000000000", at: at(22, 38) },
};

const view = (deploys: IncidentDeployView[]): IncidentDeploysView => ({
  project: "website",
  from: at(22, 10),
  to: at(23, 20),
  deploys,
  serving: [],
  expired: false,
});

describe("deploy words", () => {
  it("names a deploy by its delivery and state, and a deployment by what made it", () => {
    expect(deployTitle(run("passed", at(22, 38)))).toEqual({
      lead: "Deploy main deployed",
      ref: "a91f3c0",
    });
    expect(deployTitle(run("failed", at(22, 38))).lead).toBe("Deploy main failed deploying");
    expect(deployTitle(run("running", null)).lead).toBe("Deploy main deploying");
    expect(deployTitle(rollback)).toEqual({
      lead: "website: Rollback · dashboard",
      ref: "ac39280",
    });
  });

  it("says when each happened against the incident, never why", () => {
    expect(deployRelation(run("passed", at(22, 38)), OPENED, NOW)).toBe(
      "Finished 2 min before this opened",
    );
    expect(deployRelation(run("running", null), OPENED, NOW)).toBe(
      "Began 6 min before this opened",
    );
    expect(deployRelation(rollback, OPENED, NOW)).toBe("Landed 15 min after this opened");
    expect(deploySpanText(rollback, NOW)).toBe(`at ${clock(at(22, 55))}`);
    expect(previousText(run("passed", at(22, 38)), NOW)).toBe("Previously ac39280, 2h before");
    expect(
      servingText(
        { node: "website-worker", label: "website", sha: SHA, version: null, at: at(22, 38) },
        OPENED,
      ),
    ).toBe("Serving a91f3c0 on website, deployed 2 min before this opened");
  });

  it("puts a deploy in the timeline when it finished, or began while it runs", () => {
    expect(deployMoment(run("passed", at(22, 38)), NOW)).toEqual({
      at: at(22, 38),
      tone: "operational",
      what: "Deploy main deployed a91f3c0",
      why: "“Add the consent region header” · Workers Builds · website.",
    });
    expect(deployMoment(run("failed", at(22, 38)), NOW).tone).toBe("failed");
    expect(deployMoment(run("running", null), NOW)).toMatchObject({
      at: at(22, 34),
      tone: "running",
    });
    expect(deployMoment(rollback, NOW)).toEqual({
      at: at(22, 55),
      tone: "operational",
      what: "website: Rollback · dashboard ac39280",
      why: "Cloudflare Workers.",
    });
  });

  it("copies each deploy into the summary as timing", () => {
    expect(deploySummaryLines(null, NOW)).toEqual([]);
    expect(deploySummaryLines(view([run("passed", at(22, 38)), rollback]), NOW)).toEqual([
      `Happening at the same time: Deploy main deployed a91f3c0 “Add the consent region header” (${clock(at(22, 34))} to ${clock(at(22, 38))}).`,
      `Happening at the same time: website: Rollback · dashboard ac39280 (at ${clock(at(22, 55))}).`,
    ]);
  });
});
