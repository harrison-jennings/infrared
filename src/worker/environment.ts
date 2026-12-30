import type { Environment } from "../shared/api";

const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * `development` for requests to a local server; otherwise the ENVIRONMENT variable (`preview` in
 * Previews, `production` everywhere else).
 */
export function environmentOf(env: { ENVIRONMENT: string }, requestUrl: string): Environment {
  if (LOCAL_HOSTNAMES.has(new URL(requestUrl).hostname)) return "development";
  return env.ENVIRONMENT === "preview" ? "preview" : "production";
}
