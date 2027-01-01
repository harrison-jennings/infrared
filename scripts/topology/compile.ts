import type { ErrorObject, ValidateFunction } from "ajv";
import { parseDocument } from "yaml";
import {
  ABSOLUTE_MAX_ENABLED_MONITORS,
  CONCURRENT_CONNECTIONS,
  MAX_CHECK_TIMEOUT_SECONDS,
  SAFEGUARDS,
} from "../../src/shared/budget.ts";
import { cronGaps, parseCron } from "../../src/shared/cron.ts";
import { DRILL_ID } from "../../src/shared/drill.ts";
import { hostsOnDomain, onDomain } from "../../src/shared/domains.ts";
import { durationMinutes, HEARTBEAT_LIMITS } from "../../src/shared/heartbeats.ts";
import {
  BUILT_IN_PROVIDER_IDS,
  BUILT_IN_PROVIDERS,
  builtInProvider,
  DECLARED_PROVIDER_MAX_BYTES,
  DEFAULT_PROVIDER_MAPPINGS,
  INFRARED_DEPENDENCIES,
  isBuiltInProvider,
  MAX_DECLARED_PROVIDERS,
  PROVIDERS_WITH_LOCATIONS,
  type ProviderId,
  type ProviderInfo,
  type ProviderMapping,
} from "../../src/shared/providers.ts";
import type {
  Assertion,
  CompiledTopology,
  CloudflareSource,
  Domain,
  GitHubSource,
  ExactAssertion,
  Heartbeat,
  Monitor,
  NodeKind,
  Project,
  PublicListing,
  Relationship,
  Reporter,
  StatusAssertion,
  StatusPageSettings,
  ToolMark,
  TopologyNode,
} from "../../src/shared/topology.ts";
import { listedName, PIPELINE_NAMES } from "../../src/shared/topology.ts";
import { sha256Hex } from "./hash.ts";
import { validateSchema as validator } from "./validate.ts";

export interface CompileOptions {
  /** Permit plain HTTP for localhost monitor URLs. For local development and failure drills only. */
  allowHttpLocalhost?: boolean;
  /**
   * Reads a site icon from public/icons by file name, returning null if it doesn't exist. When
   * given, every icon must exist and SVG icons are checked for active content.
   */
  readIcon?: (fileName: string) => Buffer | null;
  /** Receives each warning: something that builds, but that the topology should change. */
  warn?: (message: string) => void;
}

/** Icons are small; anything bigger is probably the wrong file. */
export const MAX_ICON_BYTES = 32 * 1024;

export class TopologyValidationError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(`Topology is invalid:\n${issues.map((issue) => `  - ${issue}`).join("\n")}`);
    this.name = "TopologyValidationError";
    this.issues = issues;
  }
}

/** An HTML assertion as written in the YAML, before `equals`/`endsWith` is normalised. */
interface SourceHtmlAssertion {
  type: "html";
  selector: string;
  attribute?: string;
  equals?: string;
  endsWith?: string;
  maxBytes: number;
}

type SourceAssertion = StatusAssertion | SourceHtmlAssertion | ExactAssertion;

type SourceMonitor = Omit<Monitor, "assertion" | "public"> & {
  assertion: SourceAssertion;
  public?: { name: string; group?: string; link?: string };
};

type SourceStatusPage = Omit<StatusPageSettings, "link" | "icon"> & {
  link?: string;
  icon?: string;
};

type SourceMapping = Omit<ProviderMapping, "regions"> & { regions?: string[] };

/** A node's `source` as written: the repository comes from its project. */
interface SourceGitHub {
  connector: "github";
  worker?: string;
  workflow?: string;
  project?: string;
  checks?: string[];
  ignore?: string[];
  rebuilds?: boolean;
}

/** A node written by a reporter's signed reports rather than read by a connector. */
interface SourceReport {
  connector: "report";
  reporter: string;
}

/** The tool a node is on, as written: the plain `server` mark when none is given. */
interface SourceTool {
  name: string;
  mark?: ToolMark;
}

/** A reporter as written: the default daily cap when none is given. */
interface SourceReporter {
  id: string;
  label: string;
  dailyCap?: number;
}

/** A heartbeat as written: a cron or an `every`, with durations such as `15m`. */
interface SourceHeartbeat {
  id: string;
  label: string;
  project: string;
  on: string;
  reporter: string;
  cron?: string;
  timezone?: string;
  every?: string;
  grace?: string;
  incidentPolicy: Heartbeat["incidentPolicy"];
}

/** A declared schedule as written: UTC when no time zone is given. */
interface SourceSchedule {
  name: string;
  cron: string;
  timezone?: string;
}

/**
 * A node as written: repository, delivery and runtime nodes may list their own providers, and
 * repository and delivery nodes may name a source; a delivery may declare schedules.
 */
type SourceNode = TopologyNode extends infer N
  ? N extends { providers: ProviderMapping[] }
    ? Omit<N, "providers" | "source" | "schedules" | "reportedBy" | "tool"> & {
        providers?: SourceMapping[];
        tool?: SourceTool;
      } & (N extends { kind: "runtime" }
          ? { source?: CloudflareSource | SourceReport }
          : N extends { kind: "delivery" }
            ? { source?: SourceGitHub | SourceReport; schedules?: SourceSchedule[] }
            : N extends { source: unknown }
              ? { source?: SourceGitHub | SourceReport }
              : unknown)
    : N
  : never;

/** A provider a topology declares by its Statuspage address. */
interface SourceStatusPageProvider {
  name: string;
  statuspage: string;
  groups?: string[];
}

/** `providers` as written: Cloudflare's and Vercel's settings, and any declared providers by ID. */
type SourceProviders = {
  cloudflare?: { locations?: string[] };
  vercel?: { locations?: string[] };
} & Record<string, SourceStatusPageProvider | { locations?: string[] } | undefined>;

