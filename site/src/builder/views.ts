/**
 * The draft as the dashboard's map draws it, before infrared has checked or read anything: every
 * node as declared, whether or not the file is valid yet, so a node shows as soon as it's added.
 * Each piece gets a line saying what the file sets up for it ("Read by GitHub App") or what it
 * still needs, in place of the state the dashboard reads (src/worker/api/topology.ts).
 */
import type {
  AttachedItemView,
  TopologyNodeView,
  TopologyProjectView,
} from "../../../src/shared/api.ts";
import {
  TOOL_MARKS,
  type DeliveryPipeline,
  type NodeTool,
  type Relationship,
  type RuntimePlatform,
  type ToolMark,
} from "../../../src/shared/topology.ts";
import type { DraftLine } from "../../../src/web/topology/map-link.tsx";
import { isObject, objects, text, type JsonObject } from "./draft.ts";
import { issuesFor, type Issue } from "./issues.ts";

export const PIPELINES: readonly DeliveryPipeline[] = [
  "workers-builds",
  "github-actions",
  "vercel",
  "netlify",
  "dataform",
  "other",
];
export const PLATFORMS: readonly RuntimePlatform[] = [
  "cloudflare-workers",
  "vercel",
  "netlify",
  "google-cloud-run",
  "bigquery",
  "other",
];
const RELATIONSHIPS: readonly Relationship[] = [
  "deploys-through",
  "deploys",
  "serves",
  "proxies-to",
  "publishes",
  "writes-to",
];

/** A node's place in the draft. */
export interface NodeRef {
  project: number;
  node: number;
}

export interface MapModel {
  projects: TopologyProjectView[];
  /** Each node's map ID (`n` project `-` node) to its place in the draft. */
  nodes: Map<string, NodeRef>;
  /** Each heartbeat's map ID to its index in the draft. */
  heartbeats: Map<string, number>;
  /** The line for each node, by map ID, and for each project, by `project:` and its map ID. */
  lines: Map<string, DraftLine>;
}

export const nodeKey = (ref: NodeRef) => `n${String(ref.project)}-${String(ref.node)}`;
export const projectKey = (project: number) => `p${String(project)}`;
export const heartbeatKey = (heartbeat: number) => `h${String(heartbeat)}`;

function toolOf(node: JsonObject, fallback: string | null): NodeTool | null {
  const tool = isObject(node.tool) ? node.tool : null;
  if (tool !== null) {
    const mark = (TOOL_MARKS as readonly string[]).includes(text(tool.mark))
      ? (text(tool.mark) as ToolMark)
      : "server";
    return { name: text(tool.name) || "Unnamed tool", mark };
  }
  return fallback === null ? null : { name: fallback, mark: "server" };
}

const ready = (words: string): DraftLine => ({ text: words, tone: "operational", state: "ready" });
const todo = (words: string): DraftLine => ({ text: words, tone: "attention", state: "todo" });
const shown = (words: string): DraftLine => ({ text: words, tone: "none", state: "shown" });

function reporterName(data: JsonObject, id: string): string {
  return text(objects(data.reporters).find((one) => text(one.id) === id)?.label) || id;
}

