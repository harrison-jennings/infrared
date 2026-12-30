import { exports } from "cloudflare:workers";
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { type AccessConfig, audiencesFor, verifyAccessToken } from "./access";

const config = {
  teamDomain: "https://example.cloudflareaccess.com",
  audience: "test-audience-tag",
} satisfies AccessConfig;

type PrivateKey = Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];

let privateKey: PrivateKey;
let keys: ReturnType<typeof createLocalJWKSet>;

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  privateKey = pair.privateKey;
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: "test-key", alg: "RS256" };
  keys = createLocalJWKSet({ keys: [jwk] });
});

function token(
  overrides: { issuer?: string; audience?: string; expiresIn?: string; key?: PrivateKey } = {},
) {
  return new SignJWT({ email: "someone@example.com" })
    .setProtectedHeader({ alg: "RS256", kid: "test-key" })
    .setIssuer(overrides.issuer ?? config.teamDomain)
    .setAudience(overrides.audience ?? config.audience)
    .setIssuedAt()
    .setExpirationTime(overrides.expiresIn ?? "5m")
    .sign(overrides.key ?? privateKey);
}

describe("verifyAccessToken", () => {
  it("accepts a token signed by the team for this application", async () => {
    await expect(verifyAccessToken(await token(), config, keys)).resolves.toBe(true);
  });

  it.each([
    ["another application's audience", { audience: "other-application" }],
    ["another team's issuer", { issuer: "https://other.cloudflareaccess.com" }],
    ["an expired token", { expiresIn: "-1m" }],
  ])("rejects %s", async (_name, overrides) => {
    await expect(verifyAccessToken(await token(overrides), config, keys)).resolves.toBe(false);
  });

  it("accepts any one of several audiences, and none outside them", async () => {
    const both = { ...config, audience: [config.audience, "preview-audience"] };
    await expect(verifyAccessToken(await token(), both, keys)).resolves.toBe(true);
    await expect(
      verifyAccessToken(await token({ audience: "preview-audience" }), both, keys),
    ).resolves.toBe(true);
    await expect(
      verifyAccessToken(await token({ audience: "other-application" }), both, keys),
    ).resolves.toBe(false);
    await expect(verifyAccessToken(await token(), { ...config, audience: [] }, keys)).resolves.toBe(
      false,
    );
  });

  it("rejects a token signed with an unknown key", async () => {
    const other = await generateKeyPair("RS256");
    await expect(
      verifyAccessToken(await token({ key: other.privateKey }), config, keys),
    ).resolves.toBe(false);
  });

  it("rejects a symmetric (HS256) token", async () => {
    const forged = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256", kid: "test-key" })
      .setIssuer(config.teamDomain)
      .setAudience(config.audience)
      .setExpirationTime("5m")
      .sign(new TextEncoder().encode("a-shared-secret-of-sufficient-length"));
    await expect(verifyAccessToken(forged, config, keys)).resolves.toBe(false);
  });

  it("rejects malformed tokens", async () => {
    await expect(verifyAccessToken("not-a-jwt", config, keys)).resolves.toBe(false);
  });

  it("fails closed when the audience or team domain is not configured", async () => {
    const valid = await token();
    await expect(verifyAccessToken(valid, { ...config, audience: "" }, keys)).resolves.toBe(false);
    await expect(verifyAccessToken(valid, { ...config, teamDomain: "" }, keys)).resolves.toBe(
      false,
    );
  });
});

describe("audiencesFor", () => {
  const env = { ACCESS_AUD: "production", ACCESS_PREVIEW_AUD: "previews" };

  it("accepts only the production application on the custom domain", () => {
    expect(audiencesFor("ops.example.com", env)).toEqual(["production"]);
    // A lookalike host isn't a workers.dev address.
    expect(audiencesFor("evil.workers.dev.example.com", env)).toEqual(["production"]);
  });

  it("also accepts the Previews application on a version's workers.dev address", () => {
    expect(audiencesFor("b551dc9f-infrared.harrisonjennings-au.workers.dev", env)).toEqual([
      "production",
      "previews",
    ]);
  });

  it("adds nothing when the Previews audience isn't configured", () => {
    expect(
      audiencesFor("b551dc9f-infrared.example.workers.dev", { ACCESS_AUD: "production" }),
    ).toEqual(["production"]);
  });
});

describe("API access", () => {
  it("rejects API requests to a public hostname without an Access token", async () => {
    const response = await exports.default.fetch("https://infrared.example.com/api/summary");
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthorized" });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("rejects API requests with an invalid Access token", async () => {
    const response = await exports.default.fetch("https://infrared.example.com/api/summary", {
      headers: { "Cf-Access-Jwt-Assertion": "not-a-jwt" },
    });
    expect(response.status).toBe(401);
  });

  it("rejects requests for unknown API routes before revealing whether they exist", async () => {
    const response = await exports.default.fetch("https://infrared.example.com/api/nope");
    expect(response.status).toBe(401);
  });

  it("allows local development requests", async () => {
    const response = await exports.default.fetch("http://localhost/api/health");
    expect(response.status).toBe(200);
  });
});
