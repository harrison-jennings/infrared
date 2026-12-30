import {
  FEED_STALE_AFTER_MS,
  type FeedProblem,
  type ProviderId,
  type ProviderInfo,
} from "../../../shared/providers";
import {
  deleteExpiredFeedGaps,
  deleteExpiredProviderEvents,
  type FeedStatuses,
  readFeedStatuses,
  recordFeedGap,
  recordFeedStatuses,
  syncComponents,
  syncEvents,
} from "../../db/providers";
import { type FetchLike, readFeed } from "./feeds";
import { type ParsedFeed, parseGoogleCloud, parseStatuspage } from "./parse";

/** What happened to each feed on one read. */
export type FeedOutcome = "changed" | "unchanged" | FeedProblem;

export interface ProviderReadSummary {
  feeds: Record<ProviderId, FeedOutcome>;
  /** Rows written for component and event changes. */
  changes: number;
}

type FeedResult =
  { ok: true; parsed: ParsedFeed } | { ok: false; problem: FeedProblem; status?: number };

async function readAndParse(
  fetcher: FetchLike,
  feed: ProviderInfo,
  now: number,
): Promise<FeedResult> {
  const read = await readFeed(fetcher, feed);
  if (!read.ok) return read;
  const parsed =
    feed.format === "statuspage"
      ? parseStatuspage(read.body, feed, feed.host, feed.locations)
      : parseGoogleCloud(read.body, feed.host, now);
  return parsed === null ? { ok: false, problem: "invalid" } : { ok: true, parsed };
}

/**
 * Reads every provider's feed in parallel and stores what changed, with each feed's freshness and
 * the retention cleanup, in one batch. `feeds` are the providers the compiled topology resolved,
 * with the data centres it asks to show. A feed that can't be read keeps its last stored state and
 * is recorded as failing; it never affects the other feeds.
 */
export async function readProviders(
  db: D1Database,
  fetcher: FetchLike,
  now: number,
  feeds: readonly ProviderInfo[],
): Promise<ProviderReadSummary> {
  const at = new Date(now).toISOString();
  const [results, previous] = await Promise.all([
    Promise.all(feeds.map((feed) => readAndParse(fetcher, feed, now))),
    readFeedStatuses(db),
  ]);

  const statements: D1PreparedStatement[] = [];
  const statuses: FeedStatuses = { ...previous };
  const outcomes = {} as Record<ProviderId, FeedOutcome>;
  let changes = 0;

  for (const [index, feed] of feeds.entries()) {
    const result = results[index];
    if (result === undefined) continue;
    const before = previous[feed.id];
    if (!result.ok) {
      statuses[feed.id] = {
        lastReadAt: before?.lastReadAt ?? null,
        lastAttemptAt: at,
        failures: (before?.failures ?? 0) + 1,
        problem: result.problem,
        httpStatus: result.status ?? null,
        firstReadAt: before?.firstReadAt ?? null,
        // The gap in reading runs from the last good read, or from now for a feed never read.
        gapSince: before?.gapSince ?? before?.lastReadAt ?? at,
      };
      outcomes[feed.id] = result.problem;
      console.warn(
        JSON.stringify({
          event: "provider_feed_failed",
          provider: feed.id,
          problem: result.problem,
          status: result.status ?? null,
        }),
      );
      continue;
    }
    const synced = [
      ...(await syncComponents(db, feed.id, result.parsed.components, at)),
      ...(await syncEvents(db, feed.id, result.parsed.events, at)),
    ];
    statements.push(...synced);
    changes += synced.length;
    // A gap long enough for the feed to have read Unknown is kept, for incidents to mention.
    const gapSince = before?.gapSince ?? null;
    if (gapSince !== null && now - Date.parse(gapSince) > FEED_STALE_AFTER_MS) {
      statements.push(recordFeedGap(db, { provider: feed.id, startedAt: gapSince, endedAt: at }));
    }
    statuses[feed.id] = {
      lastReadAt: at,
      lastAttemptAt: at,
      failures: 0,
      problem: null,
      httpStatus: null,
      firstReadAt: before?.firstReadAt ?? at,
      gapSince: null,
    };
    outcomes[feed.id] = synced.length > 0 ? "changed" : "unchanged";
  }

  statements.push(
    recordFeedStatuses(db, statuses, at),
    deleteExpiredProviderEvents(db, now),
    deleteExpiredFeedGaps(db, now),
  );
  await db.batch(statements);
  return { feeds: outcomes, changes };
}
