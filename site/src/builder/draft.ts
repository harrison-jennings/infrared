/**
 * The topology builder's draft as plain data, read from topology.yml (doc.ts), and helpers for
 * reading it. These never change a draft in place.
 */

export type Json = null | boolean | number | string | Json[] | JsonObject;
export interface JsonObject {
  [key: string]: Json;
}
export type Draft = JsonObject;
export type Path = readonly (string | number)[];

export function isObject(value: Json | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The objects in a list, or none when it isn't one. */
export function objects(value: Json | undefined): JsonObject[] {
  return Array.isArray(value) ? value.filter(isObject) : [];
}

export function text(value: Json | undefined): string {
  return typeof value === "string" ? value : "";
}

export function getIn(value: Json | undefined, path: Path): Json | undefined {
  let here = value;
  for (const key of path) {
    if (typeof key === "number") {
      if (!Array.isArray(here)) return undefined;
      here = here[key];
    } else {
      if (!isObject(here)) return undefined;
      here = here[key];
    }
  }
  return here;
}

/** An ID from a name: lower-case letters, digits and single hyphens, at most 48 characters. */
export function slug(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/, "");
}

/** `base`, or `base-2`, `base-3` and so on: the first not already taken. */
export function uniqueId(base: string, taken: ReadonlySet<string>): string {
  const root = slug(base) || "item";
  if (!taken.has(root)) return root;
  for (let number = 2; ; number += 1) {
    const suffix = `-${String(number)}`;
    const id = `${root.slice(0, 48 - suffix.length).replace(/-+$/, "")}${suffix}`;
    if (!taken.has(id)) return id;
  }
}

export function projectsOf(draft: Draft): JsonObject[] {
  return objects(draft.projects);
}

export function nodesOf(project: JsonObject | undefined): JsonObject[] {
  return objects(project?.nodes);
}

export function edgesOf(project: JsonObject | undefined): JsonObject[] {
  return objects(project?.edges);
}

/** Every node ID in the topology: they're unique across all its projects. */
export function nodeIds(draft: Draft): Set<string> {
  return new Set(
    projectsOf(draft).flatMap((project) => nodesOf(project).map((node) => text(node.id))),
  );
}

/** Monitor and heartbeat IDs, which share one namespace. */
export function checkIds(draft: Draft): Set<string> {
  return new Set(
    [...objects(draft.monitors), ...objects(draft.heartbeats)].map((item) => text(item.id)),
  );
}
