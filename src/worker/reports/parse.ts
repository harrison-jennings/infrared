import type { RunKind, RunState } from "../../shared/records";

/*
 * What a signed report may say: a run of CI, a build, a deploy, a check or scheduled work on a
 * repository or delivery node, a version a runtime now serves, or a heartbeat's run. These are the record model's own
 * fields and nothing else. Anything malformed or unknown is refused with a fixed code, never with
 * the body echoed back. Free text is kept as written and length-capped, as connectors keep it.
 */

export interface ReportedRun {
  type: "run";
  /** The reporter's own ID for the run. The same ID and state again is a duplicate. */
  id: string;
  node: string;
  kind: RunKind;
  name: string;
  number: number | null;
  state: RunState;
  branch: string | null;
  startedAt: string | null;
  endedAt: string | null;
  sha: string | null;
  url: string | null;
  errors: string[];
  version: string | null;
}

export interface ReportedVersion {
  type: "version";
  /** The reporter's own ID for the deploy that made it live. */
  id: string;
  node: string;
  version: string;
  sha: string | null;
  /** When it went live; the report's own time when it doesn't say. */
  deployedAt: string | null;
}

/** A heartbeat's run starting, passing or failing. */
export type HeartbeatState = "started" | "passed" | "failed";

export interface ReportedHeartbeat {
  type: "heartbeat";
  /** The reporter's own ID for the run, the same when it starts and when it ends. */
  id: string;
  heartbeat: string;
  state: HeartbeatState;
  /** Up to three lines saying why it failed. */
  errors: string[];
}

export type Report = ReportedRun | ReportedVersion | ReportedHeartbeat;

/** Why a body was refused, as the 400 response names it. */
export type ReportProblem =
  "not_json" | "unknown_type" | "unknown_field" | "missing_field" | "invalid_field";

const RUN_KINDS: readonly RunKind[] = ["ci", "build", "deploy", "check", "scheduled"];
const RUN_STATES: readonly RunState[] = [
  "queued",
  "running",
  "passed",
  "failed",
  "cancelled",
  "skipped",
];

const RUN_FIELDS = new Set([
  "type",
  "id",
  "node",
  "kind",
  "name",
  "number",
  "state",
  "branch",
  "startedAt",
  "endedAt",
  "commit",
  "url",
  "errors",
  "version",
]);
const VERSION_FIELDS = new Set(["type", "id", "node", "version", "commit", "deployedAt"]);
const HEARTBEAT_FIELDS = new Set(["type", "id", "heartbeat", "state", "errors"]);
const HEARTBEAT_STATES: readonly HeartbeatState[] = ["started", "passed", "failed"];

const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const NODE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SHA = /^[0-9a-f]{7,40}$/i;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;

export const MAX_NAME = 200;
export const MAX_BRANCH = 255;
export const MAX_VERSION = 128;
export const MAX_URL = 2048;
export const MAX_ERROR = 300;
export const MAX_ERRORS = 3;

class Refused extends Error {
  readonly problem: ReportProblem;
  constructor(problem: ReportProblem) {
    super(problem);
    this.problem = problem;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The first line of a string, trimmed and cut to `max` characters; null when that leaves nothing. */
function line(value: unknown, max: number): string | null {
  if (typeof value !== "string") throw new Refused("invalid_field");
  const first = (value.split(/\r?\n/, 1)[0] ?? "").trim();
  return first === "" ? null : first.slice(0, max);
}

function required(body: Record<string, unknown>, field: string): unknown {
  const value = body[field];
  if (value === undefined || value === null) throw new Refused("missing_field");
  return value;
}

function optional(body: Record<string, unknown>, field: string): unknown {
  const value = body[field];
  return value === null ? undefined : value;
}

function matching(value: unknown, pattern: RegExp): string {
  if (typeof value !== "string" || !pattern.test(value)) throw new Refused("invalid_field");
  return value;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    throw new Refused("invalid_field");
  }
  return value as T;
}

/** A time as an ISO 8601 string with a zone, normalised to UTC. */
function time(value: unknown): string | null {
  if (value === undefined) return null;
  const text = matching(value, ISO_TIME);
  const at = Date.parse(text);
  if (Number.isNaN(at)) throw new Refused("invalid_field");
  return new Date(at).toISOString();
}

function sha(value: unknown): string | null {
  return value === undefined ? null : matching(value, SHA).toLowerCase();
}

/** An https link, as written. */
function link(value: unknown): string | null {
  if (value === undefined) return null;
  if (typeof value !== "string" || value.length > MAX_URL) throw new Refused("invalid_field");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Refused("invalid_field");
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "") {
    throw new Refused("invalid_field");
  }
  return url.href;
}

