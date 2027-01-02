/**
 * The compiled topology emitted by scripts/compile-topology.ts. Every optional source field has
 * been resolved to an explicit value, so runtime code never applies defaults of its own.
 */

import type { ProviderInfo, ProviderMapping } from "./providers.ts";

export type NodeKind = "repository" | "delivery" | "runtime" | "endpoint" | "listing";
export type Relationship =
  "deploys-through" | "deploys" | "serves" | "proxies-to" | "publishes" | "writes-to";
export type Marketplace = "vscode-marketplace" | "open-vsx" | "npm";
/** The marketplaces that list VS Code extensions, by publisher and name. */
export type ExtensionMarketplace = Exclude<Marketplace, "npm">;

/** What the map and messages call each marketplace. */
export const MARKETPLACE_NAMES: Record<Marketplace, string> = {
  "vscode-marketplace": "VS Code Marketplace",
  "open-vsx": "Open VSX",
  npm: "npm",
};
/** `other` is any pipeline infrared has no name for, named by the node's `tool`. */
export type DeliveryPipeline =
  "workers-builds" | "github-actions" | "dataform" | "vercel" | "netlify" | "other";
/** `other` is any platform infrared has no name for, named by the node's `tool`. */
export type RuntimePlatform =
  "cloudflare-workers" | "google-cloud-run" | "bigquery" | "vercel" | "netlify" | "other";

/** What the map and messages call each pipeline. */
export const PIPELINE_NAMES: Record<DeliveryPipeline, string> = {
  "workers-builds": "Workers Builds",
  "github-actions": "GitHub Actions",
  dataform: "Dataform",
  vercel: "Vercel",
  netlify: "Netlify",
  other: "Other pipeline",
};

/** What the map and messages call each platform. */
export const PLATFORM_NAMES: Record<RuntimePlatform, string> = {
  "cloudflare-workers": "Cloudflare Workers",
  "google-cloud-run": "Google Cloud Run",
  bigquery: "BigQuery",
  vercel: "Vercel",
  netlify: "Netlify",
  other: "Other platform",
};

/** The marks a node's `tool` can show; `server` is a plain one for anything without its own. */
export const TOOL_MARKS = [
  "bitbucket",
  "buildkite",
  "circleci",
  "digitalocean",
  "docker",
  "fly",
  "gitlab",
  "hetzner",
  "netlify",
  "railway",
  "render",
  "server",
  "supabase",
  "vercel",
] as const;
export type ToolMark = (typeof TOOL_MARKS)[number];

/**
 * What a node runs on when infrared has no name of its own for it, such as GitLab CI or Fly.io:
 * the name the map shows and the mark beside it.
 */
export interface NodeTool {
  name: string;
  mark: ToolMark;
}

interface NodeBase {
  id: string;
  label: string;
}

/** Repository, delivery and runtime nodes: the provider components each depends on. */
interface InfraNodeBase extends NodeBase {
  /** Resolved from the platform's defaults or the node's own `providers`; empty for none. */
  providers: ProviderMapping[];
  /**
   * The reporter that writes this node's runs (or, for a runtime, its versions) by signed report,
   * when it's written as `source: { connector: report }`; null otherwise. Such a node has no
   * connector `source`: nothing reads it, it's told.
   */
  reportedBy: string | null;
  /**
   * The tool it's on, for a pipeline or platform written as `other`, or a repository hosted
   * somewhere other than GitHub; null otherwise.
   */
  tool: NodeTool | null;
}

/**
 * Something outside infrared that sends signed reports to /hooks/events/{id}, such as a CI job or a
 * cron. Its key is the Worker secret `secret`, never in the topology; while that isn't set, the
 * reporter doesn't exist.
 */
export interface Reporter {
  id: string;
  label: string;
  /** Reports accepted per UTC day before later ones are refused. */
  dailyCap: number;
  /** The Worker secret holding its key, `REPORT_KEY_` and its ID in capitals with `_` for `-`. */
  secret: string;
}

/**
 * Where a repository or delivery node is read from: the GitHub connector. The
 * topology names identifiers only, never response fields.
 */
export interface GitHubSource {
  connector: "github";
  /** owner/name: the project's repository. */
  repository: string;
  /** A Workers Builds delivery's Worker, as its check runs name it ("Workers Builds: {worker}"). */
  worker: string | null;
  /** A GitHub Actions delivery's workflow file in .github/workflows, such as deploy.yml. */
  workflow: string | null;
  /**
   * A Vercel delivery's Vercel project, as its address on vercel.com names it; null for any Vercel
   * project building from the repository, and for every other kind.
   */
  project: string | null;
  /**
   * A repository's workflow files that are always post-deploy checks, whatever starts them. Empty
   * for deliveries. Without them, a workflow started by another run, a check or a deployment is one.
   */
  checks: string[];
  /** A repository's workflow files never counted on its node, such as a bot's. Empty for deliveries. */
  ignore: string[];
  /**
   * A delivery that also rebuilds without a new commit, such as through a deploy hook: a runtime
   * deployment with no GitHub record is then its rebuild of the newest commit on its branch.
   * False for repositories.
   */
  rebuilds: boolean;
}