/** What the file sets up for a node, or the first thing it still needs. */
function lineFor(data: JsonObject, project: JsonObject, node: JsonObject): DraftLine {
  const source = isObject(node.source) ? node.source : null;
  const connector = text(source?.connector);
  if (connector === "report") {
    const reporter = text(source?.reporter);
    return reporter === ""
      ? todo("Needs its reporter")
      : ready(`Reported by ${reporterName(data, reporter)}`);
  }
  switch (node.kind) {
    case "repository":
      if (text(project.repository) === "") return todo("Needs its repository");
      return connector === "github" ? ready("CI read by GitHub App") : shown("Shown on the map");
    case "delivery": {
      const pipeline = text(node.pipeline);
      if (pipeline === "") return todo("Choose how it deploys");
      if (pipeline === "other" && !isObject(node.tool)) return todo("Name the tool");
      if (connector !== "github") return shown("Shown on the map");
      if (pipeline === "workers-builds")
        return text(source?.worker) === ""
          ? todo("Needs its Worker's name")
          : ready("Read by GitHub App");
      if (pipeline === "github-actions")
        return text(source?.workflow) === ""
          ? todo("Needs its workflow file")
          : ready("Read by GitHub App");
      return ready("Read by GitHub App");
    }
    case "runtime": {
      const platform = text(node.platform);
      if (platform === "") return todo("Choose where it runs");
      if (platform === "other" && !isObject(node.tool)) return todo("Name the tool");
      if (connector !== "cloudflare") return shown("Shown on the map");
      if (text(source?.worker) === "") return todo("Needs its Worker's name");
      const account = isObject(data.cloudflare) ? text(data.cloudflare.accountId) : "";
      return account === ""
        ? todo("Needs your Cloudflare account")
        : ready("Version from Cloudflare");
    }
    case "endpoint": {
      const id = text(node.monitor);
      if (id === "") return shown("Not monitored");
      const monitor = objects(data.monitors).find((one) => text(one.id) === id);
      if (monitor === undefined) return todo("Its monitor is missing");
      if (text(monitor.url) === "") return todo("Needs its address");
      return monitor.enabled === false ? shown("Paused") : ready("Checked every minute");
    }
    case "listing":
      if (node.marketplace === "npm") {
        return text(node.package) === ""
          ? todo("Needs its package name")
          : ready("Version read from npm");
      }
      return text(node.extension) === ""
        ? todo("Needs its extension ID")
        : ready("Version read from the marketplace");
    default:
      return todo("Choose its kind");
  }
}

/**
 * A heartbeat's schedule as the dashboard's map shows it (src/worker/api/heartbeats.ts): its cron
 * as written, or its interval in the largest whole unit ("Every 2 h").
 */
function heartbeatSchedule(heartbeat: JsonObject): string {
  const cron = text(heartbeat.cron);
  if (cron !== "") return cron;
  const every = /^(\d+)([mhd])$/.exec(text(heartbeat.every));
  if (every === null) return "No schedule yet";
  const minutes = Number(every[1]) * ({ m: 1, h: 60, d: 1_440 }[every[2] ?? "m"] ?? 1);
  const amount =
    minutes % 1_440 === 0
      ? `${String(minutes / 1_440)} d`
      : minutes % 60 === 0
        ? `${String(minutes / 60)} h`
        : `${String(minutes)} min`;
  return `Every ${amount}`;
}

