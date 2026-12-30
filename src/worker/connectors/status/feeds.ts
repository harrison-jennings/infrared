import type { FeedProblem, ProviderInfo } from "../../../shared/providers";

/**
 * A feed is a provider's status page as the compiled topology resolved it: a built-in provider's
 * address fixed in code, or a declared one's from its Statuspage URL, checked by the compiler.
 */
export type FeedDefinition = Pick<
  ProviderInfo,
  "id" | "feedUrl" | "format" | "maxBytes" | "serviceGroups" | "ignoredGroups"
>;

export const FEED_TIMEOUT_MS = 10_000;

export type FeedRead =
  { ok: true; body: unknown } | { ok: false; problem: FeedProblem; status?: number };

export type FetchLike = (input: URL, init: RequestInit) => Promise<Response>;

/**
 * Reads one feed: a plain GET with no credentials, a timeout, no redirects and a size cap checked
 * both from the declared length and while reading. Never throws.
 */
export async function readFeed(fetcher: FetchLike, feed: FeedDefinition): Promise<FeedRead> {
  const signal = AbortSignal.timeout(FEED_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetcher(new URL(feed.feedUrl), {
      method: "GET",
      headers: { accept: "application/json" },
      redirect: "manual",
      signal,
    });
  } catch {
    return { ok: false, problem: signal.aborted ? "timeout" : "network" };
  }
  if (response.status !== 200) {
    await response.body?.cancel();
    return { ok: false, problem: "http_status", status: response.status };
  }
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > feed.maxBytes) {
    await response.body?.cancel();
    return { ok: false, problem: "too_large" };
  }

  let text: string;
  try {
    const capped = await readCapped(response, feed.maxBytes);
    if (capped === null) return { ok: false, problem: "too_large" };
    text = capped;
  } catch {
    return { ok: false, problem: signal.aborted ? "timeout" : "network" };
  }
  try {
    return { ok: true, body: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, problem: "invalid" };
  }
}

/** A response's or request's body as text, or null as soon as it passes `maxBytes`. */
export async function readCapped(
  message: Pick<Response, "body">,
  maxBytes: number,
): Promise<string | null> {
  if (message.body === null) return "";
  // Workers types a body stream loosely; its chunks are bytes.
  const reader = (message.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}
