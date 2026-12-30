/**
 * topology.yml checked as `infrared` checks it before a deploy: against the schema, then by the
 * compiler's own checks (unique IDs, edges between kinds that fit, references that exist). Each
 * issue in the builder's words, with the field it's about, the line it's on and the step that
 * fixes it. Runs in the browser with the validator generated at build time
 * (scripts/topology/browser-plugin.ts).
 */
import type { ErrorObject } from "ajv";
import { compileTopology, TopologyValidationError } from "../../../scripts/topology/compile.ts";
import { validateSchema } from "../../../scripts/topology/validate.ts";
import type { CompiledTopology } from "../../../src/shared/topology.ts";
import { lineOf, placeOf, type Parsed } from "./doc.ts";
import { getIn, isObject, objects, text, type Json, type JsonObject, type Path } from "./draft.ts";
import { problemWith, ruleFor, schemaPath } from "./rules.ts";

export type Step = "projects" | "map" | "heartbeats" | "settings" | "review";
export type Section =
  | "cloudflare"
  | "reporters"
  | "providers"
  | "statusPage"
  | "domains"
  | "privacy"
  | "alertEmail"
  | "safety";

/** What an issue belongs to: where the form shows it. */
export type Owner =
  | { kind: "file" }
  | { kind: "projects" }
  | { kind: "project"; project: number }
  | { kind: "node"; project: number; node: number }
  | { kind: "heartbeat"; heartbeat: number }
  | { kind: "settings"; section: Section };

export interface Issue {
  /** In the builder's words, for beside its field: "Write it as owner/name". */
  message: string;
  /** What it's about, by name: "Inkwell › Deploy main › Workflow file". */
  where: string;
  /** The field's place in the file, when it has one. */
  path: Path | null;
  line: number | null;
  owner: Owner;
  step: Step;
  /** Only that a value is missing: the form shows it once the field's been left or checked. */
  missing: boolean;
}

export interface Checked {
  issues: Issue[];
  /** The topology, compiled, when it has no issues. */
  compiled: CompiledTopology | null;
}

const SECTIONS: readonly Section[] = [
  "cloudflare",
  "reporters",
  "providers",
  "statusPage",
  "domains",
  "privacy",
  "alertEmail",
  "safety",
];

export function checkTopology(parsed: Parsed): Checked {
  if (parsed.error !== null) {
    return {
      compiled: null,
      issues: [
        {
          message: `It isn't valid YAML: ${parsed.error.message}.`,
          where: "topology.yml",
          path: null,
          line: parsed.error.line,
          owner: { kind: "file" },
          step: "review",
          missing: false,
        },
      ],
    };
  }
  const data = parsed.data ?? {};
  // The validator fills in defaults as it goes, so it gets a copy.
  const copy = structuredClone(data);
  if (!validateSchema(copy)) {
    const errors = validateSchema.errors ?? [];
    return {
      compiled: null,
      issues: dedupe(errors.flatMap((error) => fromSchema(parsed, data, error))),
    };
  }
  try {
    return { compiled: compileTopology(parsed.text), issues: [] };
  } catch (error) {
    if (!(error instanceof TopologyValidationError)) throw error;
    return {
      compiled: null,
      issues: dedupe(error.issues.map((issue) => fromSentence(parsed, data, issue))),
    };
  }
}