export function mapModel(data: JsonObject, issues: readonly Issue[]): MapModel {
  const nodes = new Map<string, NodeRef>();
  const heartbeats = new Map<string, number>();
  const lines = new Map<string, DraftLine>();
  const projects = objects(data.projects).map((project, p): TopologyProjectView => {
    const ids = new Map<string, string>();
    const declared = objects(project.nodes);
    declared.forEach((node, n) => {
      const id = text(node.id);
      if (id !== "" && !ids.has(id)) ids.set(id, nodeKey({ project: p, node: n }));
    });
    const views = declared.flatMap((node, n): TopologyNodeView[] => {
      const key = nodeKey({ project: p, node: n });
      nodes.set(key, { project: p, node: n });
      const own = issuesFor(issues, { kind: "node", project: p, node: n });
      let line = lineFor(data, project, node);
      if (line.state !== "todo" && own.length > 0)
        line = todo(own.length === 1 ? "1 issue to fix" : `${String(own.length)} issues to fix`);
      lines.set(key, line);
      const base = {
        id: key,
        label: text(node.label) || "Unnamed",
        state: null,
        checks: null,
        providerStatus: [],
        delivery: null,
        attached: [] as AttachedItemView[],
      };
      const infra = { providers: [], reportedBy: null };
      const source = isObject(node.source) ? node.source : null;
      switch (node.kind) {
        case "repository":
          return [
            {
              ...base,
              ...infra,
              kind: "repository",
              tool: toolOf(node, null),
              source:
                text(source?.connector) === "github"
                  ? {
                      connector: "github",
                      repository: text(project.repository),
                      worker: null,
                      workflow: null,
                      project: null,
                      checks: [],
                      ignore: [],
                      rebuilds: false,
                    }
                  : null,
            },
          ];
        case "delivery": {
          const pipeline = (PIPELINES as readonly string[]).includes(text(node.pipeline))
            ? (text(node.pipeline) as DeliveryPipeline)
            : "other";
          const attached = objects(node.schedules).map((schedule, s): AttachedItemView => ({
            kind: "schedule",
            id: `${key}-s${String(s)}`,
            name: text(schedule.name) || "Schedule",
            cron: text(schedule.cron) || "* * * * *",
            timezone: text(schedule.timezone) || null,
          }));
          return [
            {
              ...base,
              ...infra,
              attached,
              kind: "delivery",
              pipeline,
              tool: toolOf(node, text(node.pipeline) === "" ? "Not chosen yet" : null),
              source: null,
              schedules: [],
            },
          ];
        }
        case "runtime": {
          const platform = (PLATFORMS as readonly string[]).includes(text(node.platform))
            ? (text(node.platform) as RuntimePlatform)
            : "other";
          return [
            {
              ...base,
              ...infra,
              kind: "runtime",
              platform,
              tool: toolOf(node, text(node.platform) === "" ? "Not chosen yet" : null),
              source: null,
            },
          ];
        }
        case "endpoint": {
          const monitor = text(node.monitor);
          return [{ ...base, kind: "endpoint", ...(monitor === "" ? {} : { monitor }) }];
        }
        case "listing":
          return [
            node.marketplace === "npm"
              ? { ...base, kind: "listing", marketplace: "npm", package: text(node.package) }
              : {
                  ...base,
                  kind: "listing",
                  marketplace: node.marketplace === "open-vsx" ? "open-vsx" : "vscode-marketplace",
                  extension: text(node.extension),
                },
          ];
        default:
          return [];
      }
    });
    const byId = new Map(views.map((view) => [view.id, view]));
    objects(data.heartbeats).forEach((heartbeat, h) => {
      if (text(heartbeat.project) !== text(project.id)) return;
      const on = byId.get(ids.get(text(heartbeat.on)) ?? "");
      if (on === undefined) return;
      const key = heartbeatKey(h);
      heartbeats.set(key, h);
      on.attached.push({
        kind: "heartbeat",
        id: key,
        schedule: heartbeatSchedule(heartbeat),
        heartbeat: {
          id: key,
          label: text(heartbeat.label) || "Unnamed heartbeat",
          state: "waiting",
          due: null,
          at: null,
          durationMs: null,
        },
      });
    });
    const edges = objects(project.edges).flatMap((edge) => {
      const from = ids.get(text(edge.from));
      const to = ids.get(text(edge.to));
      if (from === undefined || to === undefined || from === to) return [];
      const relationship = (RELATIONSHIPS as readonly string[]).includes(text(edge.relationship))
        ? (text(edge.relationship) as Relationship)
        : "deploys";
      return [{ from, to, relationship }];
    });
    const unfinished =
      views.filter((view) => lines.get(view.id)?.state === "todo").length +
      (issuesFor(issues, { kind: "project", project: p }).length > 0 ? 1 : 0);
    lines.set(
      `project:${projectKey(p)}`,
      unfinished === 0 ? ready("Ready") : todo(`${String(unfinished)} to finish`),
    );
    return {
      id: projectKey(p),
      label: text(project.label) || "Unnamed project",
      repository: text(project.repository),
      // Icons are files in the install's icons folder, which the builder doesn't have.
      icon: null,
      runtimeState: "unknown",
      nodes: views,
      edges,
      latestChange: null,
      items: [],
    };
  });
  return { projects, nodes, heartbeats, lines };
}
