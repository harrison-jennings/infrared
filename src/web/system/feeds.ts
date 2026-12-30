import type { ProviderFeedView } from "../../shared/api";
import type { FeedProblem } from "../../shared/providers";
import { durationText } from "../incidents/format";

const PROBLEM_PHRASES: Record<FeedProblem, [one: string, many: string]> = {
  timeout: ["timed out", "timed out"],
  network: ["couldn’t connect", "couldn’t connect"],
  http_status: ["returned HTTP {status}", "returned HTTP {status}"],
  too_large: ["was larger than infrared accepts", "were larger than infrared accepts"],
  invalid: ["wasn’t a feed infrared could read", "weren’t a feed infrared could read"],
};

/** Why a feed's reads are failing, in a sentence ("The last 4 reads timed out."); null if they aren't. */
export function feedReasonText(feed: ProviderFeedView): string | null {
  if (feed.problem === null || feed.failures === 0) return null;
  const [one, many] = PROBLEM_PHRASES[feed.problem];
  const phrase = (feed.failures === 1 ? one : many).replace(
    "{status}",
    String(feed.httpStatus ?? ""),
  );
  const reads = feed.failures === 1 ? "The last read" : `The last ${String(feed.failures)} reads`;
  return `${reads} ${phrase}.`;
}

/** Why a feed is failing, from infrared's own record of its reads. */
export function feedProblemText(feed: ProviderFeedView, now: number): string | null {
  const reason = feedReasonText(feed);
  if (reason === null || feed.fresh) return reason;
  const since =
    feed.lastReadAt === null
      ? "Not read yet"
      : `Not read for ${durationText(Math.max(1, Math.round((now - Date.parse(feed.lastReadAt)) / 60_000)))}`;
  return `${since}: ${reason.charAt(0).toLowerCase()}${reason.slice(1)}`;
}
