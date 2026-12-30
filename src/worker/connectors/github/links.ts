import type { RunReference } from "../../../shared/api";
import type { RunRecord } from "../../../shared/records";

/*
 * Where the GitHub connector's records can be seen at their source, and how a run is referred to
 * there. Kept with the connector so nothing else reads its run IDs.
 */

const BUILD_ID = /^workers-builds:([0-9a-f]{8})/;

/** "#182" for a workflow run; the first eight characters of a Workers Builds build's ID. */
export function runReference(run: Pick<RunRecord, "id" | "number">): RunReference | null {
  const build = BUILD_ID.exec(run.id)?.[1];
  if (build !== undefined) return { kind: "build", id: build };
  if (run.id.startsWith("actions:") && run.number !== null) {
    return { kind: "run", id: `#${String(run.number)}` };
  }
  return null;
}

export function commitUrl(repository: string, sha: string): string {
  return `https://github.com/${repository}/commit/${sha}`;
}

export function pullRequestUrl(repository: string, number: number): string {
  return `https://github.com/${repository}/pull/${String(number)}`;
}