function dedupe(issues: Issue[]): Issue[] {
  const seen = new Set<string>();
  return issues.filter((issue) => {
    const key = `${JSON.stringify(issue.path)}|${issue.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function pointer(instancePath: string): Path {
  if (instancePath === "") return [];
  return instancePath
    .split("/")
    .slice(1)
    .map((part) => part.replaceAll("~1", "/").replaceAll("~0", "~"))
    .map((part) => (/^\d+$/.test(part) ? Number(part) : part));
}

function fromSchema(parsed: Parsed, data: JsonObject, error: ErrorObject): Issue[] {
  const at = pointer(error.instancePath);
  const params = error.params as Record<string, unknown>;
  let path: Path = at;
  let message: string;
  let missing = false;
  switch (error.keyword) {
    case "required": {
      const name = String(params.missingProperty);
      path = [...at, name];
      missing = true;
      if (at.length === 0 && name === "projects") message = "Add a project.";
      else message = `${ruleFor(schemaPath(path)).label} is needed.`;
      break;
    }
    case "additionalProperties": {
      const extra = String(params.additionalProperty);
      path = [...at, extra];
      message = `“${extra}” isn't a field here.`;
      break;
    }
    case "minItems":
      message =
        at.length === 1 && at[0] === "projects"
          ? "Add a project."
          : `Needs at least ${String(params.limit)}.`;
      break;
    case "maxItems":
      message = `At most ${String(params.limit)}.`;
      break;
    case "uniqueItems":
      message = "Lists something twice.";
      break;
    case "minLength":
      // An empty field is a missing one, said as a required field's is.
      if (getIn(data, at) === "") {
        message = `${ruleFor(schemaPath(at)).label} is needed.`;
        missing = true;
      } else {
        message = `At least ${String(params.limit)} characters.`;
      }
      break;
    case "const":
      message = `Can only be ${JSON.stringify(params.allowedValue)}.`;
      break;
    case "enum":
      message = `One of ${(params.allowedValues as unknown[]).map(String).join(", ")}.`;
      break;
    case "type":
      message = `Should be ${article(String(params.type))}.`;
      break;
    case "discriminator":
      message =
        params.error === "mapping"
          ? `${ruleFor(schemaPath([...at, String(params.tag)])).label} isn't a valid choice.`
          : `${ruleFor(schemaPath([...at, String(params.tag)])).label} is needed.`;
      path = [...at, String(params.tag)];
      break;
    case "false schema": {
      // A field another choice uses, such as an extension ID on an npm listing.
      const name = at[at.length - 1];
      message = `“${String(name)}” isn't a field here.`;
      break;
    }
    case "oneOf":
    case "if":
    case "anyOf":
      // A summary of the errors beneath it, which are reported themselves.
      return [];
    default: {
      const place = placeOf(at, data);
      const value = getIn(data, at);
      message =
        (place.field === null
          ? null
          : problemWith(value, place.field.schema, ruleFor(schemaPath(at)))) ??
        capital(error.message ?? "isn't valid");
    }
  }
  return [issue(parsed, data, path, message, missing)];
}

function article(type: string): string {
  const words: Record<string, string> = {
    string: "text",
    integer: "a whole number",
    number: "a number",
    boolean: "true or false",
    array: "a list",
    object: "a map of fields",
  };
  return words[type] ?? type;
}

function capital(words: string): string {
  return words.charAt(0).toUpperCase() + words.slice(1) + (words.endsWith(".") ? "" : ".");
}

function issue(
  parsed: Parsed,
  data: JsonObject,
  path: Path,
  message: string,
  missing = false,
): Issue {
  const owner = ownerOf(data, path);
  return {
    message,
    where: whereOf(data, path),
    path,
    line: lineOf(parsed, path),
    owner,
    step: stepOf(owner, path),
    missing,
  };
}

/** The node an endpoint's monitor shows on, for an issue about the monitor. */
function endpointOf(data: JsonObject, monitor: number): Owner | null {
  const id = text(objects(data.monitors)[monitor]?.id);
  let found: Owner | null = null;
  objects(data.projects).forEach((project, p) => {
    objects(project.nodes).forEach((node, n) => {
      if (found === null && node.kind === "endpoint" && text(node.monitor) === id && id !== "")
        found = { kind: "node", project: p, node: n };
    });
  });
  return found;
}

function nodeById(data: JsonObject, id: string): Owner | null {
  let found: Owner | null = null;
  objects(data.projects).forEach((project, p) => {
    objects(project.nodes).forEach((node, n) => {
      if (found === null && text(node.id) === id) found = { kind: "node", project: p, node: n };
    });
  });
  return found;
}

export function ownerOf(data: JsonObject, path: Path): Owner {
  const [top, index, child, childIndex] = path;
  if (top === "projects") {
    if (typeof index !== "number") return { kind: "projects" };
    if (child === "nodes" && typeof childIndex === "number")
      return { kind: "node", project: index, node: childIndex };
    if (child === "edges" && typeof childIndex === "number") {
      const edge = objects(objects(data.projects)[index]?.edges)[childIndex];
      return nodeById(data, text(edge?.from)) ?? { kind: "project", project: index };
    }
    return { kind: "project", project: index };
  }
  if (top === "monitors" && typeof index === "number") {
    return endpointOf(data, index) ?? { kind: "file" };
  }
  if (top === "monitors") return { kind: "file" };
  if (top === "heartbeats" && typeof index === "number")
    return { kind: "heartbeat", heartbeat: index };
  if (typeof top === "string" && (SECTIONS as readonly string[]).includes(top))
    return { kind: "settings", section: top as Section };
  if (top === "heartbeats") return { kind: "heartbeat", heartbeat: 0 };
  return { kind: "file" };
}

