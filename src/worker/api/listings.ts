import type { DeliveryLineView, ListingState, ProjectItemView } from "../../shared/api";
import type { ReleaseRecord } from "../../shared/records";
import type { ListingNode, Project } from "../../shared/topology";
import type { StoredListing } from "../db/listings";

/*
 * A listing's line: its live version against its project's newest GitHub release. Words only from
 * the records: a version, a tag, and whether they match.
 */

/** A marketplace takes a few minutes to show a new version, so a fresh release isn't "behind". */
export const PUBLISH_GRACE_MS = 30 * 60_000;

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

/**
 * Whether a listing's version matches the release, and if not, whether it's still on its way. A
 * listing published after the newest release infrared has read is ahead of what it knows, not
 * behind: releases are read every 15 minutes, so a marketplace can show a new version first. It
 * has nothing to compare with until the release is read.
 */
export function listingState(
  listing: { version: string | null; publishedAt: string | null } | undefined,
  release: ReleaseRecord | undefined,
  publishing: boolean,
  now: number,
): ListingState {
  const version = listing?.version ?? null;
  if (release === undefined || version === null) return "unknown";
  if (plainVersion(version) === plainVersion(release.tag)) return "matches";
  const published = listing?.publishedAt == null ? Number.NaN : Date.parse(listing.publishedAt);
  if (published > Date.parse(release.publishedAt)) return "unknown";
  if (publishing || now - Date.parse(release.publishedAt) < PUBLISH_GRACE_MS) return "publishing";
  return "behind";
}

/**
 * Each listing node's line, by node: stale while the listings connector is, else its live version
 * against the project's newest release. `lines` gives the publishing deliveries' own lines, to tell
 * when a release is still running.
 */
export function listingLines(
  projects: readonly Project[],
  listings: ReadonlyMap<string, StoredListing>,
  releases: ReadonlyMap<string, readonly ReleaseRecord[]>,
  lines: ReadonlyMap<string, DeliveryLineView>,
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
      const publishing = publishersOf(project, node.id).some((delivery) => {
        const line = lines.get(delivery);
        return line?.line === "deploy" && (line.state === "running" || line.state === "queued");
      });
      const version = listing?.version ?? null;
      result.set(node.id, {
        line: "listing",
        state: listingState(listing, newest, publishing, now),
        version,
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
  return node.marketplace === "open-vsx" ? "Open VSX" : "VS Code Marketplace";
}
