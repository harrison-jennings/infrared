import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readLatestRelease, recordLatestRelease } from "../db/system-state";
import { checkForUpdateIfDue, RELEASE_SOURCE } from "./updates";

const DAY = 86_400_000;
const now = Date.UTC(2026, 11, 31, 12, 0);
const on = { version: "0.1.0", enabled: true };

function registry(response: Response | Error) {
  return vi.fn<(input: string, init: RequestInit) => Promise<Response>>(() =>
    response instanceof Error ? Promise.reject(response) : Promise.resolve(response),
  );
}

const latest = (version: unknown) => new Response(JSON.stringify({ name: "getinfrared", version }));

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM system_state WHERE key = 'latest_release'").run();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("checkForUpdateIfDue", () => {
  it("stores the latest release from npm, asking for nothing else", async () => {
    const fetcher = registry(latest("0.2.0"));
    expect(await checkForUpdateIfDue(env.DB, fetcher, now, on)).toBe("checked");
    expect(fetcher).toHaveBeenCalledOnce();
    const [url, init] = fetcher.mock.calls[0] ?? [];
    expect(url).toBe(RELEASE_SOURCE);
    expect(url).toBe("https://registry.npmjs.org/getinfrared/latest");
    expect(init?.headers).toEqual({ accept: "application/json" });
    expect(init?.redirect).toBe("manual");
    expect(await readLatestRelease(env.DB)).toEqual({
      version: "0.2.0",
      checkedAt: new Date(now).toISOString(),
    });
  });

  it("looks at most once a day", async () => {
    await checkForUpdateIfDue(env.DB, registry(latest("0.2.0")), now, on);
    const fetcher = registry(latest("0.3.0"));
    expect(await checkForUpdateIfDue(env.DB, fetcher, now + DAY - 1, on)).toBe("not_due");
    expect(fetcher).not.toHaveBeenCalled();
    expect(await checkForUpdateIfDue(env.DB, fetcher, now + DAY, on)).toBe("checked");
    expect((await readLatestRelease(env.DB))?.version).toBe("0.3.0");
  });

  it("never runs when turned off or in a development build", async () => {
    const fetcher = registry(latest("0.2.0"));
    expect(await checkForUpdateIfDue(env.DB, fetcher, now, { ...on, enabled: false })).toBe("off");
    expect(await checkForUpdateIfDue(env.DB, fetcher, now, { ...on, version: "0.0.0" })).toBe(
      "off",
    );
    expect(fetcher).not.toHaveBeenCalled();
    expect(await readLatestRelease(env.DB)).toBeNull();
  });

  it("records no release when the package isn't published, or the answer isn't a version", async () => {
    await checkForUpdateIfDue(env.DB, registry(new Response("{}", { status: 404 })), now, on);
    expect((await readLatestRelease(env.DB))?.version).toBeNull();
    await checkForUpdateIfDue(env.DB, registry(latest("<b>9.9.9</b>")), now + DAY, on);
    expect((await readLatestRelease(env.DB))?.version).toBeNull();
  });

  it("keeps the last known release and waits a day when npm fails, redirects or answers too much", async () => {
    await recordLatestRelease(env.DB, {
      version: "0.2.0",
      checkedAt: new Date(now - 2 * DAY).toISOString(),
    }).run();
    const tooLarge = new Response(JSON.stringify({ version: "0.3.0", pad: "x".repeat(300_000) }));
    const redirect = new Response(null, {
      status: 302,
      headers: { location: "https://example.com/" },
    });
    for (const failure of [
      new Error("timed out"),
      new Response("", { status: 503 }),
      tooLarge,
      redirect,
    ]) {
      await env.DB.prepare(
        "UPDATE system_state SET value = json_set(value, '$.checkedAt', ?) WHERE key = 'latest_release'",
      )
        .bind(new Date(now - 2 * DAY).toISOString())
        .run();
      expect(await checkForUpdateIfDue(env.DB, registry(failure), now, on)).toBe("failed");
      expect(await readLatestRelease(env.DB)).toEqual({
        version: "0.2.0",
        checkedAt: new Date(now).toISOString(),
      });
    }
  });
});
