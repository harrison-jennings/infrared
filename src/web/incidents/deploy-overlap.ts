import type { IncidentDeployView, IncidentDeploysView } from "../../shared/api";
import {
  type DeliveryTone,
  deploymentWords,
  runTone,
  shortSha,
  shortVersion,
} from "../topology/delivery-words";
import { clockOrDay } from "../topology/provider-words";
import { durationText } from "./format";

/*
 * What an incident page says about deploys on the endpoint's path, built from the records and
 * calculated times. Timing only: when each deploy happened against the incident, never a cause.
 */

/** A deploy's commit, or its version's ID where no commit is known. */
function reference(sha: string | null, version: string | null): string {
  if (sha !== null) return shortSha(sha);
  return version === null ? "" : shortVersion(version);
}

/** "Deploy main deployed", "Deploy main failed deploying", or a deployment's own words. */
export function deployTitle(deploy: IncidentDeployView): { lead: string; ref: string } {
  if (deploy.kind === "deployment") {
    const served = deploy.deployment.versions[0];
    return {
      lead: `${deploy.label}: ${deploymentWords(deploy.deployment)}`,
      ref: served === undefined ? "" : reference(served.sha, served.version),
    };
  }
  const ref = reference(deploy.run.sha, deploy.run.version);
  switch (deploy.run.state) {
    case "failed":
      return { lead: `${deploy.label} failed deploying`, ref };
    case "running":
    case "queued":
      return { lead: `${deploy.label} deploying`, ref };
    case "cancelled":
    case "skipped":
      return { lead: `${deploy.label} cancelled deploying`, ref };
    case "passed":
      return { lead: `${deploy.label} deployed`, ref };
  }
}

/** A deploy's span: when it started and finished, or when Cloudflare saw it land. */
export function deploySpan(
  deploy: IncidentDeployView,
  now: number,
): { start: string; end: string | null } {
  if (deploy.kind === "deployment") {
    return { start: deploy.deployment.createdAt, end: deploy.deployment.createdAt };
  }
  const start = deploy.run.startedAt ?? deploy.run.endedAt ?? new Date(now).toISOString();
  return { start, end: deploy.run.endedAt };
}

/** "11:09 PM to 11:10 PM", "at 11:10 PM" for a deployment, or "since 11:09 PM" while running. */
export function deploySpanText(deploy: IncidentDeployView, now: number): string {
  const { start, end } = deploySpan(deploy, now);
  if (end === null) return `since ${clockOrDay(start, now)}`;
  if (start === end) return `at ${clockOrDay(start, now)}`;
  return `${clockOrDay(start, now)} to ${clockOrDay(end, now)}`;
}

/** "{n} before this opened", "{n} after this opened", or "as this opened". */
function relativeTo(at: string, openedAt: string): string {
  const minutes = Math.round((Date.parse(at) - Date.parse(openedAt)) / 60_000);
  if (minutes === 0) return "as this opened";
  const span = durationText(Math.abs(minutes));
  return minutes < 0 ? `${span} before this opened` : `${span} after this opened`;
}

/** "Finished 2 min before this opened", "Began 4 min after this opened", "Landed …". */
export function deployRelation(deploy: IncidentDeployView, openedAt: string, now: number): string {
  if (deploy.kind === "deployment") {
    return `Landed ${relativeTo(deploy.deployment.createdAt, openedAt)}`;
  }
  const { start, end } = deploySpan(deploy, now);
  return end === null
    ? `Began ${relativeTo(start, openedAt)}`
    : `Finished ${relativeTo(end, openedAt)}`;
}

/** "Previously ac39280, 7 d before": what it replaced, and how long it had been live. */
export function previousText(deploy: IncidentDeployView, now: number): string | null {
  const previous = deploy.previous;
  if (previous === null) return null;
  const ref =
    deploy.kind === "deployment"
      ? reference(previous.sha, deploy.previous?.version ?? null)
      : reference(previous.sha, null);
  if (ref === "") return null;
  const { start } = deploySpan(deploy, now);
  const minutes = Math.max(0, Math.round((Date.parse(start) - Date.parse(previous.at)) / 60_000));
  return `Previously ${ref}, ${durationText(minutes)} before`;
}

/** "Serving 4d7e2b9 on atlas, deployed 3 h before this opened". */
export function servingText(
  entry: IncidentDeploysView["serving"][number],
  openedAt: string,
): string {
  return `Serving ${reference(entry.sha, entry.version)} on ${entry.label}, deployed ${relativeTo(entry.at, openedAt)}`;
}

/** A deploy's commit message, if known. */
function messageOf(deploy: IncidentDeployView): string | null {
  return deploy.kind === "run"
    ? deploy.run.message
    : (deploy.deployment.versions[0]?.message ?? null);
}

/** Where it ran: "Workers Builds · website", or "Cloudflare Workers" for a deployment. */
function placeOf(deploy: IncidentDeployView): string {
  if (deploy.kind === "deployment") return "Cloudflare Workers";
  return deploy.runtime === null ? deploy.platform : `${deploy.platform} · ${deploy.runtime}`;
}

/**
 * A deploy as a moment in the incident's timeline: when it finished, or began while it runs, with
 * its commit, message and where it ran.
 */
export function deployMoment(
  deploy: IncidentDeployView,
  now: number,
): { at: string; tone: DeliveryTone; what: string; why: string } {
  const title = deployTitle(deploy);
  const { start, end } = deploySpan(deploy, now);
  const message = messageOf(deploy);
  return {
    at: end ?? start,
    tone: deploy.kind === "run" ? runTone(deploy.run.state) : "operational",
    what: title.ref === "" ? title.lead : `${title.lead} ${title.ref}`,
    why: message === null ? `${placeOf(deploy)}.` : `“${message}” · ${placeOf(deploy)}.`,
  };
}

/** The copied summary's lines for deploys on the path, oldest first, as timing. */
export function deploySummaryLines(view: IncidentDeploysView | null, now: number): string[] {
  if (view === null) return [];
  return view.deploys.map((deploy) => {
    const { what } = deployMoment(deploy, now);
    const message = messageOf(deploy);
    return `Happening at the same time: ${what}${message === null ? "" : ` “${message}”`} (${deploySpanText(deploy, now)}).`;
  });
}
