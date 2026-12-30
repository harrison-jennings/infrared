/**
 * What the form does, as edits to topology.yml (doc.ts): add a project or a node, connect two
 * nodes, rename an ID everywhere it's named, and so on. Each reads the draft as it stands and
 * returns the edits; nothing here changes the draft itself.
 */
import type { NodeKind, Relationship } from "../../../src/shared/topology.ts";
import type { Edit } from "./doc.ts";
import {
  checkIds,
  edgesOf,
  isObject,
  nodeIds,
  nodesOf,
  objects,
  projectsOf,
  slug,
  text,
  uniqueId,
  type Draft,
  type Json,
  type JsonObject,
  type Path,
} from "./draft.ts";

/** The file a blank builder starts from: one project, its repository read by the GitHub App. */
export const BLANK_YAML = `version: 1
projects:
  - id: project-1
    nodes:
      - { id: repo, kind: repository, source: { connector: github } }
    edges: []
monitors: []
`;

const RELATIONSHIPS: readonly [Relationship, readonly NodeKind[], NodeKind][] = [
  ["deploys-through", ["repository"], "delivery"],
  ["deploys", ["delivery"], "runtime"],
  ["serves", ["runtime"], "endpoint"],
  ["proxies-to", ["runtime"], "runtime"],
  ["publishes", ["delivery"], "listing"],
  ["writes-to", ["delivery", "runtime"], "runtime"],
];

/** The relationships that can join a node of one kind to one of another, as the compiler allows. */
export function relationshipsBetween(from: NodeKind, to: NodeKind): Relationship[] {
  return RELATIONSHIPS.filter(([, starts, end]) => starts.includes(from) && end === to).map(
    ([name]) => name,
  );
}

/** What can come after a node of each kind, in the order the add menu offers them. */
export const NEXT_KINDS: Readonly<Record<NodeKind, readonly NodeKind[]>> = {
  repository: ["delivery"],
  delivery: ["runtime", "listing"],
  runtime: ["endpoint", "runtime"],
  endpoint: [],
  listing: [],
};

export function kindOf(node: Json | undefined): NodeKind | null {
  const kind = isObject(node) ? node.kind : undefined;
  return kind === "repository" ||
    kind === "delivery" ||
    kind === "runtime" ||
    kind === "endpoint" ||
    kind === "listing"
    ? kind
    : null;
}

const set = (path: Path, value: Json | undefined): Edit => ({ path, value });

/** A repository's name, from owner/name. */
export function repositoryName(repository: string): string {
  return repository.split("/")[1] ?? "";
}

/** A new project: an ID of its own and a repository node the GitHub App reads. */
export function addProject(draft: Draft): Edit[] {
  const projects = projectsOf(draft);
  const id = uniqueId(
    `project-${String(projects.length + 1)}`,
    new Set(projects.map((one) => text(one.id))),
  );
  const repo = uniqueId(projects.length === 0 ? "repo" : `${id}-repo`, nodeIds(draft));
  return [
    set(["projects", projects.length], {
      id,
      nodes: [{ id: repo, kind: "repository", source: { connector: "github" } }],
      edges: [],
    }),
  ];
}

/** A project gone, with the monitors and heartbeats that were its own. */
export function removeProject(draft: Draft, index: number): Edit[] {
  const id = text(projectsOf(draft)[index]?.id);
  const edits: Edit[] = [];
  // From the end, so each index still points where it did.
  objects(draft.heartbeats)
    .map((one, at) => [one, at] as const)
    .filter(([one]) => text(one.project) === id)
    .reverse()
    .forEach(([, at]) => edits.push(set(["heartbeats", at], undefined)));
  objects(draft.monitors)
    .map((one, at) => [one, at] as const)
    .filter(([one]) => text(one.project) === id)
    .reverse()
    .forEach(([, at]) => edits.push(set(["monitors", at], undefined)));
  edits.push(set(["projects", index], undefined));
  return edits;
}

/** A project's ID changed, and everything that names it. */
export function renameProject(draft: Draft, index: number, id: string): Edit[] {
  const old = text(projectsOf(draft)[index]?.id);
  if (old === id) return [];
  const edits = [set(["projects", index, "id"], id)];
  objects(draft.monitors).forEach((one, at) => {
    if (text(one.project) === old) edits.push(set(["monitors", at, "project"], id));
  });
  objects(draft.heartbeats).forEach((one, at) => {
    if (text(one.project) === old) edits.push(set(["heartbeats", at, "project"], id));
  });
  return edits;
}

/** The ID a project takes from its name, while its ID is still the one it was given. */
function followsName(project: JsonObject): boolean {
  const id = text(project.id);
  return /^project-\d+$/.test(id) || id === slug(text(project.label)) || id === "";
}