export interface RepositoryNode extends InfraNodeBase {
  kind: "repository";
  /** Null when nothing reads it: the node says "Not integrated". */
  source: GitHubSource | null;
}

/**
 * Work a delivery runs on a schedule, as the topology declares it, such as a Dataform release
 * compiling every morning. Shown beneath its delivery; nothing checks that it ran.
 */
export interface DeclaredSchedule {
  name: string;
  /** Five fields: minute, hour, day of month, month, day of week. */
  cron: string;
  /** An IANA time zone the cron runs in, such as Australia/Melbourne; null for UTC. */
  timezone: string | null;
}

export interface DeliveryNode extends InfraNodeBase {
  kind: "delivery";
  pipeline: DeliveryPipeline;
  source: GitHubSource | null;
  /** Empty when none is declared. */
  schedules: DeclaredSchedule[];
}

/**
 * Where a Cloudflare Workers runtime is read from: the Cloudflare connector, by the Worker's name.
 * The topology names identifiers only, never response fields.
 */
export interface CloudflareSource {
  connector: "cloudflare";
  /** The Worker's script name, as Cloudflare names it. */
  worker: string;
}

export interface RuntimeNode extends InfraNodeBase {
  kind: "runtime";
  platform: RuntimePlatform;
  /** Null when nothing reads it. */
  source: CloudflareSource | null;
}

export interface EndpointNode extends NodeBase {
  kind: "endpoint";
  monitor?: string;
}

/**
 * A published package on a marketplace, fed by a delivery that `publishes` it: its live version is
 * read from the marketplace's public API, with no credentials, and compared with the project's
 * GitHub release. Like an endpoint, it never carries a provider chip. `step` names the job or step
 * of its delivery's run that publishes it, by the provider's own name.
 */
export type ListingNode = ExtensionListingNode | PackageListingNode;

/** A VS Code extension on the VS Code Marketplace or Open VSX. */
export interface ExtensionListingNode extends NodeBase {
  kind: "listing";
  marketplace: ExtensionMarketplace;
  /** The extension's identifier on the marketplace, publisher (or namespace) and name: "acme.notes". */
  extension: string;
  step?: string;
}

/** A package on the npm registry. */
export interface PackageListingNode extends NodeBase {
  kind: "listing";
  marketplace: "npm";
  /** The package's name on npm, with its scope if it has one: "acme-cli" or "@acme/cli". */
  package: string;
  step?: string;
}

/** What a listing is called on its marketplace: the extension's identifier or the package's name. */
export function listedName(node: ListingNode): string {
  return node.marketplace === "npm" ? node.package : node.extension;
}

export type TopologyNode = RepositoryNode | DeliveryNode | RuntimeNode | EndpointNode | ListingNode;

export interface TopologyEdge {
  from: string;
  to: string;
  relationship: Relationship;
}

export interface Project {
  id: string;
  label: string;
  repository: string;
  /** Path of the project's site icon, served from public/icons, or null. */
  icon: string | null;
  nodes: TopologyNode[];
  edges: TopologyEdge[];
}

/**
 * Any 2xx status, and the first element matching `selector` within the first `maxBytes` of the
 * body has an `attribute` value (or, when `attribute` is null, text) that satisfies `comparison`
 * against `value`. Text is trimmed and runs of whitespace are collapsed to single spaces.
 */
export interface HtmlAssertion {
  type: "html";
  selector: string;
  attribute: string | null;
  comparison: "equals" | "endsWith";
  value: string;
  maxBytes: number;
}

/** Exactly `expectedStatus`, and the whole body equals `value`. */
export interface ExactAssertion {
  type: "exact";
  value: string;
  expectedStatus: number;
  maxBytes: number;
}

/** Any 2xx status. The body isn't read. The default when a monitor sets no assertion. */
export interface StatusAssertion {
  type: "status";
}

export type Assertion = StatusAssertion | HtmlAssertion | ExactAssertion;

export interface IncidentPolicy {
  failuresToOpen: number;
  successesToRecover: number;
}

