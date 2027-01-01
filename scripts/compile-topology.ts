/**
 * Validates the topology YAML and writes the compiled JSON the Worker bundles at build time.
 *
 * Usage: node scripts/compile-topology.ts [--input <yaml>] [--output <json>] [--allow-http-localhost]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { compileTopology, TopologyValidationError } from "./topology/compile.ts";
import { summarizeTopology } from "./topology/summary.ts";

const { values } = parseArgs({
  options: {
    input: { type: "string", default: "config/topology.demo.yml" },
    output: { type: "string", default: "src/generated/topology.json" },
    "allow-http-localhost": { type: "boolean", default: false },
  },
});

try {
  const topology = compileTopology(readFileSync(values.input, "utf8"), {
    allowHttpLocalhost: values["allow-http-localhost"],
    readIcon: (fileName) => {
      const path = join("public/icons", fileName);
      return existsSync(path) ? readFileSync(path) : null;
    },
    warn: (message) => {
      console.warn(`  Warning: ${message}.`);
    },
  });
  mkdirSync(dirname(values.output), { recursive: true });
  writeFileSync(values.output, `${JSON.stringify(topology, null, 2)}\n`);

  console.log(`Compiled ${values.input} -> ${values.output} (${topology.hash.slice(0, 19)})`);
  const summary = summarizeTopology(topology);
  for (const line of summary.lines) console.log(line);
  for (const warning of summary.warnings) console.warn(warning);
} catch (error) {
  if (!(error instanceof TopologyValidationError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