function stepOf(owner: Owner, path: Path): Step {
  switch (owner.kind) {
    case "projects":
    case "project":
      return "projects";
    case "node":
      return "map";
    case "heartbeat":
      return "heartbeats";
    case "settings":
      return "settings";
    case "file":
      return path.length === 0 ? "projects" : "review";
  }
}

/** A path by name: "Inkwell › Deploy main › Workflow file" rather than /projects/0/nodes/1/... */
export function whereOf(data: JsonObject, path: Path): string {
  const names: string[] = [];
  path.forEach((part, at) => {
    if (typeof part === "number") {
      const item = getIn(data, path.slice(0, at + 1));
      const name = isObject(item)
        ? text(item.label) || text(item.name) || text(item.id) || text(item.from)
        : "";
      names.push(name || `${singular(String(path[at - 1] ?? ""))} ${String(part + 1)}`);
      return;
    }
    if (typeof path[at + 1] === "number") return;
    // Projects and monitors are named by their item; their list's name adds nothing.
    names.push(ruleFor(schemaPath(path.slice(0, at + 1))).label);
  });
  return names.length === 0 ? "topology.yml" : names.join(" › ");
}

function singular(list: string): string {
  const words: Record<string, string> = {
    projects: "Project",
    nodes: "Node",
    edges: "Connection",
    monitors: "Monitor",
    heartbeats: "Heartbeat",
    reporters: "Reporter",
    domains: "Domain",
    profiles: "Profile",
    schedules: "Schedule",
  };
  return words[list] ?? list;
}

/**
 * One of the compiler's own sentences, such as `Node "build" reads Workers Builds; name its
 * worker`, against what it names: the last quoted ID it can find, nodes before monitors.
 */
/** A monitor's address problem, from the compiler, in the builder's words. */
const URL_WORDS: readonly [RegExp, (match: RegExpExecArray) => string][] = [
  [/is not a valid URL/, () => "Not an address."],
  [/must use HTTPS/, () => "Use an https:// address."],
  [/must not contain credentials/, () => "Leave out the name and password."],
  [/must not contain a query string/, () => "Leave out the query string, from ? on."],
  [/must not contain a fragment/, () => "Leave out the #fragment."],
  [/must be written in normalised form \("(.+)"\)/, (match) => `Write it as ${match[1] ?? ""}.`],
];

/**
 * Compiler sentences that are about one field a form shows, as that field's issue. Missing values
 * among them wait, as any missing value does, until the field's been left or its step checked.
 */
const FIELD_SENTENCES: readonly [RegExp, readonly string[], string, boolean][] = [
  [
    /^Node "[^"]+" reads Workers Builds; name its worker$/,
    ["source", "worker"],
    "Worker's name is needed.",
    true,
  ],
  [
    /^Node "[^"]+" reads GitHub Actions; name its workflow file$/,
    ["source", "workflow"],
    "Workflow file is needed.",
    true,
  ],
  [
    /^Node "[^"]+" has (?:pipeline|platform) other; name it with tool$/,
    ["tool", "name"],
    "Tool name is needed.",
    true,
  ],
];

