import { describe, expect, it } from "vitest";
import { BUILT_IN_PROVIDER_IDS, BUILT_IN_PROVIDERS } from "../../../shared/providers";
import { type FeedDefinition, type FetchLike, readFeed } from "./feeds";

const feed: FeedDefinition = {
  id: "github",
  feedUrl: "https://www.githubstatus.com/api/v2/summary.json",
  format: "statuspage",
  maxBytes: 100,
  serviceGroups: null,
  ignoredGroups: [],
};

const answering =
  (response: () => Response): FetchLike =>
  () =>
    Promise.resolve(response());

/** A body streamed in chunks with no declared length. */
function streamed(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(body, { status: 200 });
}

describe("readFeed", () => {
  it("returns the parsed body of a good response", async () => {
    const read = await readFeed(
      answering(() => Response.json({ components: [] })),
      feed,
    );
    expect(read).toEqual({ ok: true, body: { components: [] } });
  });

  it("asks for JSON, follows no redirects and sends no credentials", async () => {
    let seen: RequestInit | undefined;
    let url: URL | undefined;
    await readFeed((input, init) => {
      url = input;
      seen = init;
      return Promise.resolve(Response.json({}));
    }, feed);
    expect(url?.toString()).toBe(feed.feedUrl);
    expect(seen?.redirect).toBe("manual");
    expect(seen?.headers).toEqual({ accept: "application/json" });
  });

  it("treats a redirect or an error status as a failed read", async () => {
    const moved = await readFeed(
      answering(() => new Response(null, { status: 301, headers: { location: "https://x.test" } })),
      feed,
    );
    expect(moved).toEqual({ ok: false, problem: "http_status", status: 301 });
    const broken = await readFeed(
      answering(() => new Response("no", { status: 503 })),
      feed,
    );
    expect(broken).toEqual({ ok: false, problem: "http_status", status: 503 });
  });

  it("refuses a body declared larger than the cap", async () => {
    const read = await readFeed(
      answering(() => new Response("{}", { headers: { "content-length": "101" } })),
      feed,
    );
    expect(read).toEqual({ ok: false, problem: "too_large" });
  });

  it("stops reading a body that grows past the cap", async () => {
    const read = await readFeed(
      answering(() => streamed(['{"a":"', "x".repeat(60), "x".repeat(60), '"}'])),
      feed,
    );
    expect(read).toEqual({ ok: false, problem: "too_large" });
  });

  it("reports a body that isn't JSON", async () => {
    const read = await readFeed(
      answering(() => streamed(["<html>maintenance</html>"])),
      feed,
    );
    expect(read).toEqual({ ok: false, problem: "invalid" });
  });

  it("reports a request that fails to connect", async () => {
    const read = await readFeed(() => Promise.reject(new TypeError("connection refused")), feed);
    expect(read).toEqual({ ok: false, problem: "network" });
  });
});

describe("built-in feeds", () => {
  it("read only fixed HTTPS addresses on the providers' own status hosts", () => {
    const providers = BUILT_IN_PROVIDER_IDS.map((id) => BUILT_IN_PROVIDERS[id]);
    expect(providers.map((provider) => new URL(provider.feedUrl).hostname)).toEqual([
      "www.cloudflarestatus.com",
      "www.githubstatus.com",
      "resend-status.com",
      "www.vercel-status.com",
      "www.netlifystatus.com",
      "status.cloud.google.com",
      "status.npmjs.org",
    ]);
    for (const provider of providers) {
      expect(provider.feedUrl.startsWith("https://")).toBe(true);
      expect(new URL(provider.feedUrl).hostname).toBe(provider.host);
    }
  });
});
