import type { MiddlewareHandler } from "hono";
import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from "jose";
import type { ErrorResponse } from "../shared/api";

/**
 * Defence in depth behind Cloudflare Access. Access authenticates every request at the edge before
 * it reaches the Worker; this check additionally verifies the Access JWT on API requests, so the
 * API fails closed if the Access application is ever removed or misconfigured.
 *
 * `ctx.access` is not available to Workers that serve static assets, so the JWT in the
 * Cf-Access-Jwt-Assertion header is verified directly against the team's published keys.
 */

export interface AccessConfig {
  /** For example https://example.cloudflareaccess.com */
  teamDomain: string;
  /** The Access application's audience (AUD) tag, or each one a request may carry. */
  audience: string | readonly string[];
}

/**
 * The Access audiences a request to `hostname` may carry. The custom domain accepts only the
 * production application's. A Worker version's own workers.dev address is covered by a separate
 * Access application, the one Cloudflare creates for Previews, so it also accepts that one's: the
 * post-deploy smoke test uses it, because Bot Fight Mode on the custom domain's zone challenges
 * requests from CI runners.
 */
export function audiencesFor(
  hostname: string,
  env: { ACCESS_AUD: string; ACCESS_PREVIEW_AUD?: string | undefined },
): string[] {
  const preview = env.ACCESS_PREVIEW_AUD ?? "";
  return hostname.endsWith(".workers.dev") && preview !== ""
    ? [env.ACCESS_AUD, preview]
    : [env.ACCESS_AUD];
}

/** Hostnames that only a local development server or test can receive. */
const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

const keySets = new Map<string, JWTVerifyGetKey>();

function remoteKeySet(teamDomain: string): JWTVerifyGetKey {
  let keySet = keySets.get(teamDomain);
  if (keySet === undefined) {
    keySet = createRemoteJWKSet(new URL("/cdn-cgi/access/certs", teamDomain));
    keySets.set(teamDomain, keySet);
  }
  return keySet;
}

/** Whether `token` is a valid Access JWT for this application. Never throws. */
export async function verifyAccessToken(
  token: string,
  config: AccessConfig,
  keys: JWTVerifyGetKey = remoteKeySet(config.teamDomain),
): Promise<boolean> {
  const audiences = typeof config.audience === "string" ? [config.audience] : [...config.audience];
  if (config.teamDomain === "" || audiences.length === 0 || audiences.includes("")) return false;
  try {
    await jwtVerify(token, keys, {
      issuer: config.teamDomain,
      audience: audiences,
      algorithms: ["RS256"],
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Rejects API requests that do not carry a valid Access JWT. Requests addressed to a local
 * hostname are allowed so local development and tests work without Access; Cloudflare routes
 * production traffic by hostname, so such requests can never reach a deployed Worker.
 */
export function requireAccess(): MiddlewareHandler<{ Bindings: Env }> {
  return async (c, next) => {
    const hostname = new URL(c.req.url).hostname;
    if (LOCAL_HOSTNAMES.has(hostname)) return next();

    const token = c.req.header("cf-access-jwt-assertion");
    const config = {
      teamDomain: c.env.ACCESS_TEAM_DOMAIN,
      audience: audiencesFor(hostname, c.env),
    };
    if (token === undefined || !(await verifyAccessToken(token, config))) {
      return c.json<ErrorResponse>({ error: "unauthorized" }, 401);
    }
    return next();
  };
}
