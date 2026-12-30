import { DEVELOPMENT_VERSION, PACKAGE_NAME, isVersion } from "../../shared/version";
import { readCapped } from "../connectors/status/feeds";
import { readLatestRelease, recordLatestRelease } from "../db/system-state";

/** npm's public registry: the latest release's manifest, a few hundred bytes. */
export const RELEASE_SOURCE = `https://registry.npmjs.org/${PACKAGE_NAME}/latest`;

/** More than any release's manifest needs; an answer past it is read no further. */
const MAX_MANIFEST_BYTES = 256 * 1024;

const DAY_MS = 86_400_000;

/** Whether the install left the daily check on (UPDATE_CHECK, from updateCheck in infrared.jsonc). */
export function updateCheckEnabled(env: { UPDATE_CHECK?: string }): boolean {
  return env.UPDATE_CHECK !== "off";
}

export type UpdateCheckOutcome = "off" | "not_due" | "checked" | "failed";

export interface UpdateCheckOptions {
  /** The running release; 0.0.0 (a development build) is never checked. */
  version: string;
  /** False when the install turned the check off (updateCheck in infrared.jsonc). */
  enabled: boolean;
}

/**
 * Looks up the newest release on npm at most once a day and stores it for the System page. A plain
 * GET with nothing about the install in it: no telemetry. Never throws, so it can't fail the step
 * it runs in.
 */
export async function checkForUpdateIfDue(
  db: D1Database,
  fetcher: (input: string, init: RequestInit) => Promise<Response>,
  now: number,
  options: UpdateCheckOptions,
): Promise<UpdateCheckOutcome> {
  if (!options.enabled || options.version === DEVELOPMENT_VERSION) return "off";
  let last: Awaited<ReturnType<typeof readLatestRelease>> = null;
  try {
    last = await readLatestRelease(db);
    if (last !== null && now - Date.parse(last.checkedAt) < DAY_MS) return "not_due";
    const response = await fetcher(RELEASE_SOURCE, {
      headers: { accept: "application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(5_000),
    });
    let version: string | null = null;
    if (response.ok) {
      const text = await readCapped(response, MAX_MANIFEST_BYTES);
      if (text === null) throw new Error("npm's answer was too large");
      const body = JSON.parse(text) as { version?: unknown } | null;
      version = typeof body?.version === "string" && isVersion(body.version) ? body.version : null;
    } else if (response.status !== 404) {
      throw new Error(`npm answered ${String(response.status)}`);
    }
    await recordLatestRelease(db, { version, checkedAt: new Date(now).toISOString() }).run();
    return "checked";
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "update_check_failed",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    // Keep what was known and try again tomorrow, rather than every run while npm is down.
    try {
      await recordLatestRelease(db, {
        version: last?.version ?? null,
        checkedAt: new Date(now).toISOString(),
      }).run();
    } catch {
      // The database is unreachable too; the next run tries again.
    }
    return "failed";
  }
}