/** A project's name, its ID following it until the ID's been chosen by hand. */
export function nameProject(draft: Draft, index: number, label: string): Edit[] {
  const project = projectsOf(draft)[index];
  if (project === undefined) return [];
  const edits = [set(["projects", index, "label"], label === "" ? undefined : label)];
  if (followsName(project) && slug(label) !== "") {
    const taken = new Set(
      projectsOf(draft)
        .filter((_, at) => at !== index)
        .map((one) => text(one.id)),
    );
    edits.push(...renameProject(draft, index, uniqueId(label, taken)));
  }
  return edits;
}

/**
 * A project's repository, owner/name. Its repository node's name follows it, as does the project's
 * name while it has none.
 */
export function setRepository(draft: Draft, index: number, repository: string): Edit[] {
  const project = projectsOf(draft)[index];
  if (project === undefined) return [];
  const old = text(project.repository);
  const edits = [
    set(["projects", index, "repository"], repository === "" ? undefined : repository),
  ];
  const name = repositoryName(repository);
  nodesOf(project).forEach((node, at) => {
    const label = text(node.label);
    if (node.kind === "repository" && (label === "" || label === repositoryName(old)))
      edits.push(set(["projects", index, "nodes", at, "label"], name === "" ? undefined : name));
  });
  return edits;
}

/** What a new node of each kind starts with. */
function startOf(kind: NodeKind): JsonObject {
  switch (kind) {
    case "repository":
      return { source: { connector: "github" } };
    default:
      return {};
  }
}

/** The base of a new node's ID: its project's and its kind's. */
function idBase(project: JsonObject, kind: NodeKind): string {
  const words: Record<NodeKind, string> = {
    repository: "repo",
    delivery: "deploy",
    runtime: "runtime",
    endpoint: "site",
    listing: "listing",
  };
  const id = text(project.id);
  return /^project-\d+$/.test(id) ? words[kind] : `${id}-${words[kind]}`;
}

/** A new node after another, joined by the relationship their kinds take. Returns its index too. */
export function addNode(
  draft: Draft,
  project: number,
  kind: NodeKind,
  after: number | null,
  fields: JsonObject = {},
): { edits: Edit[]; index: number } {
  const owner = projectsOf(draft)[project];
  if (owner === undefined) return { edits: [], index: -1 };
  const nodes = nodesOf(owner);
  const id = uniqueId(idBase(owner, kind), nodeIds(draft));
  const edits = [
    set(["projects", project, "nodes", nodes.length], { id, kind, ...startOf(kind), ...fields }),
  ];
  const from = after === null ? undefined : nodes[after];
  const fromKind = kindOf(from);
  const relationship = fromKind === null ? undefined : relationshipsBetween(fromKind, kind)[0];
  if (from !== undefined && relationship !== undefined) {
    edits.push(
      set(["projects", project, "edges", edgesOf(owner).length], {
        from: text(from.id),
        to: id,
        relationship,
      }),
    );
  }
  return { edits, index: nodes.length };
}

/** A node gone, with its connections, its monitor and the heartbeats beneath it. */
export function removeNode(draft: Draft, project: number, index: number): Edit[] {
  const owner = projectsOf(draft)[project];
  const node = nodesOf(owner)[index];
  if (owner === undefined || node === undefined) return [];
  const id = text(node.id);
  const edits: Edit[] = [];
  edgesOf(owner)
    .map((edge, at) => [edge, at] as const)
    .filter(([edge]) => text(edge.from) === id || text(edge.to) === id)
    .reverse()
    .forEach(([, at]) => edits.push(set(["projects", project, "edges", at], undefined)));
  objects(draft.heartbeats)
    .map((one, at) => [one, at] as const)
    .filter(([one]) => text(one.project) === text(owner.id) && text(one.on) === id)
    .reverse()
    .forEach(([, at]) => edits.push(set(["heartbeats", at], undefined)));
  const monitor = text(node.monitor);
  const shared = projectsOf(draft).some((one) =>
    nodesOf(one).some((other) => other !== node && text(other.monitor) === monitor),
  );
  if (monitor !== "" && !shared) {
    const at = objects(draft.monitors).findIndex((one) => text(one.id) === monitor);
    if (at !== -1) edits.push(set(["monitors", at], undefined));
  }
  edits.push(set(["projects", project, "nodes", index], undefined));
  return edits;
}

/** A node's ID changed, and its connections and heartbeats with it. */
export function renameNode(draft: Draft, project: number, index: number, id: string): Edit[] {
  const owner = projectsOf(draft)[project];
  const old = text(nodesOf(owner)[index]?.id);
  if (owner === undefined || old === id) return [];
  const edits = [set(["projects", project, "nodes", index, "id"], id)];
  edgesOf(owner).forEach((edge, at) => {
    if (text(edge.from) === old) edits.push(set(["projects", project, "edges", at, "from"], id));
    if (text(edge.to) === old) edits.push(set(["projects", project, "edges", at, "to"], id));
  });
  objects(draft.heartbeats).forEach((one, at) => {
    if (text(one.project) === text(owner.id) && text(one.on) === old)
      edits.push(set(["heartbeats", at, "on"], id));
  });
  return edits;
}

