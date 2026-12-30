import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { compileTopology } from "../../scripts/topology/compile.ts";
import { scaffold, ScaffoldError } from "./scaffold.ts";

const options = { version: "0.3.1", topologyExample: "config/topology.example.yml" };
let parent: string;

beforeEach(() => {
  parent = mkdtempSync(join(tmpdir(), "infrared-create-"));
});

afterEach(() => {
  rmSync(parent, { recursive: true, force: true });
});

describe("scaffold", () => {
  it("starts an install that depends on this version and ignores generated files", () => {
    const dir = join(parent, "My Ops");
    expect(scaffold(dir, options).sort()).toEqual([
      ".github/dependabot.yml",
      ".gitignore",
      "AGENTS.md",
      "README.md",
      "icons/.gitkeep",
      "package.json",
      "topology.yml",
    ]);
    const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
      name: string;
      private: boolean;
      dependencies: Record<string, string>;
    };
    expect(manifest).toMatchObject({ name: "my-ops", private: true });
    expect(manifest.dependencies).toEqual({ getinfrared: "^0.3.1" });
    const ignored = readFileSync(join(dir, ".gitignore"), "utf8").split("\n");
    for (const path of ["node_modules/", ".infrared/", "wrangler.jsonc", ".dev.vars*"]) {
      expect(ignored).toContain(path);
    }
    expect(existsSync(join(dir, "infrared.jsonc"))).toBe(false);
  });

  it("gives a topology that compiles, with its schema from the package", () => {
    const dir = join(parent, "ops");
    scaffold(dir, options);
    const topology = readFileSync(join(dir, "topology.yml"), "utf8");
    expect(topology.split("\n")[0]).toBe(
      "# yaml-language-server: $schema=./node_modules/getinfrared/schema/topology.schema.json",
    );
    expect(compileTopology(topology, { readIcon: () => null }).projects.length).toBeGreaterThan(0);
  });

  it("refuses a folder that isn't empty, and accepts an empty one", () => {
    const full = join(parent, "full");
    mkdirSync(full);
    writeFileSync(join(full, "notes.txt"), "");
    expect(() => scaffold(full, options)).toThrow(ScaffoldError);
    const empty = join(parent, "empty");
    mkdirSync(empty);
    expect(scaffold(empty, options)).toContain("package.json");
  });
});
