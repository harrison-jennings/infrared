/**
 * npm create infrared [folder]: starts a new install in `folder` (default: infrared).
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { scaffold, ScaffoldError } from "./scaffold.ts";

const here = dirname(fileURLToPath(import.meta.url));
const dir = process.argv[2] ?? "infrared";
const manifest = join(here, "package.json");
const version = existsSync(manifest)
  ? ((JSON.parse(readFileSync(manifest, "utf8")) as { version?: string }).version ?? "0.0.0")
  : "0.0.0";

try {
  scaffold(dir, { version, topologyExample: join(here, "template/topology.yml") });
  console.log(
    `Created ${dir}.\n\nNext:\n  cd ${dir}\n  npm install\n  npx wrangler login\n  npx infrared setup`,
  );
} catch (error) {
  if (!(error instanceof ScaffoldError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
