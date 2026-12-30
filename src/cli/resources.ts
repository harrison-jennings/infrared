import type { Wrangler } from "./wrangler.ts";

export interface Database {
  uuid: string;
  name: string;
}

export interface Namespace {
  id: string;
  title: string;
}

function parseList(text: string): unknown[] | null {
  try {
    const value = JSON.parse(text) as unknown;
    return Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

/** The account's D1 databases, or null when Wrangler can't list them (usually: not logged in). */
export async function listDatabases(wrangler: Wrangler): Promise<Database[] | null> {
  const result = await wrangler(["d1", "list", "--json"]);
  return result.code === 0 ? (parseList(result.stdout) as Database[] | null) : null;
}

/** The account's KV namespaces, or null when Wrangler can't list them. */
export async function listNamespaces(wrangler: Wrangler): Promise<Namespace[] | null> {
  const result = await wrangler(["kv", "namespace", "list"]);
  return result.code === 0 ? (parseList(result.stdout) as Namespace[] | null) : null;
}

/**
 * The names of a Worker's secrets; "no-worker" when Wrangler says the Worker doesn't exist; null
 * when they couldn't be read for any other reason, which must never be taken as "none set".
 */
export async function listSecretNames(
  wrangler: Wrangler,
  worker: string,
): Promise<string[] | "no-worker" | null> {
  const result = await wrangler(["secret", "list", "--name", worker]);
  if (result.code !== 0) {
    // eslint-disable-next-line no-control-regex -- strips Wrangler's colour codes
    const plain = `${result.stderr}${result.stdout}`.replace(/\u001b\[[0-9;]*m/g, "");
    return plain.includes(`Worker "${worker}" not found`) ? "no-worker" : null;
  }
  return (
    (parseList(result.stdout) as { name: string }[] | null)?.map((secret) => secret.name) ?? null
  );
}
