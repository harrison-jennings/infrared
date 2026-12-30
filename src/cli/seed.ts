/**
 * Sample data for an install's Previews, built from its own topology, so a Preview shows how
 * checks, incidents and history look rather than an empty dashboard. Only ever written to the
 * Preview database and the Preview status namespace: never to production.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { generateSeedSql } from "../../scripts/seed/generate.ts";
import { sampleSnapshot } from "../../scripts/seed/status.ts";
import type { CompiledTopology } from "../shared/topology.ts";
import { InstallError } from "./errors.ts";
import type { Wrangler } from "./wrangler.ts";

const SEED_FILE = ".infrared/seed.sql";
const SNAPSHOT_FILE = ".infrared/status-snapshot.json";

export interface SeedOptions {
  root: string;
  wrangler: Wrangler;
  topology: CompiledTopology;
  /** The Wrangler config whose PREVIEW_DB binding is the Preview database. */
  previewConfig: string;
  /** Replace sample data that's already there. */
  reseed: boolean;
  now: number;
  log: (line: string) => void;
}

function write(root: string, file: string, content: string): void {
  const path = join(root, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

/** How many checks the Preview database holds, or null when Wrangler can't say. */
async function checkCount(options: SeedOptions): Promise<number | null> {
  const result = await options.wrangler([
    "d1",
    "execute",
    "PREVIEW_DB",
    "--remote",
    "--config",
    options.previewConfig,
    "--json",
    "--command",
    "SELECT COUNT(*) AS n FROM check_results",
  ]);
  if (result.code !== 0) return null;
  try {
    const parsed = JSON.parse(result.stdout) as { results?: { n?: unknown }[] }[];
    const n = parsed[0]?.results?.[0]?.n;
    return typeof n === "number" ? n : null;
  } catch {
    return null;
  }
}

/**
 * Fills the Preview database with sample data when it has none (or always, with reseed). Returns
 * whether it wrote any.
 */
export async function seedPreviewDatabase(options: SeedOptions): Promise<boolean> {
  if (!options.reseed) {
    const count = await checkCount(options);
    if (count === null) throw new InstallError("Couldn't read the Preview database.");
    if (count > 0) {
      options.log("The Preview database already has data. --reseed replaces it.");
      return false;
    }
  }
  write(options.root, SEED_FILE, generateSeedSql(options.topology, options.now));
  const result = await options.wrangler(
    [
      "d1",
      "execute",
      "PREVIEW_DB",
      "--remote",
      "--config",
      options.previewConfig,
      "--yes",
      "--file",
      SEED_FILE,
    ],
    { show: true },
  );
  if (result.code !== 0)
    throw new InstallError("Couldn't write sample data to the Preview database.");
  options.log("Wrote sample data to the Preview database.");
  return true;
}

/** Writes a sample status snapshot, as of now, to the Preview status namespace. */
export async function seedPreviewStatus(
  options: Pick<SeedOptions, "root" | "wrangler" | "topology" | "now" | "log"> & {
    namespaceId: string;
  },
): Promise<void> {
  write(options.root, SNAPSHOT_FILE, JSON.stringify(sampleSnapshot(options.topology, options.now)));
  const result = await options.wrangler(
    [
      "kv",
      "key",
      "put",
      "snapshot",
      "--path",
      SNAPSHOT_FILE,
      "--namespace-id",
      options.namespaceId,
      "--remote",
    ],
    { show: true },
  );
  if (result.code !== 0) throw new InstallError("Couldn't write the sample status snapshot.");
}