function errors(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_ERRORS) throw new Refused("invalid_field");
  return value.flatMap((entry) => {
    const text = line(entry, MAX_ERROR);
    return text === null ? [] : [text];
  });
}

function parseRun(body: Record<string, unknown>): ReportedRun {
  for (const field of Object.keys(body)) {
    if (!RUN_FIELDS.has(field)) throw new Refused("unknown_field");
  }
  const number = optional(body, "number");
  if (number !== undefined && (!Number.isSafeInteger(number) || (number as number) < 0)) {
    throw new Refused("invalid_field");
  }
  const branch = optional(body, "branch");
  const version = optional(body, "version");
  const name = line(required(body, "name"), MAX_NAME);
  if (name === null) throw new Refused("missing_field");
  return {
    type: "run",
    id: matching(required(body, "id"), ID),
    node: matching(required(body, "node"), NODE_ID),
    kind: oneOf(required(body, "kind"), RUN_KINDS),
    name,
    number: number === undefined ? null : (number as number),
    state: oneOf(required(body, "state"), RUN_STATES),
    branch: branch === undefined ? null : line(branch, MAX_BRANCH),
    startedAt: time(optional(body, "startedAt")),
    endedAt: time(optional(body, "endedAt")),
    sha: sha(optional(body, "commit")),
    url: link(optional(body, "url")),
    errors: errors(optional(body, "errors")),
    version: version === undefined ? null : line(version, MAX_VERSION),
  };
}

function parseVersion(body: Record<string, unknown>): ReportedVersion {
  for (const field of Object.keys(body)) {
    if (!VERSION_FIELDS.has(field)) throw new Refused("unknown_field");
  }
  const version = line(required(body, "version"), MAX_VERSION);
  if (version === null) throw new Refused("missing_field");
  return {
    type: "version",
    id: matching(required(body, "id"), ID),
    node: matching(required(body, "node"), NODE_ID),
    version,
    sha: sha(optional(body, "commit")),
    deployedAt: time(optional(body, "deployedAt")),
  };
}

function parseHeartbeat(body: Record<string, unknown>): ReportedHeartbeat {
  for (const field of Object.keys(body)) {
    if (!HEARTBEAT_FIELDS.has(field)) throw new Refused("unknown_field");
  }
  return {
    type: "heartbeat",
    id: matching(required(body, "id"), ID),
    heartbeat: matching(required(body, "heartbeat"), NODE_ID),
    state: oneOf(required(body, "state"), HEARTBEAT_STATES),
    errors: errors(optional(body, "errors")),
  };
}

/** The report a body holds, or why it's refused. Never throws. */
export function parseReport(body: string): { report: Report } | { problem: ReportProblem } {
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    return { problem: "not_json" };
  }
  if (!isRecord(data)) return { problem: "not_json" };
  try {
    if (data.type === "run") return { report: parseRun(data) };
    if (data.type === "version") return { report: parseVersion(data) };
    if (data.type === "heartbeat") return { report: parseHeartbeat(data) };
    return { problem: "unknown_type" };
  } catch (error) {
    if (error instanceof Refused) return { problem: error.problem };
    throw error;
  }
}
