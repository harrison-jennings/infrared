import { describe, expect, it } from "vitest";
import { CANONICAL_PAGE, fakeDependencies, htmlMonitor } from "../test/fixtures";
import { runCheck, USER_AGENT } from "./check";

const html = (body: string, status = 200, headers: Record<string, string> = {}) =>
  new Response(body, { status, headers: { "content-type": "text/html", ...headers } });

const redirect = (location: string, status = 301) =>
  new Response(null, { status, headers: { location } });

describe("runCheck", () => {
  it("records a successful check without the body or headers", async () => {
    const { deps } = fakeDependencies({ "https://www.example.com/": () => html(CANONICAL_PAGE) });
    const result = await runCheck(htmlMonitor(), deps);

    expect(result).toEqual({
      monitorId: "site",
      outcome: "success",
      failureReason: null,
      statusCode: 200,
      latencyMs: 25,
      assertionPassed: true,
      finalHost: "www.example.com",
      checkedAt: "2026-11-21T08:15:00.025Z",
    });
  });

  it("sends a clear user agent and no credentials, cookies or cache-busting", async () => {
    const { deps, requests } = fakeDependencies({
      "https://www.example.com/": () => html(CANONICAL_PAGE),
    });
    await runCheck(htmlMonitor(), deps);

    const [request] = requests;
    expect(request?.url).toBe("https://www.example.com/");
    expect(request?.init.method).toBe("GET");
    expect(request?.init.redirect).toBe("manual");
    const headers = new Headers(request?.init.headers);
    expect(headers.get("user-agent")).toBe(USER_AGENT);
    expect(headers.has("cookie")).toBe(false);
    expect(headers.has("authorization")).toBe(false);
  });

  it("reports a failed assertion", async () => {
    const { deps } = fakeDependencies({
      "https://www.example.com/": () => html("<html><head></head></html>"),
    });
    await expect(runCheck(htmlMonitor(), deps)).resolves.toMatchObject({
      outcome: "failure",
      failureReason: "assertion_failed",
      statusCode: 200,
      assertionPassed: false,
    });
  });

  it("reports an unexpected status without evaluating the assertion", async () => {
    const { deps } = fakeDependencies({
      "https://www.example.com/": () => html(CANONICAL_PAGE, 503),
    });
    await expect(runCheck(htmlMonitor(), deps)).resolves.toMatchObject({
      failureReason: "unexpected_status",
      statusCode: 503,
      assertionPassed: null,
    });
  });

  it("reports a timeout when the target does not respond in time", async () => {
    const { deps } = fakeDependencies({
      "https://www.example.com/": ({ init }) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => {
            reject(init.signal?.reason as Error);
          });
        }),
    });
    await expect(runCheck(htmlMonitor({ timeoutMs: 20 }), deps)).resolves.toMatchObject({
      outcome: "failure",
      failureReason: "timeout",
      statusCode: null,
      latencyMs: null,
    });
  });

  it("reports a network error when the request fails", async () => {
    const { deps } = fakeDependencies({});
    await expect(runCheck(htmlMonitor(), deps)).resolves.toMatchObject({
      failureReason: "network_error",
      statusCode: null,
      latencyMs: null,
      assertionPassed: null,
    });
  });

  it("reports a network error when the body fails mid-stream", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("<html>"));
        controller.error(new Error("connection reset"));
      },
    });
    const { deps } = fakeDependencies({ "https://www.example.com/": () => new Response(body) });
    await expect(runCheck(htmlMonitor(), deps)).resolves.toMatchObject({
      failureReason: "network_error",
      statusCode: null,
    });
  });

  it("follows HTTPS redirects, including relative ones, and records the final host", async () => {
    const { deps, requests } = fakeDependencies({
      "https://example.com/": () => redirect("https://www.example.com/start"),
      "https://www.example.com/start": () => redirect("/", 308),
      "https://www.example.com/": () => html(CANONICAL_PAGE),
    });
    const result = await runCheck(htmlMonitor({ url: "https://example.com/" }), deps);

    expect(result).toMatchObject({ outcome: "success", finalHost: "www.example.com" });
    expect(requests.map((request) => request.url)).toEqual([
      "https://example.com/",
      "https://www.example.com/start",
      "https://www.example.com/",
    ]);
  });

  it("stops after the maximum number of redirects", async () => {
    const { deps, requests } = fakeDependencies({
      "https://www.example.com/": () => redirect("https://www.example.com/a"),
      "https://www.example.com/a": () => redirect("https://www.example.com/b"),
      "https://www.example.com/b": () => redirect("https://www.example.com/c"),
    });
    await expect(runCheck(htmlMonitor(), deps)).resolves.toMatchObject({
      failureReason: "redirect_limit",
      statusCode: 301,
    });
    expect(requests).toHaveLength(3);
  });

  it.each([
    ["a downgrade to plain HTTP", "http://www.example.com/"],
    ["a non-HTTP protocol", "ftp://www.example.com/"],
    ["credentials in the target", "https://user:pass@www.example.com/"],
  ])("refuses %s", async (_name, location) => {
    const { deps, requests } = fakeDependencies({
      "https://www.example.com/": () => redirect(location),
    });
    await expect(runCheck(htmlMonitor(), deps)).resolves.toMatchObject({
      failureReason: "unsafe_redirect",
    });
    expect(requests).toHaveLength(1);
  });

  it("reads no more of the body than the assertion needs and cancels the rest", async () => {
    let pulledBytes = 0;
    let cancelled = false;
    const chunk = new TextEncoder().encode("x".repeat(1024));
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulledBytes += chunk.byteLength;
        controller.enqueue(chunk);
      },
      cancel() {
        cancelled = true;
      },
    });
    const { deps } = fakeDependencies({ "https://www.example.com/": () => new Response(body) });
    const monitor = htmlMonitor();
    await runCheck(monitor, deps);

    expect(cancelled).toBe(true);
    const maxBytes = monitor.assertion.type === "html" ? monitor.assertion.maxBytes : 0;
    expect(pulledBytes).toBeLessThanOrEqual(maxBytes + 2 * chunk.byteLength);
  });

  it("fails an exact assertion when the body is longer than maxBytes", async () => {
    const { deps } = fakeDependencies({
      "https://api.example.com/healthy": () => new Response("ok".repeat(100)),
    });
    const monitor = htmlMonitor({
      url: "https://api.example.com/healthy",
      assertion: { type: "exact", value: "ok", expectedStatus: 200, maxBytes: 64 },
    });
    await expect(runCheck(monitor, deps)).resolves.toMatchObject({
      failureReason: "assertion_failed",
      assertionPassed: false,
    });
  });

  it("classifies unexpected errors as internal errors", async () => {
    const { deps } = fakeDependencies({ "https://www.example.com/": () => html(CANONICAL_PAGE) });
    const monitor = htmlMonitor({
      assertion: {
        type: "html",
        selector: "!!not a selector",
        attribute: null,
        comparison: "equals",
        value: "x",
        maxBytes: 4096,
      },
    });
    await expect(runCheck(monitor, deps)).resolves.toMatchObject({
      outcome: "failure",
      failureReason: "internal_error",
      assertionPassed: null,
    });
  });

  describe("with a status-only check", () => {
    const statusMonitor = () => htmlMonitor({ assertion: { type: "status" } });

    it("passes any 2xx without reading the body", async () => {
      const stream = { pulled: false, cancelled: false };
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          stream.pulled = true;
          controller.enqueue(new TextEncoder().encode("anything at all"));
        },
        cancel() {
          stream.cancelled = true;
        },
      });
      const { deps } = fakeDependencies({
        "https://www.example.com/": () => new Response(body, { status: 200 }),
      });
      const result = await runCheck(statusMonitor(), deps);

      expect(result).toMatchObject({
        outcome: "success",
        statusCode: 200,
        assertionPassed: null,
        finalHost: "www.example.com",
      });
      // The body is cancelled unread (the runtime may buffer a first chunk, but nothing reads it).
      expect(stream.cancelled || !stream.pulled).toBe(true);
    });

    it("fails any other status, after following redirects", async () => {
      const { deps } = fakeDependencies({
        "https://www.example.com/": () => redirect("https://www.example.com/home"),
        "https://www.example.com/home": () => html("gone", 404),
      });
      expect(await runCheck(statusMonitor(), deps)).toMatchObject({
        outcome: "failure",
        failureReason: "unexpected_status",
        statusCode: 404,
        assertionPassed: null,
      });
    });
  });
});