/** How a monitor appears on the public status page. */
export interface PublicListing {
  name: string;
  /** Its group's heading, or null to stand alone. */
  group: string | null;
  /** Where its name links, chosen for the page; never the monitored URL unless chosen. */
  link: string | null;
}

export interface Monitor {
  id: string;
  label: string;
  project: string;
  url: string;
  /** Null keeps the monitor off the public status page. */
  public: PublicListing | null;
  enabled: boolean;
  method: "GET";
  intervalSeconds: 60;
  timeoutMs: number;
  assertion: Assertion;
  incidentPolicy: IncidentPolicy;
}

/**
 * Work the topology expects to hear from, such as a nightly cron, through its reporter's signed
 * reports. A run that doesn't report `passed` within its grace is missed. Its ID shares the
 * monitors' namespace.
 */
export interface Heartbeat {
  id: string;
  label: string;
  project: string;
  /** The node it hangs beneath: a repository, delivery or runtime in its project. */
  on: string;
  /** The reporter whose signed reports are its runs. */
  reporter: string;
  /**
   * When it's due: a five-field cron in `timezone`, or every `everyMinutes` after its last pass.
   * Exactly one is set.
   */
  cron: string | null;
  /** An IANA time zone for `cron`, such as Australia/Melbourne; null for UTC. */
  timezone: string | null;
  everyMinutes: number | null;
  /** How long after it's due a run may take to report `passed` and still be on time. */
  graceMinutes: number;
  incidentPolicy: IncidentPolicy;
}

/**
 * A domain the topology lists, whose DNS and registration infrared reads. Its hosts are those of
 * its enabled monitors.
 */
export interface Domain {
  /** The registered name, such as example.com, in lower case. */
  name: string;
  /**
   * When it renews, as YYYY-MM-DD, for a registry that publishes no expiry (such as .au); null
   * otherwise. A date the registry publishes wins.
   */
  renews: string | null;
  /** The enabled monitors' hosts on it, in monitor order. */
  hosts: string[];
}

export type ProfilePlatform = "github" | "linkedin";

export interface StatusPageSettings {
  title: string;
  link: string | null;
  /** Path of an icon in public/icons, or null. */
  icon: string | null;
  /** IANA time zone for times when the visitor's browser can't show its own. */
  timeZone: string;
  profiles: { platform: ProfilePlatform; url: string }[];
}

export interface CompiledTopology {
  version: 1;
  /** SHA-256 of the canonical JSON of every other field, prefixed with `sha256-`. */
  hash: string;
  maxEnabledMonitors: number;
  /** Alert emails sent per UTC day across all recipients before later ones are held back. */
  dailyAlertEmailCap: number;
  /** The IANA time zone alert and notice emails give times in; UTC unless set. */
  alertEmail: { timeZone: string };
  /** Null when there's no public status page. */
  statusPage: StatusPageSettings | null;
  /**
   * The status pages this install reads: built-in providers its nodes or infrared itself depend on,
   * then any the topology declares, in that order.
   */
  providers: ProviderInfo[];
  /** "minimal" keeps no commit messages or error lines from connectors. */
  privacy: "full" | "minimal";
  cloudflare: {
    /** The account's workers.dev subdomain, for preview addresses a repository doesn't record. */
    workersDev: string | null;
    /** The account the Cloudflare connector reads, when a runtime names a Worker. An identifier. */
    accountId: string | null;
  };
  /** Empty when nothing reports. */
  reporters: Reporter[];
  projects: Project[];
  monitors: Monitor[];
  /** Empty when none is declared. */
  heartbeats: Heartbeat[];
  /** Empty when none is listed. */
  domains: Domain[];
}

/** Whether the topology lists domains, which the domains connector reads. */
export function readsDomains(topology: Pick<CompiledTopology, "domains">): boolean {
  return topology.domains.length > 0;
}

/** Whether any node is read through the GitHub connector. */
/** Whether the topology has listing nodes, which the listings connector reads. */
export function readsListings(topology: Pick<CompiledTopology, "projects">): boolean {
  return topology.projects.some((project) => project.nodes.some((node) => node.kind === "listing"));
}

/**
 * The GitHub repository a project's commits link to: its `repository`, unless its repository node
 * is hosted somewhere else (a `tool`), when there's none.
 */
export function commitRepository(project: Pick<Project, "repository" | "nodes">): string | null {
  const node = project.nodes.find((candidate) => candidate.kind === "repository");
  return node?.kind === "repository" && node.tool !== null ? null : project.repository;
}

export function readsGitHub(topology: Pick<CompiledTopology, "projects">): boolean {
  return topology.projects.some((project) =>
    project.nodes.some(
      (node) => (node.kind === "repository" || node.kind === "delivery") && node.source !== null,
    ),
  );
}
