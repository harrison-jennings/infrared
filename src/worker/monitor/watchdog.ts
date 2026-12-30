import { WATCHDOG_TIMEOUT_MS } from "../../shared/watchdog";
import { optionalSetting } from "../connectors/github/app";
import { USER_AGENT } from "./check";

/**
 * Where to ping, from WATCHDOG_URL: null when it isn't set, and a problem when it isn't an https
 * URL. The URL is the credential, so it's a secret and never leaves the Worker.
 */
export function watchdogTarget(env: Env): { url: URL } | { problem: "invalid" } | null {
  const value = optionalSetting(env, "WATCHDOG_URL");
  if (value === "") return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { problem: "invalid" };
  }
  return url.protocol === "https:" ? { url } : { problem: "invalid" };
}

/**
 * Sends the cycle's one ping and returns the HTTP status, or 0 when nothing answered in time. A
 * redirect is an answer, but not a 2xx one, and isn't followed. Never throws: a failed ping never
 * fails the cycle, and the outside service alerts when pings stop.
 */
export async function pingWatchdog(
  fetcher: (input: URL, init: RequestInit) => Promise<Response>,
  url: URL,
): Promise<number> {
  try {
    const response = await fetcher(url, {
      method: "GET",
      redirect: "manual",
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(WATCHDOG_TIMEOUT_MS),
    });
    await response.body?.cancel();
    return response.status;
  } catch {
    return 0;
  }
}
