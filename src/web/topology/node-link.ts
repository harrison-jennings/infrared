/** Opens a node's details over the Control Room, keeping the page and any filter. */
export function nodeLink(nodeId: string) {
  return { search: `?node=${encodeURIComponent(nodeId)}` };
}

/** Opens a commit's panel over the current page. */
export function changeLink(projectId: string, sha: string) {
  return { search: `?commit=${encodeURIComponent(`${projectId}:${sha}`)}` };
}

/** The project and commit a `?commit=` value names, or null. */
export function parseChange(value: string | null): { project: string; sha: string } | null {
  if (value === null) return null;
  const at = value.lastIndexOf(":");
  if (at <= 0) return null;
  const sha = value.slice(at + 1);
  return /^[0-9a-f]{40}$/.test(sha) ? { project: value.slice(0, at), sha } : null;
}

/** Opens a heartbeat's panel over the Control Room, keeping the page and any filter. */
export function heartbeatLink(heartbeatId: string) {
  return { search: `?heartbeat=${encodeURIComponent(heartbeatId)}` };
}