/** A connection from one node to another, by the first relationship their kinds take. */
export function connect(
  draft: Draft,
  project: number,
  from: string,
  to: string,
  relationship?: Relationship,
): Edit[] {
  const owner = projectsOf(draft)[project];
  const nodes = nodesOf(owner);
  const start = kindOf(nodes.find((one) => text(one.id) === from));
  const end = kindOf(nodes.find((one) => text(one.id) === to));
  if (owner === undefined || start === null || end === null) return [];
  const chosen = relationship ?? relationshipsBetween(start, end)[0];
  if (chosen === undefined) return [];
  return [
    set(["projects", project, "edges", edgesOf(owner).length], { from, to, relationship: chosen }),
  ];
}

/** The nodes a node can be connected on to, with the relationships each can take. */
export function targetsFor(
  draft: Draft,
  project: number,
  index: number,
): { index: number; node: JsonObject; relationships: Relationship[] }[] {
  const owner = projectsOf(draft)[project];
  const nodes = nodesOf(owner);
  const node = nodes[index];
  const kind = kindOf(node);
  if (node === undefined || kind === null) return [];
  const id = text(node.id);
  const joined = new Set(
    edgesOf(owner)
      .filter((edge) => text(edge.from) === id)
      .map((edge) => text(edge.to)),
  );
  return nodes.flatMap((other, at) => {
    const otherKind = kindOf(other);
    if (at === index || otherKind === null || joined.has(text(other.id))) return [];
    const relationships = relationshipsBetween(kind, otherKind);
    return relationships.length === 0 ? [] : [{ index: at, node: other, relationships }];
  });
}

/** The host of an address, or "" if it isn't one. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

/** An endpoint checked every minute or not: its monitor made, or taken out. */
export function setMonitored(draft: Draft, project: number, index: number, on: boolean): Edit[] {
  const owner = projectsOf(draft)[project];
  const node = nodesOf(owner)[index];
  if (owner === undefined || node === undefined) return [];
  const monitor = text(node.monitor);
  const at = objects(draft.monitors).findIndex((one) => text(one.id) === monitor);
  if (!on) {
    const edits = [set(["projects", project, "nodes", index, "monitor"], undefined)];
    if (at !== -1) edits.unshift(set(["monitors", at], undefined));
    return edits;
  }
  if (at !== -1) return [];
  const label = text(node.label);
  const id = uniqueId(text(node.id) || label || "site", checkIds(draft));
  const host = /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(label) ? label.toLowerCase() : "";
  const monitorFields: JsonObject = {
    id,
    label: label === "" ? text(owner.label) || id : label,
    project: text(owner.id),
  };
  if (host !== "") monitorFields.url = `https://${host}/`;
  return [
    set(["monitors", objects(draft.monitors).length], monitorFields),
    set(["projects", project, "nodes", index, "monitor"], id),
  ];
}

/** The index of an endpoint's monitor in monitors, or -1. */
export function monitorOf(draft: Draft, node: JsonObject | undefined): number {
  const id = text(node?.monitor);
  if (id === "") return -1;
  return objects(draft.monitors).findIndex((one) => text(one.id) === id);
}

/** A reporter's ID changed, and every source and heartbeat that names it. */
export function renameReporter(draft: Draft, index: number, id: string): Edit[] {
  const old = text(objects(draft.reporters)[index]?.id);
  if (old === id) return [];
  const edits = [set(["reporters", index, "id"], id)];
  projectsOf(draft).forEach((project, p) => {
    nodesOf(project).forEach((node, n) => {
      if (isObject(node.source) && text(node.source.reporter) === old)
        edits.push(set(["projects", p, "nodes", n, "source", "reporter"], id));
    });
  });
  objects(draft.heartbeats).forEach((one, at) => {
    if (text(one.reporter) === old) edits.push(set(["heartbeats", at, "reporter"], id));
  });
  return edits;
}

/** A new reporter named by its label, with an ID of its own. Returns the ID too. */
export function addReporter(draft: Draft, label: string): { edits: Edit[]; id: string } {
  const reporters = objects(draft.reporters);
  const id = uniqueId(label || "reporter", new Set(reporters.map((one) => text(one.id)))).slice(
    0,
    32,
  );
  return {
    id,
    edits: [set(["reporters", reporters.length], { id, label: label || "Reporter" })],
  };
}