/** The source shape once the schema has validated it and applied defaults. */
interface SourceTopology {
  version: 1;
  safety?: { maxEnabledMonitors?: number; dailyAlertEmailCap?: number };
  alertEmail?: { timeZone: string };
  statusPage?: SourceStatusPage;
  providers?: SourceProviders;
  cloudflare?: { workersDev?: string; accountId?: string };
  reporters?: SourceReporter[];
  privacy: "full" | "minimal";
  projects: SourceProject[];
  monitors: SourceMonitor[];
  heartbeats?: SourceHeartbeat[];
  domains?: SourceDomain[];
}

interface SourceDomain {
  name: string;
  renews?: string;
}

type SourceProject = Omit<Project, "icon" | "nodes"> & { icon?: string; nodes: SourceNode[] };

const validateSchema = validator as ValidateFunction<SourceTopology>;

/** The node kinds each relationship may connect: any of `from`, to `to`. */
const RELATIONSHIP_KINDS: Record<Relationship, { from: readonly NodeKind[]; to: NodeKind }> = {
  "deploys-through": { from: ["repository"], to: "delivery" },
  deploys: { from: ["delivery"], to: "runtime" },
  serves: { from: ["runtime"], to: "endpoint" },
  "proxies-to": { from: ["runtime"], to: "runtime" },
  publishes: { from: ["delivery"], to: "listing" },
  // A delivery that writes data, such as Dataform, or a runtime writing to its database.
  "writes-to": { from: ["delivery", "runtime"], to: "runtime" },
};

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Patterns for credentials that must never appear in the topology. */
const CREDENTIAL_PATTERNS: readonly RegExp[] = [
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\bre_[A-Za-z0-9_]{20,}/,
  /\bsk_(?:live|test)_[A-Za-z0-9]{16,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bBearer\s+[A-Za-z0-9._~+/-]{16,}/i,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./,
];

export function compileTopology(source: string, options: CompileOptions = {}): CompiledTopology {
  const document = parseDocument(source, { uniqueKeys: true });
  if (document.errors.length > 0) {
    throw new TopologyValidationError(document.errors.map((error) => `YAML: ${error.message}`));
  }

  const data: unknown = document.toJS();
  if (!validateSchema(data)) {
    throw new TopologyValidationError((validateSchema.errors ?? []).map(formatSchemaError));
  }

  const issues = [...findCredentials(data), ...validateReferences(data, options)];
  if (issues.length > 0) {
    throw new TopologyValidationError(issues);
  }
  for (const id of redundantDeclarations(data.providers)) {
    options.warn?.(
      `Provider "${id}" is built in, so its entry under providers is ignored and can be removed`,
    );
  }

  const projects = data.projects.map(({ icon, nodes, ...project }): Project => ({
    ...project,
    icon: icon ?? null,
    nodes: nodes.map((node) => normaliseNode(node, project.repository)),
  }));
  const body = {
    version: data.version,
    maxEnabledMonitors: data.safety?.maxEnabledMonitors ?? ABSOLUTE_MAX_ENABLED_MONITORS,
    dailyAlertEmailCap: data.safety?.dailyAlertEmailCap ?? SAFEGUARDS.defaultDailyAlertEmailCap,
    alertEmail: { timeZone: data.alertEmail?.timeZone ?? "UTC" },
    statusPage:
      data.statusPage === undefined
        ? null
        : {
            ...data.statusPage,
            link: data.statusPage.link ?? null,
            icon: data.statusPage.icon ?? null,
          },
    projects,
    providers: resolveProviders(data.providers, projects),
    privacy: data.privacy,
    cloudflare: {
      workersDev: data.cloudflare?.workersDev ?? null,
      accountId: data.cloudflare?.accountId ?? null,
    },
    reporters: (data.reporters ?? []).map(normaliseReporter),
    monitors: data.monitors.map(normaliseMonitor),
    heartbeats: (data.heartbeats ?? []).map(normaliseHeartbeat),
    domains: (data.domains ?? []).map((domain) => normaliseDomain(domain, data.monitors)),
  };
  const hash = `sha256-${sha256Hex(canonicalJson(body))}`;
  return {
    version: body.version,
    hash,
    maxEnabledMonitors: body.maxEnabledMonitors,
    dailyAlertEmailCap: body.dailyAlertEmailCap,
    alertEmail: body.alertEmail,
    statusPage: body.statusPage,
    providers: body.providers,
    privacy: body.privacy,
    cloudflare: body.cloudflare,
    reporters: body.reporters,
    projects: body.projects,
    monitors: body.monitors,
    heartbeats: body.heartbeats,
    domains: body.domains,
  };
}

/**
 * Site icons are served from infrared's own origin, so an SVG that could run script there is refused,
 * as is anything that loads from elsewhere.
 */
const ACTIVE_SVG_CONTENT: readonly [RegExp, string][] = [
  [/<script/i, "contains a script"],
  [/<foreignObject/i, "contains foreignObject"],
  [/\son[a-z]+\s*=/i, "contains an event handler attribute"],
  [/\bhref\s*=\s*["'](?!#)/i, "links to another resource"],
  [/url\(\s*["']?(?!#)/i, "loads another resource"],
  [/@import/i, "imports a stylesheet"],
];

function validateIcon(path: string, readIcon: (fileName: string) => Buffer | null): string[] {
  const fileName = path.slice("/icons/".length);
  const file = readIcon(fileName);
  if (file === null) return [`isn't in the icons folder`];
  if (file.byteLength > MAX_ICON_BYTES) {
    return [`is larger than ${String(MAX_ICON_BYTES / 1024)} KB`];
  }
  if (!fileName.endsWith(".svg")) return [];
  const text = file.toString("utf8");
  return ACTIVE_SVG_CONTENT.filter(([pattern]) => pattern.test(text)).map(([, problem]) => problem);
}

function formatSchemaError(error: ErrorObject): string {
  const path = error.instancePath === "" ? "(root)" : error.instancePath;
  const params = error.params as Record<string, unknown>;
  if (error.keyword === "additionalProperties") {
    return `${path}: unknown property "${String(params.additionalProperty)}"`;
  }
  return `${path}: ${error.message ?? "is invalid"}`;
}

/** Whether `providers` holds this ID's settings (its data centres) rather than a declaration. */
function holdsSettings(id: string): boolean {
  return (PROVIDERS_WITH_LOCATIONS as readonly string[]).includes(id);
}

/** Entries under `providers` that declare a status page, in the order written. */
function statusPageEntries(
  providers: SourceProviders | undefined,
): [string, SourceStatusPageProvider][] {
  return Object.entries(providers ?? {}).filter(
    (entry): entry is [string, SourceStatusPageProvider] =>
      !holdsSettings(entry[0]) && entry[1] !== undefined && "statuspage" in entry[1],
  );
}

/** The status page's host, or null for an address that isn't a URL. */
function statusPageHost(address: string): string | null {
  try {
    return new URL(address).hostname;
  } catch {
    return null;
  }
}

/**
 * IDs declared with a built-in provider's own status page: a provider declared before infrared
 * built it in. They still build, as the built-in provider, so upgrading never breaks a topology.
 */
function redundantDeclarations(providers: SourceProviders | undefined): string[] {
  return statusPageEntries(providers)
    .filter(
      ([id, provider]) =>
        isBuiltInProvider(id) &&
        statusPageHost(provider.statuspage) === BUILT_IN_PROVIDERS[id].host,
    )
    .map(([id]) => id);
}

/**
 * Declared providers in the order written; `cloudflare` and `vercel` hold the built-in providers'
 * settings, and a built-in provider's ID is never a declared provider.
 */
function declaredProviders(
  providers: SourceProviders | undefined,
): [string, SourceStatusPageProvider][] {
  return statusPageEntries(providers).filter(([id]) => !isBuiltInProvider(id));
}

/**
 * The status pages to read: each built-in provider a node or infrared itself depends on, or whose
 * data centres the topology names, then every declared one. Only Cloudflare, GitHub and Resend are
 * always read; Google Cloud's feed is the largest, so it's only read when a node needs it.
 */
function resolveProviders(
  providers: SourceProviders | undefined,
  projects: readonly Project[],
): ProviderInfo[] {
  const used = new Set<ProviderId>(INFRARED_DEPENDENCIES.map((dependency) => dependency.provider));
  for (const project of projects) {
    for (const node of project.nodes) {
      if (node.kind === "endpoint" || node.kind === "listing") continue;
      for (const mapping of node.providers) used.add(mapping.provider);
    }
  }
  const locations = (id: ProviderId): string[] =>
    id === "cloudflare" || id === "vercel" ? (providers?.[id]?.locations ?? []) : [];
  const builtIn = BUILT_IN_PROVIDER_IDS.filter(
    (id) => used.has(id) || locations(id).length > 0,
  ).map((id) => builtInProvider(id, locations(id)));
  const declared = declaredProviders(providers).map(([id, provider]): ProviderInfo => {
    const host = new URL(provider.statuspage).hostname;
    return {
      id,
      name: provider.name,
      host,
      feedUrl: `https://${host}/api/v2/summary.json`,
      format: "statuspage",
      maxBytes: DECLARED_PROVIDER_MAX_BYTES,
      serviceGroups: provider.groups ?? null,
      ignoredGroups: [],
      mark: null,
      locations: [],
    };
  });
  return [...builtIn, ...declared];
}

/** Hosts a declared status page may not use: local names and literal addresses. */
function statusPageHostProblem(address: string): string | null {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return "is not a valid URL";
  }
  const host = url.hostname;
  if (url.protocol !== "https:") return "must use https";
  if (url.port !== "" || url.username !== "" || url.password !== "") {
    return "must be a host name only, without a port or credentials";
  }
  if (!host.includes(".") || host.endsWith(".localhost") || host === "localhost") {
    return "must be a public host name";
  }
  if (/^[\d.]+$/.test(host) || host.startsWith("["))
    return "must be a host name, not an IP address";
  return null;
}

function validateDeclaredProviders(topology: SourceTopology): string[] {
  const issues: string[] = [];
  const declared = declaredProviders(topology.providers);
  const redundant = new Set(redundantDeclarations(topology.providers));
  for (const [id, value] of Object.entries(topology.providers ?? {})) {
    if (holdsSettings(id) || redundant.has(id)) continue;
    if (isBuiltInProvider(id)) {
      issues.push(`Provider "${id}" is built in and can't be declared with another status page`);
    } else if (value === undefined || !("statuspage" in value)) {
      issues.push(`Provider "${id}" needs a name and a statuspage address`);
    }
  }
  if (declared.length > MAX_DECLARED_PROVIDERS) {
    issues.push(
      `${String(declared.length)} providers are declared; the limit is ${String(MAX_DECLARED_PROVIDERS)}`,
    );
  }
  const hosts = new Map<string, string>();
  for (const [id, provider] of declared) {
    const problem = statusPageHostProblem(provider.statuspage);
    if (problem !== null) {
      issues.push(`Provider "${id}" statuspage ${problem}`);
      continue;
    }
    const host = new URL(provider.statuspage).hostname;
    const other = hosts.get(host);
    if (other !== undefined)
      issues.push(`Providers "${other}" and "${id}" use the same status page`);
    hosts.set(host, id);
  }
  return issues;
}

/** The Worker secret that holds a reporter's key. */
export function reporterSecret(id: string): string {
  return `REPORT_KEY_${id.toUpperCase().replaceAll("-", "_")}`;
}

function normaliseReporter(reporter: SourceReporter): Reporter {
  return {
    id: reporter.id,
    label: reporter.label,
    dailyCap: reporter.dailyCap ?? SAFEGUARDS.defaultReporterDailyCap,
    secret: reporterSecret(reporter.id),
  };
}

/** A node's source, resolved against its project's repository: null for none or a reporter. */
function normaliseSource(
  source: SourceGitHub | SourceReport | undefined,
  repository: string,
): GitHubSource | null {
  if (source === undefined || source.connector === "report") return null;
  return {
    connector: "github",
    repository,
    worker: source.worker ?? null,
    workflow: source.workflow ?? null,
    project: source.project ?? null,
    checks: source.checks ?? [],
    ignore: source.ignore ?? [],
    rebuilds: source.rebuilds ?? false,
  };
}

/** What a node depends on, its own `providers` or its platform's defaults, and its source. */
function normaliseNode(node: SourceNode, repository: string): TopologyNode {
  if (node.kind === "endpoint" || node.kind === "listing") return node;
  const own = node.providers?.map((mapping): ProviderMapping => ({
    ...mapping,
    regions: mapping.regions ?? [],
  }));
  // A tool infrared has no name for has no provider it knows by default, nor has a repository
  // hosted somewhere other than GitHub.
  const defaults =
    node.tool !== undefined
      ? []
      : node.kind === "repository"
        ? DEFAULT_PROVIDER_MAPPINGS.repository
        : node.kind === "delivery"
          ? node.pipeline === "other"
            ? []
            : DEFAULT_PROVIDER_MAPPINGS.pipelines[node.pipeline]
          : node.platform === "other"
            ? []
            : DEFAULT_PROVIDER_MAPPINGS.platforms[node.platform];
  const providers =
    own ??
    defaults.map((mapping): ProviderMapping => ({
      provider: mapping.provider,
      components: [...mapping.components],
      regions: [...mapping.regions],
    }));
  const reportedBy = node.source?.connector === "report" ? node.source.reporter : null;
  const tool =
    node.tool === undefined ? null : { name: node.tool.name, mark: node.tool.mark ?? "server" };
  if (node.kind === "runtime") {
    const source = node.source?.connector === "cloudflare" ? node.source : null;
    return { ...node, providers, source, reportedBy, tool };
  }
  if (node.kind === "delivery") {
    return {
      ...node,
      providers,
      reportedBy,
      tool,
      source: normaliseSource(node.source, repository),
      schedules: (node.schedules ?? []).map((schedule) => ({
        name: schedule.name,
        cron: schedule.cron,
        timezone: schedule.timezone ?? null,
      })),
    };
  }
  return {
    ...node,
    providers,
    reportedBy,
    tool,
    source: normaliseSource(node.source, repository),
  };
}

/** A cron field: numbers, ranges, steps and lists, or a star. */
const CRON_FIELD = /^(\*|\d{1,2}(-\d{1,2})?)(\/\d{1,2})?(,(\*|\d{1,2}(-\d{1,2})?)(\/\d{1,2})?)*$/;

/** A declared schedule's cron has five plain fields, and its time zone is one the runtime knows. */
function validateSchedules(topology: SourceTopology): string[] {
  const issues: string[] = [];
  for (const project of topology.projects) {
    for (const node of project.nodes) {
      if (node.kind !== "delivery") continue;
      for (const schedule of node.schedules ?? []) {
        const label = `Node "${node.id}" schedule "${schedule.name}"`;
        if (!schedule.cron.split(" ").every((field) => CRON_FIELD.test(field))) {
          issues.push(`${label} has a cron that isn't five plain fields`);
        }
        if (schedule.timezone !== undefined) {
          try {
            new Intl.DateTimeFormat("en", { timeZone: schedule.timezone });
          } catch {
            issues.push(`${label} names an unknown time zone "${schedule.timezone}"`);
          }
        }
      }
    }
  }
  return issues;
}

/** An extension or package is listed once per marketplace, and a listing is fed by a delivery. */
function validateListings(topology: SourceTopology): string[] {
  const issues: string[] = [];
  const listed = new Map<string, string>();
  for (const project of topology.projects) {
    for (const node of project.nodes) {
      if (node.kind !== "listing") continue;
      const name = listedName(node);
      const key = `${node.marketplace}:${name.toLowerCase()}`;
      const other = listed.get(key);
      if (other !== undefined) {
        const what = node.marketplace === "npm" ? "Package" : "Extension";
        issues.push(`${what} "${name}" is listed by both "${other}" and "${node.id}"`);
      }
      listed.set(key, node.id);
      if (!project.edges.some((edge) => edge.to === node.id && edge.relationship === "publishes")) {
        issues.push(`Listing "${node.id}" needs a delivery that publishes it`);
      }
    }
  }
  return issues;
}

/**
 * A runtime the Cloudflare connector reads must run on Cloudflare Workers, a Worker is read by one
 * runtime, and the topology must name the account they're in.
 */
function validateCloudflareSources(topology: SourceTopology): string[] {
  const issues: string[] = [];
  const workers = new Map<string, string>();
  for (const project of topology.projects) {
    for (const node of project.nodes) {
      if (node.kind !== "runtime" || node.source?.connector !== "cloudflare") continue;
      if (node.platform !== "cloudflare-workers") {
        issues.push(
          `Node "${node.id}" runs on ${node.platform}; a Cloudflare source is for Workers`,
        );
      }
      const other = workers.get(node.source.worker);
      if (other !== undefined) {
        issues.push(`Worker "${node.source.worker}" is read by both "${other}" and "${node.id}"`);
      }
      workers.set(node.source.worker, node.id);
    }
  }
  if (workers.size > 0 && topology.cloudflare?.accountId === undefined) {
    issues.push("Runtimes name Cloudflare Workers; give the account as cloudflare.accountId");
  }
  return issues;
}

/**
 * A pipeline or platform written as `other` names its tool, and only those do; a repository may
 * name its host, which GitHub then can't read.
 */
function validateTools(topology: SourceTopology): string[] {
  const issues: string[] = [];
  for (const project of topology.projects) {
    for (const node of project.nodes) {
      if (node.kind === "endpoint" || node.kind === "listing") continue;
      const label = `Node "${node.id}"`;
      if (node.kind === "repository") {
        if (node.tool !== undefined && node.source?.connector === "github") {
          issues.push(
            `${label} is on ${node.tool.name}, which GitHub can't read; report it instead`,
          );
        }
        continue;
      }
      const other =
        node.kind === "delivery" ? node.pipeline === "other" : node.platform === "other";
      const what = node.kind === "delivery" ? "pipeline" : "platform";
      if (other && node.tool === undefined) {
        issues.push(`${label} has ${what} other; name it with tool`);
      } else if (!other && node.tool !== undefined) {
        issues.push(`${label} names a tool, which is only for ${what} other`);
      }
    }
  }
  return issues;
}

const MINUTE_MS = 60_000;

/** Gaps between due times are measured over the year from this date. */
const GAPS_FROM = Date.UTC(2026, 0, 1);

/**
 * The shortest and longest gaps between a heartbeat's due times, in minutes, or a problem with its
 * schedule.
 */
function heartbeatGaps(heartbeat: SourceHeartbeat): { min: number; max: number } | string {
  if ((heartbeat.cron === undefined) === (heartbeat.every === undefined)) {
    return "needs a cron or an every, not both";
  }
  if (heartbeat.every !== undefined) {
    if (heartbeat.timezone !== undefined) return "has a timezone, which is only for a cron";
    const every = durationMinutes(heartbeat.every);
    return { min: every, max: every };
  }
  const cron = parseCron(heartbeat.cron ?? "");
  if (cron === null) return "has a cron that isn't five valid plain fields";
  const timezone = heartbeat.timezone ?? null;
  if (timezone !== null) {
    try {
      new Intl.DateTimeFormat("en", { timeZone: timezone });
    } catch {
      return `names an unknown time zone "${timezone}"`;
    }
  }
  const gaps = cronGaps(
    cron,
    timezone,
    GAPS_FROM,
    HEARTBEAT_LIMITS.shortestPeriodMinutes * MINUTE_MS,
  );
  if (gaps === null) return "has a cron that is due less than twice a year";
  return { min: Math.round(gaps.min / MINUTE_MS), max: Math.round(gaps.max / MINUTE_MS) };
}

/** Its grace as given, or 15 minutes, or half its shortest gap when that's less. */
function graceMinutes(heartbeat: SourceHeartbeat, shortestGap: number): number {
  return heartbeat.grace === undefined
    ? Math.min(HEARTBEAT_LIMITS.defaultGraceMinutes, Math.floor(shortestGap / 2))
    : durationMinutes(heartbeat.grace);
}

/**
 * A heartbeat's ID is its own among heartbeats and monitors; it hangs beneath a repository,
 * delivery or runtime of its project, names a known reporter, and is due between every 5 minutes
 * and every 7 days, with a grace shorter than its shortest gap.
 */
function validateHeartbeats(topology: SourceTopology): string[] {
  const issues: string[] = [];
  const heartbeats = topology.heartbeats ?? [];
  const reporters = new Set((topology.reporters ?? []).map((reporter) => reporter.id));
  const monitors = new Set(topology.monitors.map((monitor) => monitor.id));
  const seen = new Set<string>();
  for (const heartbeat of heartbeats) {
    const label = `Heartbeat "${heartbeat.id}"`;
    if (seen.has(heartbeat.id)) issues.push(`${label} is declared more than once`);
    seen.add(heartbeat.id);
    if (monitors.has(heartbeat.id)) issues.push(`${label} has the same ID as a monitor`);
    if (heartbeat.id === DRILL_ID) {
      issues.push(`Heartbeat ID "${DRILL_ID}" is reserved for infrared's failure drill`);
    }
    const project = topology.projects.find((candidate) => candidate.id === heartbeat.project);
    if (project === undefined) {
      issues.push(`${label} references unknown project "${heartbeat.project}"`);
    } else {
      const node = project.nodes.find((candidate) => candidate.id === heartbeat.on);
      if (node === undefined) {
        issues.push(`${label} hangs beneath "${heartbeat.on}", which isn't a node of its project`);
      } else if (node.kind === "endpoint" || node.kind === "listing") {
        issues.push(
          `${label} hangs beneath ${node.kind} "${node.id}"; use a repository, delivery or runtime`,
        );
      }
    }
    if (!reporters.has(heartbeat.reporter)) {
      issues.push(`${label} names unknown reporter "${heartbeat.reporter}"`);
    }
    const gaps = heartbeatGaps(heartbeat);
    if (typeof gaps === "string") {
      issues.push(`${label} ${gaps}`);
      continue;
    }
    if (gaps.min < HEARTBEAT_LIMITS.shortestPeriodMinutes) {
      issues.push(`${label} is due more often than every 5 minutes`);
      continue;
    }
    // An hour over is a weekly cron across a clock change.
    if (gaps.max > HEARTBEAT_LIMITS.longestPeriodMinutes + 60) {
      issues.push(`${label} is due less often than every 7 days`);
    }
    if (graceMinutes(heartbeat, gaps.min) >= gaps.min) {
      issues.push(
        `${label} has a grace of ${heartbeat.grace ?? ""}, which must be shorter than the shortest gap between its runs (${String(gaps.min)} min)`,
      );
    }
  }
  return issues;
}

/**
 * A domain is listed once, isn't inside another listed domain, and renews on a real date. Listing
 * one with no monitored host is allowed: its name servers and registration are still read.
 */
function validateDomains(topology: SourceTopology): string[] {
  const issues: string[] = [];
  const domains = topology.domains ?? [];
  const seen = new Set<string>();
  for (const domain of domains) {
    const label = `Domain "${domain.name}"`;
    if (seen.has(domain.name)) issues.push(`${label} is listed more than once`);
    seen.add(domain.name);
    const outer = domains.find(
      (other) => other.name !== domain.name && onDomain(domain.name, other.name),
    );
    if (outer !== undefined) issues.push(`${label} is inside listed domain "${outer.name}"`);
    if (domain.renews !== undefined && !isCalendarDate(domain.renews)) {
      issues.push(`${label} renews on ${domain.renews}, which isn't a date`);
    }
  }
  return issues;
}

/** Whether YYYY-MM-DD names a real day. */
function isCalendarDate(text: string): boolean {
  const time = Date.parse(`${text}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === text;
}

/** Resolves a domain into the compiled form, with its enabled monitors' hosts. */
function normaliseDomain(domain: SourceDomain, monitors: readonly SourceMonitor[]): Domain {
  return {
    name: domain.name,
    renews: domain.renews ?? null,
    hosts: hostsOnDomain(
      monitors.filter((monitor) => monitor.enabled).map((monitor) => monitor.url),
      domain.name,
    ),
  };
}

/** Resolves a heartbeat into the compiled form. Runs only after validation passes. */
function normaliseHeartbeat(heartbeat: SourceHeartbeat): Heartbeat {
  const gaps = heartbeatGaps(heartbeat);
  const shortest = typeof gaps === "string" ? HEARTBEAT_LIMITS.defaultGraceMinutes * 2 : gaps.min;
  return {
    id: heartbeat.id,
    label: heartbeat.label,
    project: heartbeat.project,
    on: heartbeat.on,
    reporter: heartbeat.reporter,
    cron: heartbeat.cron ?? null,
    timezone: heartbeat.timezone ?? null,
    everyMinutes: heartbeat.every === undefined ? null : durationMinutes(heartbeat.every),
    graceMinutes: graceMinutes(heartbeat, shortest),
    incidentPolicy: heartbeat.incidentPolicy,
  };
}

/** Reporter IDs are unique, and a node's report source names one of them. */
function validateReporters(topology: SourceTopology): string[] {
  const issues: string[] = [];
  const ids = new Set<string>();
  for (const reporter of topology.reporters ?? []) {
    if (ids.has(reporter.id)) issues.push(`Reporter "${reporter.id}" is declared more than once`);
    ids.add(reporter.id);
  }
  for (const project of topology.projects) {
    for (const node of project.nodes) {
      if (node.kind === "endpoint" || node.kind === "listing") continue;
      if (node.source?.connector !== "report") continue;
      if (!ids.has(node.source.reporter)) {
        issues.push(`Node "${node.id}" names unknown reporter "${node.source.reporter}"`);
      }
    }
  }
  return issues;
}

/**
 * A source must name what its node's kind reads: for a repository, at most the workflows to treat
 * as checks or ignore; the Worker for a Workers Builds delivery; the workflow for a GitHub Actions
 * one; for a Vercel one, its Vercel project when there are several. A project's repository is read
 * once, a Worker, workflow or Vercel project belongs to one delivery, and a workflow is a check,
 * ignored or a delivery's, never two of them.
 */
function validateSources(project: SourceProject): string[] {
  const issues: string[] = [];
  const repositories: string[] = [];
  const workers = new Set<string>();
  const workflows = new Set<string>();
  // Vercel deliveries read through GitHub, by Vercel project; null for one that names none.
  const vercel: (string | null)[] = [];
  for (const node of project.nodes) {
    if (node.kind !== "repository" && node.kind !== "delivery") continue;
    const source = node.source;
    if (source === undefined || source.connector === "report") continue;
    const label = `Node "${node.id}"`;
    if (node.kind === "repository") {
      repositories.push(node.id);
      if (
        source.worker !== undefined ||
        source.workflow !== undefined ||
        source.project !== undefined
      ) {
        issues.push(
          `${label} is a repository; its source can't name a worker, workflow or project`,
        );
      }
      if (source.rebuilds !== undefined) {
        issues.push(`${label} is a repository; rebuilds belongs on a delivery`);
      }
      for (const file of source.checks ?? []) {
        if (source.ignore?.includes(file)) {
          issues.push(`${label} both checks and ignores "${file}"; choose one`);
        }
      }
      continue;
    }
    if (source.checks !== undefined || source.ignore !== undefined) {
      issues.push(`${label} is a delivery; checks and ignore belong on its repository`);
    }
    if (node.pipeline === "dataform") {
      issues.push(`${label} runs on Dataform, which no connector reads yet; leave out its source`);
    } else if (node.pipeline === "netlify") {
      issues.push(
        `${label} runs on ${PIPELINE_NAMES[node.pipeline]}, which no connector reads yet; report it or leave out its source`,
      );
    } else if (node.pipeline === "vercel") {
      if (source.worker !== undefined || source.workflow !== undefined) {
        issues.push(`${label} reads Vercel; its source can't name a worker or workflow`);
      }
      vercel.push(source.project ?? null);
    } else if (node.pipeline === "other") {
      issues.push(
        `${label} runs on ${node.tool?.name ?? "another pipeline"}, which GitHub can't read; report it instead`,
      );
    } else if (node.pipeline === "workers-builds") {
      if (source.worker === undefined)
        issues.push(`${label} reads Workers Builds; name its worker`);
      if (source.workflow !== undefined) {
        issues.push(`${label} reads Workers Builds; a workflow is for GitHub Actions deliveries`);
      }
    } else {
      if (source.workflow === undefined) {
        issues.push(`${label} reads GitHub Actions; name its workflow file`);
      }
      if (source.worker !== undefined) {
        issues.push(`${label} reads GitHub Actions; a worker is for Workers Builds deliveries`);
      }
    }
    if (node.pipeline !== "vercel" && source.project !== undefined) {
      issues.push(`${label} doesn't run on Vercel; a project is for Vercel deliveries`);
    }
    if (source.worker !== undefined) {
      if (workers.has(source.worker)) {
        issues.push(
          `Worker "${source.worker}" is read by more than one delivery in "${project.id}"`,
        );
      }
      workers.add(source.worker);
    }
    if (source.workflow !== undefined) {
      if (workflows.has(source.workflow)) {
        issues.push(
          `Workflow "${source.workflow}" is read by more than one delivery in "${project.id}"`,
        );
      }
      workflows.add(source.workflow);
    }
  }
  for (const node of project.nodes) {
    if (node.kind !== "repository" || node.source?.connector !== "github") continue;
    for (const file of [...(node.source.checks ?? []), ...(node.source.ignore ?? [])]) {
      if (workflows.has(file)) {
        issues.push(
          `Workflow "${file}" is a delivery's in "${project.id}"; it can't also be a check or ignored`,
        );
      }
    }
  }
  // Each Vercel delivery reads its own Vercel project's builds: once there are two, each names one.
  if (vercel.length > 1) {
    if (vercel.includes(null)) {
      issues.push(
        `Project "${project.id}" reads ${String(vercel.length)} Vercel deliveries; name each one's Vercel project`,
      );
    }
    for (const name of new Set(vercel)) {
      if (name !== null && vercel.filter((other) => other === name).length > 1) {
        issues.push(
          `Vercel project "${name}" is read by more than one delivery in "${project.id}"`,
        );
      }
    }
  }
  if (repositories.length > 1) {
    issues.push(
      `Project "${project.id}" reads its repository from ${String(repositories.length)} nodes (${repositories.join(", ")}); one is enough`,
    );
  }
  return issues;
}

function validateProviders(node: SourceNode, declared: ReadonlySet<string>): string[] {
  if (node.kind === "endpoint" || node.kind === "listing" || node.providers === undefined) {
    return [];
  }
  const issues: string[] = [];
  const seen = new Set<ProviderId>();
  for (const mapping of node.providers) {
    if (seen.has(mapping.provider)) {
      issues.push(`Node "${node.id}" lists provider "${mapping.provider}" more than once`);
    }
    seen.add(mapping.provider);
    if (!isBuiltInProvider(mapping.provider) && !declared.has(mapping.provider)) {
      issues.push(`Node "${node.id}" references unknown provider "${mapping.provider}"`);
    }
    if (mapping.regions !== undefined && mapping.provider !== "google-cloud") {
      issues.push(
        `Node "${node.id}" gives regions for "${mapping.provider}"; only Google Cloud has regions`,
      );
    }
  }
  return issues;
}

function validateReferences(topology: SourceTopology, options: CompileOptions): string[] {
  const issues: string[] = [];

  const projectIds = new Set<string>();
  for (const project of topology.projects) {
    if (projectIds.has(project.id)) issues.push(`Duplicate project ID "${project.id}"`);
    if (project.id === DRILL_ID)
      issues.push(`Project ID "${DRILL_ID}" is reserved for infrared's failure drill`);
    projectIds.add(project.id);
    if (project.icon !== undefined && options.readIcon !== undefined) {
      issues.push(
        ...validateIcon(project.icon, options.readIcon).map(
          (problem) => `Project "${project.id}" icon ${project.icon ?? ""} ${problem}`,
        ),
      );
    }
  }

  const monitors = new Map<string, SourceMonitor>();
  for (const monitor of topology.monitors) {
    if (monitors.has(monitor.id)) issues.push(`Duplicate monitor ID "${monitor.id}"`);
    if (monitor.id === DRILL_ID)
      issues.push(`Monitor ID "${DRILL_ID}" is reserved for infrared's failure drill`);
    monitors.set(monitor.id, monitor);
  }

  issues.push(...validateDeclaredProviders(topology));
  const declared = new Set(declaredProviders(topology.providers).map(([id]) => id));
  const nodes = new Map<string, TopologyNode>();
  for (const project of topology.projects) {
    for (const node of project.nodes) {
      if (nodes.has(node.id)) issues.push(`Duplicate node ID "${node.id}"`);
      issues.push(...validateProviders(node, declared));
      nodes.set(node.id, normaliseNode(node, project.repository));
    }
  }

  issues.push(...validateCloudflareSources(topology));
  issues.push(...validateReporters(topology));
  issues.push(...validateHeartbeats(topology));
  issues.push(...validateDomains(topology));
  issues.push(...validateTools(topology));
  issues.push(...validateListings(topology));
  issues.push(...validateSchedules(topology));

  const attachments = new Map<string, string[]>();
  for (const project of topology.projects) {
    issues.push(...validateEdges(project, nodes));
    issues.push(...validateSources(project));

    for (const node of project.nodes) {
      if (node.kind !== "endpoint" || node.monitor === undefined) continue;
      const monitor = monitors.get(node.monitor);
      if (monitor === undefined) {
        issues.push(`Node "${node.id}" references unknown monitor "${node.monitor}"`);
        continue;
      }
      if (monitor.project !== project.id) {
        issues.push(
          `Node "${node.id}" in project "${project.id}" references monitor "${monitor.id}" from project "${monitor.project}"`,
        );
      }
      attachments.set(monitor.id, [...(attachments.get(monitor.id) ?? []), node.id]);
    }
  }

  for (const monitor of topology.monitors) {
    const label = `Monitor "${monitor.id}"`;
    if (!projectIds.has(monitor.project)) {
      issues.push(`${label} references unknown project "${monitor.project}"`);
    }
    const attachedTo = attachments.get(monitor.id) ?? [];
    if (attachedTo.length !== 1) {
      issues.push(
        `${label} must be attached to exactly one endpoint node (found ${String(attachedTo.length)})`,
      );
    }
    issues.push(...validateUrl(monitor.url, options).map((problem) => `${label} URL ${problem}`));

    issues.push(...validateAssertion(monitor.assertion).map((problem) => `${label} ${problem}`));

    if (monitor.public !== undefined) {
      if (!monitor.enabled)
        issues.push(`${label} is public but disabled; only enabled monitors can be public`);
      if (monitor.public.link !== undefined) {
        issues.push(
          ...validateUrl(monitor.public.link, {}).map(
            (problem) => `${label} public link ${problem}`,
          ),
        );
      }
    }
  }

  issues.push(...validateStatusPage(topology, options));
  const alertZone = topology.alertEmail?.timeZone;
  if (alertZone !== undefined && !isTimeZone(alertZone)) {
    issues.push(`alertEmail timeZone "${alertZone}" isn't a known IANA time zone`);
  }

  const enabled = topology.monitors.filter((monitor) => monitor.enabled).length;
  const override = topology.safety?.maxEnabledMonitors;
  const limit = override ?? ABSOLUTE_MAX_ENABLED_MONITORS;
  if (enabled > limit) {
    issues.push(
      override === undefined
        ? `${String(enabled)} monitors are enabled, above the limit of ${String(limit)}. A cycle checks ${String(CONCURRENT_CONNECTIONS)} monitors at a time, each taking up to ${String(MAX_CHECK_TIMEOUT_SECONDS)} s, and must finish inside its minute even if every check times out.`
        : `${String(enabled)} monitors are enabled, above safety.maxEnabledMonitors (${String(limit)})`,
    );
  }

  return issues;
}

/** Whether the runtime knows `zone` as an IANA time zone. */
function isTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** The status page's links, icon and time zone, and that public names don't repeat within a group. */
function validateStatusPage(topology: SourceTopology, options: CompileOptions): string[] {
  const issues: string[] = [];
  const page = topology.statusPage;
  const listed = topology.monitors.filter((monitor) => monitor.public !== undefined);
  if (page === undefined) {
    if (listed.length > 0) {
      issues.push("Monitors have public blocks, but there's no statusPage to show them on");
    }
    return issues;
  }
  if (page.link !== undefined) {
    issues.push(...validateUrl(page.link, {}).map((problem) => `statusPage link ${problem}`));
  }
  for (const [index, profile] of page.profiles.entries()) {
    issues.push(
      ...validateUrl(profile.url, {}).map(
        (problem) => `statusPage profile ${String(index + 1)} URL ${problem}`,
      ),
    );
  }
  if (page.icon !== undefined && options.readIcon !== undefined) {
    issues.push(
      ...validateIcon(page.icon, options.readIcon).map(
        (problem) => `statusPage icon ${page.icon ?? ""} ${problem}`,
      ),
    );
  }
  if (!isTimeZone(page.timeZone)) {
    issues.push(`statusPage timeZone "${page.timeZone}" isn't a known IANA time zone`);
  }
  const seen = new Set<string>();
  for (const monitor of listed) {
    const key = `${monitor.public?.group ?? ""}\u0000${monitor.public?.name ?? ""}`;
    if (seen.has(key)) {
      issues.push(
        `Public name "${monitor.public?.name ?? ""}" is used twice${monitor.public?.group === undefined ? "" : ` in group "${monitor.public.group}"`}`,
      );
    }
    seen.add(key);
  }
  return issues;
}

function validateAssertion(assertion: SourceAssertion): string[] {
  if (assertion.type === "status") return [];
  const values =
    assertion.type === "exact"
      ? [assertion.value]
      : [assertion.equals, assertion.endsWith].filter((value) => value !== undefined);

  if (assertion.type === "html" && values.length !== 1) {
    return ['assertion must set exactly one of "equals" or "endsWith"'];
  }

  const issues: string[] = [];
  for (const value of values) {
    const valueBytes = new TextEncoder().encode(value).byteLength;
    if (valueBytes > assertion.maxBytes) {
      issues.push(
        `assertion value is ${String(valueBytes)} bytes, larger than maxBytes (${String(assertion.maxBytes)})`,
      );
    }
  }
  return issues;
}

/** Resolves the source assertion into the compiled form. Runs only after validation passes. */
function normaliseMonitor(monitor: SourceMonitor): Monitor {
  const listing: PublicListing | null =
    monitor.public === undefined
      ? null
      : {
          name: monitor.public.name,
          group: monitor.public.group ?? null,
          link: monitor.public.link ?? null,
        };
  return { ...monitor, public: listing, assertion: normaliseAssertion(monitor.assertion) };
}

function normaliseAssertion(assertion: SourceAssertion): Assertion {
  if (assertion.type === "exact" || assertion.type === "status") return assertion;
  const comparison = assertion.equals === undefined ? "endsWith" : "equals";
  return {
    type: "html",
    selector: assertion.selector,
    attribute: assertion.attribute ?? null,
    comparison,
    value: assertion.equals ?? assertion.endsWith ?? "",
    maxBytes: assertion.maxBytes,
  };
}

function validateEdges(project: SourceProject, nodes: ReadonlyMap<string, TopologyNode>): string[] {
  const issues: string[] = [];
  const seen = new Set<string>();

  for (const edge of project.edges) {
    const label = `Edge ${edge.from} -> ${edge.to} in project "${project.id}"`;
    const key = `${edge.from}\u0000${edge.to}\u0000${edge.relationship}`;
    if (seen.has(key)) issues.push(`${label} is duplicated`);
    seen.add(key);

    if (edge.from === edge.to) {
      issues.push(`${label} connects a node to itself`);
      continue;
    }
    const from = nodes.get(edge.from);
    const to = nodes.get(edge.to);
    if (from === undefined) issues.push(`${label} starts at unknown node "${edge.from}"`);
    if (to === undefined) issues.push(`${label} ends at unknown node "${edge.to}"`);
    if (from === undefined || to === undefined) continue;

    const kinds = RELATIONSHIP_KINDS[edge.relationship];
    if (!kinds.from.includes(from.kind) || to.kind !== kinds.to) {
      issues.push(
        `${label}: "${edge.relationship}" must connect a ${kinds.from.join(" or ")} node to a ${kinds.to} node, not ${from.kind} to ${to.kind}`,
      );
    }
  }

  return issues;
}

function validateUrl(raw: string, options: CompileOptions): string[] {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return ["is not a valid URL"];
  }

  const issues: string[] = [];
  const localHttpAllowed = options.allowHttpLocalhost === true && LOCAL_HOSTS.has(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && localHttpAllowed)) {
    issues.push("must use HTTPS");
  }
  if (url.username !== "" || url.password !== "") issues.push("must not contain credentials");
  if (url.search !== "") issues.push("must not contain a query string");
  if (url.hash !== "") issues.push("must not contain a fragment");
  if (issues.length === 0 && url.href !== raw) {
    issues.push(`must be written in normalised form ("${url.href}")`);
  }
  return issues;
}

function findCredentials(value: unknown, path = ""): string[] {
  if (typeof value === "string") {
    return CREDENTIAL_PATTERNS.some((pattern) => pattern.test(value))
      ? [`Value at ${path === "" ? "(root)" : path} looks like a credential`]
      : [];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => findCredentials(item, `${path}/${String(index)}`));
  }
  if (value !== null && typeof value === "object") {
    return Object.entries(value).flatMap(([key, item]) => findCredentials(item, `${path}/${key}`));
  }
  return [];
}

/** JSON with object keys sorted at every level, so the hash ignores source key order. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
