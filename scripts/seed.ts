/**
 * Writes sample-data SQL for the local or Preview database. Use the npm scripts, which can only
 * target those databases:
 *
 *   npm run db:seed:local
 *   npm run db:seed:preview
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import type { CompiledTopology } from "../src/shared/topology.ts";
import { generateSeedSql } from "./seed/generate.ts";
import { sampleSnapshot } from "./seed/status.ts";

const { values } = parseArgs({
  options: {
    output: { type: "string", default: ".wrangler/seed.sql" },
    snapshot: { type: "string", default: ".wrangler/status-snapshot.json" },
  },
});

const topology = JSON.parse(
  readFileSync("src/generated/topology.json", "utf8"),
) as CompiledTopology;
mkdirSync(dirname(values.output), { recursive: true });
writeFileSync(values.output, generateSeedSql(topology, Date.now()));
console.log(
  `Wrote sample data for ${String(topology.monitors.length)} monitors to ${values.output}`,
);
// The status page's matching sample snapshot, for its Previews and local development.
writeFileSync(values.snapshot, JSON.stringify(sampleSnapshot(topology, Date.now())));
console.log(`Wrote a sample status snapshot to ${values.snapshot}`);
