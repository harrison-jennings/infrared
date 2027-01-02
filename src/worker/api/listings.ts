import type { DeliveryLineView, ListingState, ProjectItemView } from "../../shared/api";
import type { ReleaseRecord, RunRecord, RunState } from "../../shared/records";
import { type ListingNode, MARKETPLACE_NAMES, type Project } from "../../shared/topology";
import type { StoredListing } from "../db/listings";

/*
 * A listing's line: its live version against its project's newest GitHub release. Words only from
 * the records: a version, a tag, and whether they match.
 */

/** A marketplace takes a few minutes to show a new version, so a fresh release isn't "behind". */
export const PUBLISH_GRACE_MS = 30 * 60_000;

/** Recent runs read per publishing delivery, to find the one that made the newest release. */
export const RELEASE_RUNS_READ = 10;

/** A release links to the run that made it when it was published this close to the run's end. */
export const RELEASE_MATCH_MS = 60 * 60_000;

/** A version without the "v" a tag usually starts with. */
export function plainVersion(version: string): string {
  return version.replace(/^v(?=\d)/i, "");
}

/** The deliveries that publish each listing: its `publishes` edges' sources. */
export function publishersOf(project: Project, listing: string): string[] {
  return project.edges
    .filter((edge) => edge.to === listing && edge.relationship === "publishes")
    .map((edge) => edge.from);
}

/** How long after a run ends its release can still be published, or after a release its run start. */
const RELEASE_RUN_GAP_MS = 5 * 60_000;

/**
 * The run that made a release: the one going when it was published. Releases queued behind each
 * other overlap, and the first to start is the one that was working. With none, the run that ended
 * just before, or the one the release started. A run since re-run gives its newest attempt.
 */
export function runOfRelease(
  release: ReleaseRecord,
  runs: readonly RunRecord[],
): RunRecord | undefined {
  const published = Date.parse(release.publishedAt);
  const started = runs
    .flatMap((run) =>
      run.startedAt === null
        ? []
        : [
            {
              run,
              from: Date.parse(run.startedAt),
              to: run.endedAt === null ? Infinity : Date.parse(run.endedAt),
            },
          ],
    )
    .sort((a, b) => a.from - b.from);
  const made = (
    started.find(({ from, to }) => from <= published && published <= to) ??
    started.findLast(({ to }) => to < published && published - to <= RELEASE_RUN_GAP_MS) ??
    started.find(({ from }) => from > published && from - published <= RELEASE_RUN_GAP_MS)
  )?.run;
  if (made === undefined || made.number === null) return made;
  return started.findLast(
    ({ run }) => run.node === made.node && run.name === made.name && run.number === made.number,
  )?.run;
}

/**
 * How a listing's own step ended in a failed run: the step its topology names. Undefined when it
 * names none, the run has no such step, or the run didn't fail. Only a failed run's steps are read
 * again once it ends, so another's can be from while it was still going.
 */
export function publishingStep(
  run: RunRecord | undefined,
  step: string | undefined,
): RunState | undefined {
  if (run?.state !== "failed" || run.failedStep === null || step === undefined) return undefined;
  return run.steps.find((candidate) => candidate.name === step)?.state;
}

/** Whether a run ended without publishing to a listing: its own step failed or never ran. */
export function neverPublished(run: RunRecord | undefined, step: string | undefined): boolean {
  const state = publishingStep(run, step);
  return state === "failed" || state === "skipped" || state === "cancelled";
}

/**
 * Whether a listing's version matches the release, and if not, what's known about why. `run` is
 * the one that made the release: while it's going the release is publishing, and once it ends
 * nothing says so. Then the listing is pending, since a marketplace takes a few minutes to show a
 * version, until the release has settled or its own step is known not to have published it.
 *
 * A listing published after the newest release infrared has read is ahead of what it knows, not
 * behind: releases are read every 15 minutes, so a marketplace can show a new version first. It
 * has nothing to compare with until the release is read.
 */