/** A new heartbeat on a project's first node, reported by the first reporter if there is one. */
export function addHeartbeat(draft: Draft): Edit[] {
  const heartbeats = objects(draft.heartbeats);
  const project = projectsOf(draft)[0];
  const on = nodesOf(project).find((node) =>
    ["repository", "delivery", "runtime"].includes(text(node.kind)),
  );
  const fields: JsonObject = {
    id: uniqueId(`heartbeat-${String(heartbeats.length + 1)}`, checkIds(draft)),
  };
  if (project !== undefined) fields.project = text(project.id);
  if (on !== undefined) fields.on = text(on.id);
  const reporter = objects(draft.reporters)[0];
  if (reporter !== undefined) fields.reporter = text(reporter.id);
  fields.every = "1d";
  return [set(["heartbeats", heartbeats.length], fields)];
}

/** The ID a thing takes from its label, while its ID is still one it was given. */
export function followLabel(
  path: Path,
  item: JsonObject,
  label: string,
  taken: ReadonlySet<string>,
  given: RegExp,
): Edit[] {
  const id = text(item.id);
  if (!(given.test(id) || id === slug(text(item.label))) || slug(label) === "") return [];
  return [set([...path, "id"], uniqueId(label, taken))];
}

/** Who reads a node: a connector, a reporter, or nothing. */
export type Reader = "github" | "cloudflare" | "report" | "none";

/** The readers a node can have, as the compiler allows them for its kind and pipeline or platform. */
export function readersFor(node: JsonObject): Reader[] {
  switch (node.kind) {
    case "repository":
      // GitHub can't read a repository hosted somewhere else.
      return node.tool === undefined ? ["github", "report", "none"] : ["report", "none"];
    case "delivery":
      return node.pipeline === "workers-builds" ||
        node.pipeline === "github-actions" ||
        node.pipeline === "vercel"
        ? ["github", "report", "none"]
        : ["report", "none"];
    case "runtime":
      return node.platform === "cloudflare-workers"
        ? ["cloudflare", "report", "none"]
        : ["report", "none"];
    default:
      return [];
  }
}

export function readerOf(node: JsonObject): Reader {
  const connector = isObject(node.source) ? text(node.source.connector) : "";
  return connector === "github" || connector === "cloudflare" || connector === "report"
    ? connector
    : "none";
}

/** The source a node keeps when its pipeline or platform changes, or undefined for none. */
function keptSource(node: JsonObject, next: JsonObject): Json | undefined {
  const source = isObject(node.source) ? node.source : null;
  if (source === null) return undefined;
  const readers = readersFor(next);
  const connector = text(source.connector) as Reader;
  if (!readers.includes(connector))
    return readers[0] === "report" ? undefined : { connector: readers[0] ?? "none" };
  if (connector !== "github") return source;
  // A GitHub source names a worker for Workers Builds, a workflow for GitHub Actions, a project
  // for Vercel.
  const kept: JsonObject = { ...source };
  if (next.pipeline !== "workers-builds") delete kept.worker;
  if (next.pipeline !== "github-actions") delete kept.workflow;
  if (next.pipeline !== "vercel") delete kept.project;
  return kept;
}

/** A delivery's pipeline or a runtime's platform chosen, its source and tool kept only where they fit. */
export function choosePlatform(
  draft: Draft,
  project: number,
  index: number,
  field: "pipeline" | "platform",
  value: string,
): Edit[] {
  const owner = projectsOf(draft)[project];
  const node = nodesOf(owner)[index];
  if (owner === undefined || node === undefined) return [];
  const base: Path = ["projects", project, "nodes", index];
  const next: JsonObject = { ...node, [field]: value };
  const edits: Edit[] = [set([...base, field], value)];
  let source = keptSource(node, next);
  // A new choice that can be read is read, unless something else already reads it.
  if (source === undefined && node.source === undefined) {
    const first = readersFor(next)[0];
    if (first === "github" || first === "cloudflare") source = { connector: first };
  }
  edits.push(set([...base, "source"], source));
  if (value !== "other" && node.tool !== undefined) edits.push(set([...base, "tool"], undefined));
  if (text(node.label) === "") {
    const label =
      field === "pipeline"
        ? "Deploy main"
        : repositoryName(text(owner.repository)) || text(owner.label) || "App";
    edits.push(set([...base, "label"], label));
  }
  return edits;
}

/** Who reads a node, changed: the source made for that reader, or taken out. */
export function chooseReader(
  draft: Draft,
  project: number,
  index: number,
  reader: Reader,
  reporter?: string,
): Edit[] {
  const base: Path = ["projects", project, "nodes", index, "source"];
  if (reader === "none") return [set(base, undefined)];
  if (reader === "report") {
    const fields: JsonObject = { connector: "report" };
    const id = reporter ?? text(objects(draft.reporters)[0]?.id);
    if (id !== "") fields.reporter = id;
    return [set(base, fields)];
  }
  return [set(base, { connector: reader })];
}
