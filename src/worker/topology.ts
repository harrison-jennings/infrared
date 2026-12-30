// "@getinfrared/topology" is the install's compiled topology, resolved when the Worker is bundled:
// to src/generated/topology.json here (vite.config.ts, vitest.config.ts, tsconfig.worker.json),
// and to the install's own compiled file when an install bundles the published Worker
// (scripts/package/). Nothing else in the Worker reads the topology file.
import compiled from "@getinfrared/topology";
import type { CompiledTopology } from "../shared/topology";

/** The topology compiled from the install's topology.yml at build time. */
export const topology = compiled as CompiledTopology;
