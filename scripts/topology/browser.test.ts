import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { ValidateFunction } from "ajv";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { standaloneValidator } from "./browser-plugin.ts";
import { sha256Hex as browserHash } from "./hash.browser.ts";
import { sha256Hex } from "./hash.ts";
import { validateSchema } from "./validate.ts";

/** The generated validator, written where Node resolves its import of Ajv's helper. */
async function generated(): Promise<ValidateFunction> {
  const folder = fileURLToPath(new URL("../../node_modules/.tmp/", import.meta.url));
  mkdirSync(folder, { recursive: true });
  const file = `${folder}topology-validator.mjs`;
  writeFileSync(file, standaloneValidator());
  const module = (await import(pathToFileURL(file).href)) as { validateSchema: ValidateFunction };
  return module.validateSchema;
}

const yaml = (path: string): unknown => parse(readFileSync(path, "utf8"));

describe("the browser's topology validator", () => {
  it("agrees with Ajv's on valid and invalid topologies", async () => {
    const browser = await generated();
    const demo = yaml("config/topology.demo.yml");
    const cases: unknown[] = [
      demo,
      yaml("config/topology.example.yml"),
      {},
      { version: 2, projects: [], monitors: [] },
      { version: 1, projects: [{ id: "a" }], monitors: [{ id: "BAD" }] },
      {
        version: 1,
        projects: [
          {
            id: "a",
            label: "A",
            repository: "o/a",
            nodes: [{ id: "n", kind: "runtime", label: "N", platform: "nowhere" }],
            edges: [],
          },
        ],
        monitors: [{ id: "m", label: "M", project: "a", url: "https://a.example", extra: 1 }],
      },
    ];
    for (const item of cases) {
      // Both fill in defaults, so each gets its own copy.
      const one = structuredClone(item);
      const two = structuredClone(item);
      expect(browser(one)).toBe(validateSchema(two));
      expect(browser.errors ?? null).toEqual(validateSchema.errors ?? null);
      expect(one).toEqual(two);
    }
  });

  it("has nothing left that only CommonJS can load", () => {
    expect(standaloneValidator()).not.toMatch(/require\(/);
  });
});

describe("the browser's SHA-256", () => {
  it("matches Node's", () => {
    const texts = [
      "",
      "abc",
      "a".repeat(55),
      "a".repeat(56),
      "a".repeat(64),
      "ünïcode ✓ 🛰",
      "x".repeat(10_000),
    ];
    for (const text of texts) expect(browserHash(text)).toBe(sha256Hex(text));
  });
});
