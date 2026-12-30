import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { readDefaultBranches, recordDefaultBranch } from "./state";

describe("default branches", () => {
  it("reads nothing before any is recorded", async () => {
    expect(await readDefaultBranches(env.DB)).toEqual(new Map());
  });

  it("records each repository's branch, writing only when it changes", async () => {
    const at = "2026-11-29T12:00:00.000Z";
    const first = await recordDefaultBranch(env.DB, "example/site.au", "main", at).run();
    expect(first.meta.changes).toBe(1);
    await recordDefaultBranch(env.DB, "example/other", "trunk", at).run();
    const again = await recordDefaultBranch(env.DB, "example/site.au", "main", at).run();
    expect(again.meta.changes).toBe(0);
    await recordDefaultBranch(env.DB, "example/site.au", "production", at).run();
    expect(await readDefaultBranches(env.DB)).toEqual(
      new Map([
        ["example/site.au", "production"],
        ["example/other", "trunk"],
      ]),
    );
  });
});
