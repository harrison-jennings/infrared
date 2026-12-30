import { GITHUB_PERMISSIONS } from "../../../shared/connectors";
import { object } from "./map";

/**
 * The credential guard: an installation's permissions, as GitHub reports them,
 * against the manifest. Any permission the manifest doesn't list, or any level above read, stops
 * the connector. A missing one stops it too, since its reads would fail. Each problem is a fixed
 * template filled with GitHub's own names.
 */
export function permissionProblems(raw: unknown): string[] {
  const granted = object(raw) ?? {};
  const problems: string[] = [];
  for (const [name, level] of Object.entries(granted)) {
    const allowed = GITHUB_PERMISSIONS[name];
    if (allowed === undefined || level !== allowed) {
      problems.push(
        `Has ${name}: ${typeof level === "string" ? level : "unknown"}, beyond its manifest`,
      );
    }
  }
  for (const name of Object.keys(GITHUB_PERMISSIONS)) {
    if (!(name in granted)) problems.push(`Lacks ${name}: read`);
  }
  return problems;
}
