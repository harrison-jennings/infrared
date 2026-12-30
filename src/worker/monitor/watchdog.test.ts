import { describe, expect, it } from "vitest";
import { watchdogAnswered, watchdogService } from "../../shared/watchdog";
import type { CycleRecord } from "../db/usage";
import { watchdogView } from "../api/system";
import { pingWatchdog, watchdogTarget } from "./watchdog";

const URL_SET = "https://uptime.betterstack.com/api/v1/heartbeat/abc123";

function env(value?: string): Env {
  return (value === undefined ? {} : { WATCHDOG_URL: value }) as unknown as Env;
}

function cycle(minute: string, watchdog: number | null): CycleRecord {
  return {
    runId: `2026-12-08T10:${minute}Z`,
    completedAt: `2026-12-08T10:${minute}:03.000Z`,
    durationMs: 700,
    checked: 6,
    failed: 0,
    subrequests: 7,
    watchdog,
  };
}

describe("watchdogTarget", () => {
  it("is off without WATCHDOG_URL, and takes only an https URL", () => {
    expect(watchdogTarget(env())).toBeNull();
    expect(watchdogTarget(env("  "))).toBeNull();
    expect(watchdogTarget(env(URL_SET))).toEqual({ url: new URL(URL_SET) });
    expect(watchdogTarget(env("http://uptime.betterstack.com/api/v1/heartbeat/abc"))).toEqual({
      problem: "invalid",
    });
    expect(watchdogTarget(env("not a url"))).toEqual({ problem: "invalid" });
  });
});

describe("pingWatchdog", () => {
  it("sends one GET that follows no redirect, and returns the status", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const status = await pingWatchdog((url, init) => {
      calls.push({ url: url.href, init });
      return Promise.resolve(new Response("OK", { status: 200 }));
    }, new URL(URL_SET));
    expect(status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(URL_SET);
    expect(calls[0]?.init).toMatchObject({ method: "GET", redirect: "manual" });
    expect(calls[0]?.init.signal).toBeInstanceOf(AbortSignal);
  });

  it("returns a refusal's status, and 0 when nothing answered", async () => {
    expect(
      await pingWatchdog(
        () => Promise.resolve(new Response(null, { status: 404 })),
        new URL(URL_SET),
      ),
    ).toBe(404);
    expect(await pingWatchdog(() => Promise.reject(new Error("timed out")), new URL(URL_SET))).toBe(
      0,
    );
  });
});

describe("watchdog words", () => {
  it("names known services by their host, and counts only a 2xx as answered", () => {
    expect(watchdogService("uptime.betterstack.com")).toBe("Better Stack");
    expect(watchdogService("hc-ping.com")).toBe("Healthchecks.io");
    expect(watchdogService("ping.example.com")).toBe("ping.example.com");
    expect(watchdogAnswered(200)).toBe(true);
    expect(watchdogAnswered(204)).toBe(true);
    expect(watchdogAnswered(302)).toBe(false);
    expect(watchdogAnswered(0)).toBe(false);
  });
});

describe("watchdogView", () => {
  it("shows the setting and the newest ping, never the URL", () => {
    expect(watchdogView(null, [cycle("00", 200)])).toEqual({
      setup: "off",
      service: null,
      last: null,
    });
    expect(watchdogView({ problem: "invalid" }, [])).toEqual({
      setup: "invalid",
      service: null,
      last: null,
    });
    const target = { url: new URL(URL_SET) };
    // The newest cycle that pinged: a later one without a ping (an older record) is passed over.
    expect(watchdogView(target, [cycle("00", 200), cycle("01", 0), cycle("02", null)])).toEqual({
      setup: "on",
      service: "Better Stack",
      last: { at: "2026-12-08T10:01:03.000Z", status: 0 },
    });
    expect(watchdogView(target, [])).toMatchObject({ setup: "on", last: null });
    expect(JSON.stringify(watchdogView(target, [cycle("00", 200)]))).not.toContain("abc123");
  });
});
