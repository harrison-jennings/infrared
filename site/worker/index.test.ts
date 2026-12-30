import { describe, expect, it } from "vitest";
import worker, { DEMO_HEADERS, withoutTransforms } from "./index.ts";

/** A stand-in for the static assets: the demo's page and one script, and the site's 404 page. */
function assets(seen: string[] = []) {
  return {
    fetch: (request: Request) => {
      const { pathname } = new URL(request.url);
      seen.push(pathname);
      if (pathname === "/demo/")
        return Promise.resolve(
          new Response("demo page", {
            headers: {
              "Content-Type": "text/html",
              "Cache-Control": "public, max-age=0, must-revalidate",
            },
          }),
        );
      if (pathname === "/demo/theme.js") return Promise.resolve(new Response("script"));
      return Promise.resolve(new Response("not found page", { status: 404 }));
    },
  };
}

const get = (path: string, seen?: string[]) =>
  worker.fetch(new Request(`https://infrared.example.com${path}`), { ASSETS: assets(seen) });

describe("the demo's Worker", () => {
  it("answers a deep link with the demo's page and a 200", async () => {
    const response = await get("/demo/incidents/42");
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("demo page");
    expect(response.headers.get("Content-Type")).toBe("text/html");
  });

  it("serves the demo's own page and files as they are", async () => {
    const seen: string[] = [];
    expect(await (await get("/demo/", seen)).text()).toBe("demo page");
    expect(await (await get("/demo/theme.js", seen)).text()).toBe("script");
    expect(seen).toEqual(["/demo/", "/demo/theme.js"]);
  });

  it("leaves a missing file missing", async () => {
    const response = await get("/demo/missing.js");
    expect(response.status).toBe(404);
  });

  it("sets the demo's headers on every response", async () => {
    for (const path of ["/demo/", "/demo/incidents/42", "/demo/missing.js"]) {
      const response = await get(path);
      for (const [name, value] of Object.entries(DEMO_HEADERS))
        expect(response.headers.get(name)).toBe(value);
    }
    expect(DEMO_HEADERS["Content-Security-Policy"]).toContain("'wasm-unsafe-eval'");
    expect(DEMO_HEADERS["Content-Security-Policy"]).toContain("frame-ancestors 'none'");
    expect(DEMO_HEADERS["Content-Security-Policy"]).toContain("connect-src 'self'");
    // robots.txt lets crawlers into the demo, so this header is what keeps it out of search results.
    expect(DEMO_HEADERS["X-Robots-Tag"]).toBe("noindex");
  });

  it("keeps Cloudflare from changing the demo's responses, so no analytics script is added", async () => {
    for (const path of ["/demo/", "/demo/incidents/42"])
      expect((await get(path)).headers.get("Cache-Control")).toBe(
        "public, max-age=0, must-revalidate, no-transform",
      );
    expect((await get("/demo/theme.js")).headers.get("Cache-Control")).toBe("no-transform");
  });
});

describe("withoutTransforms", () => {
  it("adds no-transform and keeps the rest", () => {
    expect(withoutTransforms("public, max-age=0, must-revalidate")).toBe(
      "public, max-age=0, must-revalidate, no-transform",
    );
    expect(withoutTransforms(null)).toBe("no-transform");
    expect(withoutTransforms("")).toBe("no-transform");
  });

  it("doesn't add it twice", () => {
    expect(withoutTransforms("No-Transform, max-age=60")).toBe("No-Transform, max-age=60");
  });
});