function fromSentence(parsed: Parsed, data: JsonObject, sentence: string): Issue {
  if (sentence.startsWith("Runtimes name Cloudflare Workers;")) {
    return issue(
      parsed,
      data,
      ["cloudflare", "accountId"],
      "Account ID is needed: infrared reads your Workers with it.",
      true,
    );
  }
  const zone = /^(statusPage|alertEmail) timeZone "[^"]*" isn't a known IANA time zone$/.exec(
    sentence,
  )?.[1];
  if (zone !== undefined) {
    return issue(parsed, data, [zone, "timeZone"], "Not a time zone. Pick one from the list.");
  }
  const id = /^Node "([^"]+)"/.exec(sentence)?.[1];
  for (const [pattern, field, words, missing] of FIELD_SENTENCES) {
    if (id === undefined || !pattern.test(sentence)) continue;
    for (const [p, project] of objects(data.projects).entries())
      for (const [n, node] of objects(project.nodes).entries())
        if (text(node.id) === id)
          return issue(parsed, data, ["projects", p, "nodes", n, ...field], words, missing);
  }
  const address = /^Monitor "([^"]+)" URL (.*)$/.exec(sentence);
  if (address !== null) {
    const m = objects(data.monitors).findIndex((one) => text(one.id) === address[1]);
    for (const [pattern, words] of URL_WORDS) {
      const match = pattern.exec(address[2] ?? "");
      // Normalised form is the form's to fix when the field is left: it isn't flagged while typing.
      if (match !== null && m !== -1)
        return issue(
          parsed,
          data,
          ["monitors", m, "url"],
          words(match),
          pattern.source.includes("normalised"),
        );
    }
  }
  const quoted = [...sentence.matchAll(/"([^"]+)"/g)].map((match) => match[1] ?? "");
  const edge = /^Edge (\S+) -> (\S+)/.exec(sentence);
  const ids = edge === null ? quoted : [edge[1] ?? "", ...quoted];
  const find = (): Path | null => {
    const lead = sentence.split(" ")[0] ?? "";
    const projects = objects(data.projects);
    const lookups: Record<string, (id: string) => Path | null> = {
      node: (id) => {
        for (const [p, project] of projects.entries())
          for (const [n, node] of objects(project.nodes).entries())
            if (text(node.id) === id) return ["projects", p, "nodes", n];
        return null;
      },
      monitor: (id) => {
        const m = objects(data.monitors).findIndex((one) => text(one.id) === id);
        return m === -1 ? null : ["monitors", m];
      },
      heartbeat: (id) => {
        const h = objects(data.heartbeats).findIndex((one) => text(one.id) === id);
        return h === -1 ? null : ["heartbeats", h];
      },
      project: (id) => {
        const p = projects.findIndex((one) => text(one.id) === id);
        return p === -1 ? null : ["projects", p];
      },
      domain: (id) => {
        const d = objects(data.domains).findIndex((one) => text(one.name) === id);
        return d === -1 ? null : ["domains", d];
      },
      reporter: (id) => {
        const r = objects(data.reporters).findIndex((one) => text(one.id) === id);
        return r === -1 ? null : ["reporters", r];
      },
      provider: (id) =>
        isObject(data.providers) && id in data.providers ? ["providers", id] : null,
    };
    const order: Record<string, string[]> = {
      Heartbeat: ["heartbeat"],
      Monitor: ["monitor"],
      Monitors: ["monitor"],
      Domain: ["domain"],
      Reporter: ["reporter"],
      Provider: ["provider"],
      Providers: ["provider"],
      Project: ["project"],
      Duplicate: sentence.includes("project ID")
        ? ["project"]
        : sentence.includes("monitor ID")
          ? ["monitor"]
          : ["node"],
    };
    const kinds = order[lead] ?? ["node", "monitor", "heartbeat", "project"];
    for (const kind of kinds) {
      for (const id of [...ids].reverse()) {
        const found = lookups[kind]?.(id);
        if (found !== null && found !== undefined) return found;
      }
    }
    if (sentence.includes("cloudflare.accountId")) return ["cloudflare", "accountId"];
    if (sentence.includes("statusPage")) return ["statusPage"];
    return null;
  };
  return issue(parsed, data, find() ?? [], readable(data, sentence));
}

/** A compiler sentence with each node's ID replaced by its name on the map. */
function readable(data: JsonObject, sentence: string): string {
  const labels = new Map<string, string>();
  for (const project of objects(data.projects))
    for (const node of objects(project.nodes))
      if (text(node.label) !== "") labels.set(text(node.id), text(node.label));
  const words = sentence
    .replace(/^Node "([^"]+)"/, (_, id: string) => `“${labels.get(id) ?? id}”`)
    .replace(
      /^Edge (\S+) -> (\S+) in project "[^"]+"/,
      (_, from: string, to: string) =>
        `The connection from “${labels.get(from) ?? from}” to “${labels.get(to) ?? to}”`,
    );
  return capital(words);
}

/** The issues about one thing, such as a node, for its panel and its place on the map. */
export function issuesFor(issues: readonly Issue[], owner: Owner): Issue[] {
  return issues.filter((one) => JSON.stringify(one.owner) === JSON.stringify(owner));
}

/** The issue about one field, matched by its path. */
export function issueAt(issues: readonly Issue[], path: Path): Issue | undefined {
  const key = JSON.stringify(path);
  return issues.find((one) => JSON.stringify(one.path) === key);
}

export type { Json };
