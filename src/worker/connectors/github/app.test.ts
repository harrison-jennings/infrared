import { exports } from "cloudflare:workers";
import { decodeJwt, decodeProtectedHeader } from "jose";
import { describe, expect, it } from "vitest";
import { testPrivateKey } from "../../test/github";
import { verifyHmacSha256Hex } from "../../hooks/webhook";
import { appJwt, type Fetcher, GitHubClient, GitHubError } from "./app";
import { permissionProblems } from "./guard";

describe("appJwt", () => {
  it("signs a nine-minute RS256 JWT for the App, backdated a minute", async () => {
    const now = Date.parse("2026-11-29T00:00:00.000Z");
    const jwt = await appJwt({ appId: "123456", privateKey: await testPrivateKey() }, now);
    expect(decodeProtectedHeader(jwt)).toEqual({ alg: "RS256" });
    expect(decodeJwt(jwt)).toEqual({ iss: "123456", iat: now / 1000 - 60, exp: now / 1000 + 540 });
  });

  it("refuses a key that isn't PKCS #8 without quoting it", async () => {
    const key = "-----BEGIN RSA PRIVATE KEY-----\nc2VjcmV0\n-----END RSA PRIVATE KEY-----";
    const error: unknown = await appJwt({ appId: "1", privateKey: key }, 0).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(GitHubError);
    expect(String(error)).not.toContain("c2VjcmV0");
  });
});

describe("GitHubClient", () => {
  const ok: Fetcher = () => Promise.resolve(Response.json({ ok: true }));

  it("asks api.github.com only, by paths it builds itself", async () => {
    const client = new GitHubClient(ok, "token");
    await expect(client.get("/repos/a/b")).resolves.toEqual({ ok: true });
    for (const path of ["//evil.example.com/x", "@evil.example.com/x", "repos/a/b", "/a\\b"]) {
      await expect(client.get(path)).rejects.toBeInstanceOf(GitHubError);
    }
  });

  it("treats a redirect, an error status, a large response and bad JSON as a failed read", async () => {
    const answers: Response[] = [
      new Response(null, { status: 302, headers: { location: "https://example.com/" } }),
      new Response(null, { status: 403 }),
      new Response("x", { headers: { "content-length": String(5 * 1024 * 1024) } }),
      new Response("not json"),
    ];
    for (const answer of answers) {
      const client = new GitHubClient(() => Promise.resolve(answer), "token");
      await expect(client.get("/repos/a/b")).rejects.toBeInstanceOf(GitHubError);
    }
  });

  it("never puts the token in an error", async () => {
    const client = new GitHubClient(() => Promise.reject(new Error("network")), "ghs_secret");
    const error: unknown = await client
      .get("/repos/a/b?per_page=1")
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ status: 0, path: "/repos/a/b" });
    expect(String(error)).not.toContain("ghs_secret");
  });
});

describe("permissionProblems", () => {
  it("accepts exactly the manifest's read permissions", () => {
    expect(
      permissionProblems({
        metadata: "read",
        actions: "read",
        checks: "read",
        statuses: "read",
        deployments: "read",
        pull_requests: "read",
      }),
    ).toEqual([]);
  });

  it("names anything beyond it, any write, and anything missing", () => {
    expect(
      permissionProblems({
        metadata: "read",
        actions: "write",
        checks: "read",
        deployments: "read",
        contents: "read",
      }),
    ).toEqual([
      "Has actions: write, beyond its manifest",
      "Has contents: read, beyond its manifest",
      "Lacks statuses: read",
      "Lacks pull_requests: read",
    ]);
  });
});

describe("verifyHmacSha256Hex", () => {
  async function sign(body: string, secret: string) {
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const bytes = new Uint8Array(
      await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)),
    );
    return `sha256=${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
  }

  it("accepts GitHub's signature and refuses anything else", async () => {
    const signature = await sign("{}", "secret");
    expect(await verifyHmacSha256Hex("secret", "{}", signature, "sha256=")).toBe(true);
    expect(await verifyHmacSha256Hex("other", "{}", signature, "sha256=")).toBe(false);
    expect(await verifyHmacSha256Hex("secret", "{ }", signature, "sha256=")).toBe(false);
    expect(
      await verifyHmacSha256Hex("secret", "{}", signature.replace("sha256=", "sha1="), "sha256="),
    ).toBe(false);
    expect(await verifyHmacSha256Hex("secret", "{}", "sha256=zz", "sha256=")).toBe(false);
    expect(await verifyHmacSha256Hex("", "{}", signature, "sha256=")).toBe(false);
    expect(await verifyHmacSha256Hex("secret", "{}", null, "sha256=")).toBe(false);
  });
});

describe("POST /hooks/github", () => {
  it("doesn't exist until the webhook's secret is set", async () => {
    const response = await exports.default.fetch("http://localhost/hooks/github", {
      method: "POST",
      body: "{}",
    });
    expect(response.status).toBe(404);
  });
});
