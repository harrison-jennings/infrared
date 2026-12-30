/**
 * The address of a file in public/, such as a project's icon, wherever the app is served from:
 * the dashboard at the root, the demo under /demo/.
 */
export function publicPath(path: string): string {
  if (!path.startsWith("/") || path.startsWith("//")) return path;
  return `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;
}
