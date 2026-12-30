import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { rollupSql } from "../src/worker/db/rollup-sql";

describe("check_rollups migration", () => {
  it("backfills with exactly the statement each cycle runs, over all history", () => {
    const migration = readFileSync("migrations/0005_check_rollups.sql", "utf8");
    const insert = migration.slice(migration.indexOf("INSERT INTO check_rollups"));
    const normalise = (sql: string) => sql.replace(/;\s*$/, "").replace(/\s+/g, " ").trim();
    expect(normalise(insert)).toBe(normalise(rollupSql(null)));
  });
});