export function listingState(
  listing: { version: string | null; publishedAt: string | null } | undefined,
  release: ReleaseRecord | undefined,
  run: RunRecord | undefined,
  step: string | undefined,
  now: number,
): ListingState {
  const version = listing?.version ?? null;
  if (release === undefined || version === null) return "unknown";
  if (plainVersion(version) === plainVersion(release.tag)) return "matches";
  const published = listing?.publishedAt == null ? Number.NaN : Date.parse(listing.publishedAt);
  if (published > Date.parse(release.publishedAt)) return "unknown";
  if (run?.state === "running") return "publishing";
  if (neverPublished(run, step)) return "behind";
  // A failed run re-run later publishes then, long after its release.
  const passed = run?.state === "passed" && run.endedAt !== null ? Date.parse(run.endedAt) : 0;
  const since = Math.max(Date.parse(release.publishedAt), passed);
  return now - since < PUBLISH_GRACE_MS ? "pending" : "behind";
}

/**
 * The deliveries whose runs say why a listing hasn't its project's newest release: none while
 * every listing has it, so nothing more is read then.
 */
export function unsettledPublishers(
  projects: readonly Project[],
  listings: ReadonlyMap<string, StoredListing>,
  releases: ReadonlyMap<string, readonly ReleaseRecord[]>,
): string[] {
  const deliveries = projects.flatMap((project) => {
    const newest = releases.get(project.repository)?.[0];
    if (newest === undefined) return [];
    return project.nodes.flatMap((node) => {
      const version = node.kind === "listing" ? (listings.get(node.id)?.version ?? null) : null;
      return version === null || plainVersion(version) === plainVersion(newest.tag)
        ? []
        : publishersOf(project, node.id);
    });
  });
  return [...new Set(deliveries)];
}

/**
 * Each listing node's line, by node: stale while the listings connector is, else its live version
 * against the project's newest release. `runs` gives the publishing deliveries' recent runs, by
 * delivery.
 */
export function listingLines(
  projects: readonly Project[],
  listings: ReadonlyMap<string, StoredListing>,
  releases: ReadonlyMap<string, readonly ReleaseRecord[]>,
  runs: ReadonlyMap<string, readonly RunRecord[]>,
  fresh: { fresh: boolean; readAt: string | null },
  now: number,
): Map<string, DeliveryLineView> {
  const result = new Map<string, DeliveryLineView>();
  for (const project of projects) {
    const newest = releases.get(project.repository)?.[0];
    for (const node of project.nodes) {
      if (node.kind !== "listing") continue;
      if (!fresh.fresh) {
        result.set(node.id, { line: "stale", connector: "Listings", since: fresh.readAt });
        continue;
      }
      const listing = listings.get(node.id);
      const own = publishersOf(project, node.id).flatMap((delivery) => runs.get(delivery) ?? []);
      const run = newest === undefined ? undefined : runOfRelease(newest, own);
      result.set(node.id, {
        line: "listing",
        state: listingState(listing, newest, run, node.step, now),
        version: listing?.version ?? null,
        release: newest?.tag ?? null,
        at: listing?.publishedAt ?? null,
      });
    }
  }
  return result;
}

/**
 * The release a publishing delivery's newest passed run made: the newest one published from an
 * hour before the run ended to a few minutes after.
 */
export function releaseOfRun(
  line: DeliveryLineView | undefined,
  releases: readonly ReleaseRecord[],
): string | null {
  if (line?.line !== "deploy" || line.state !== "passed" || line.at === null) return null;
  const ended = Date.parse(line.at);
  const release = releases.find((candidate) => {
    const published = Date.parse(candidate.publishedAt);
    return published <= ended + 5 * 60_000 && published >= ended - RELEASE_MATCH_MS;
  });
  return release?.tag ?? null;
}

/** A listing behind its release, beside the project's unchanged state. */
export function listingItems(
  project: Project,
  lines: ReadonlyMap<string, DeliveryLineView>,
): ProjectItemView[] {
  return project.nodes.flatMap((node): ProjectItemView[] => {
    if (node.kind !== "listing") return [];
    const line = lines.get(node.id);
    return line?.line === "listing" && line.state === "behind" && line.release !== null
      ? [
          {
            kind: "listing-behind",
            node: node.id,
            label: marketplaceName(node),
            release: line.release,
          },
        ]
      : [];
  });
}

export function marketplaceName(node: Pick<ListingNode, "marketplace">): string {
  return MARKETPLACE_NAMES[node.marketplace];
}
