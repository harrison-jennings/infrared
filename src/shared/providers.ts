/**
 * Providers whose public status feeds infrared reads: the platforms the sites and infrared itself
 * run on. Their state is context only. It never opens incidents, sends alerts, changes an
 * endpoint's state or reaches the public status page.
 *
 * Six are built in. A topology can add others that publish an Atlassian Statuspage feed, by URL.
 * The compiler resolves which providers an install reads (`CompiledTopology.providers`), so runtime
 * code looks providers up there, never in a fixed list.
 */

import type { DeliveryPipeline, RuntimePlatform } from "./topology.ts";

/** A built-in provider's ID, or one a topology declares. */
export type ProviderId = string;

export const BUILT_IN_PROVIDER_IDS = [
  "cloudflare",
  "github",
  "resend",
  "vercel",
  "netlify",
  "google-cloud",
  "npm",
] as const;

export type BuiltInProviderId = (typeof BUILT_IN_PROVIDER_IDS)[number];

export function isBuiltInProvider(id: string): id is BuiltInProviderId {
  return (BUILT_IN_PROVIDER_IDS as readonly string[]).includes(id);
}

/** IDs a topology may give the providers it declares. */
export const PROVIDER_ID_PATTERN = /^[a-z][a-z0-9-]{1,30}$/;

/** The two feed formats infrared can read, each read by its own connector. */
export type StatusFormat = "statuspage" | "google-cloud";

/** The company marks infrared draws for built-in providers. */
export type ProviderMark =
  "cloudflare" | "github" | "resend" | "vercel" | "netlify" | "googleCloud" | "npm";

export interface ProviderInfo {
  id: ProviderId;
  name: string;
  /** The status page people open, which is also where the feed lives. */
  host: string;
  feedUrl: string;
  format: StatusFormat;
  /** Responses larger than this are refused. Each is several times the feed's size in November 2026. */
  maxBytes: number;
  /**
   * Statuspage groups whose components are the provider's services. Components in other groups
   * (Cloudflare's data centres, grouped by region) aren't stored. Null: every component counts.
   */
  serviceGroups: string[] | null;
  /**
   * Statuspage groups whose components aren't stored, for a provider whose services are ungrouped:
   * Vercel's data centres, and groups that repeat another group's names. Empty for none.
   */
  ignoredGroups: string[];
  /** A built-in provider's mark, or null for a declared one, which shows a generic mark. */
  mark: ProviderMark | null;
  /** Data centres to show in node details, as codes such as "SYD". Empty for none. */
  locations: string[];
}

/** Built-in providers' feeds are fixed in code; a declared provider's comes from its URL. */
export const BUILT_IN_PROVIDERS: Record<
  BuiltInProviderId,
  Omit<ProviderInfo, "locations" | "mark"> & { mark: ProviderMark }
> = {
  cloudflare: {
    id: "cloudflare",
    name: "Cloudflare",
    host: "www.cloudflarestatus.com",
    feedUrl: "https://www.cloudflarestatus.com/api/v2/summary.json",
    format: "statuspage",
    maxBytes: 2_000_000,
    serviceGroups: ["Cloudflare Sites and Services"],
    ignoredGroups: [],
    mark: "cloudflare",
  },
  github: {
    id: "github",
    name: "GitHub",
    host: "www.githubstatus.com",
    feedUrl: "https://www.githubstatus.com/api/v2/summary.json",
    format: "statuspage",
    maxBytes: 500_000,
    serviceGroups: null,
    ignoredGroups: [],
    mark: "github",
  },
  resend: {
    id: "resend",
    name: "Resend",
    host: "resend-status.com",
    feedUrl: "https://resend-status.com/api/v2/summary.json",
    format: "statuspage",
    maxBytes: 500_000,
    serviceGroups: null,
    ignoredGroups: [],
    mark: "resend",
  },
  vercel: {
    id: "vercel",
    name: "Vercel",
    host: "www.vercel-status.com",
    feedUrl: "https://www.vercel-status.com/api/v2/summary.json",
    format: "statuspage",
    maxBytes: 500_000,
    serviceGroups: null,
    // CDN is its data centres. Secure Compute and v0 repeat "Builds" and "Dashboard".
    ignoredGroups: ["CDN", "Secure Compute", "v0"],
    mark: "vercel",
  },
  netlify: {
    id: "netlify",
    name: "Netlify",
    host: "www.netlifystatus.com",
    feedUrl: "https://www.netlifystatus.com/api/v2/summary.json",
    format: "statuspage",
    maxBytes: 500_000,
    serviceGroups: null,
    // Other companies' services Netlify depends on, such as GitHub's and npm's.
    ignoredGroups: ["Third-Party Services"],
    mark: "netlify",
  },
  "google-cloud": {
    id: "google-cloud",
    name: "Google Cloud",
    host: "status.cloud.google.com",
    feedUrl: "https://status.cloud.google.com/incidents.json",
    format: "google-cloud",
    maxBytes: 4_000_000,
    serviceGroups: null,
    ignoredGroups: [],
    mark: "googleCloud",
  },
  npm: {
    id: "npm",
    name: "npm",
    host: "status.npmjs.org",
    feedUrl: "https://status.npmjs.org/api/v2/summary.json",
    format: "statuspage",
    maxBytes: 500_000,
    serviceGroups: null,
    ignoredGroups: [],
    mark: "npm",
  },
};

/** A built-in provider as the compiled topology lists it, with the data centres to show. */
export function builtInProvider(
  id: BuiltInProviderId,
  locations: readonly string[] = [],
): ProviderInfo {
  const info = BUILT_IN_PROVIDERS[id];
  return {
    ...info,
    serviceGroups: info.serviceGroups === null ? null : [...info.serviceGroups],
    ignoredGroups: [...info.ignoredGroups],
    locations: [...locations],
  };
}

/** A declared provider's feed size cap: Statuspage summaries are rarely over a few hundred KB. */
export const DECLARED_PROVIDER_MAX_BYTES = 2_000_000;

/** Declared providers add one request each per read, so there's a limit. */
export const MAX_DECLARED_PROVIDERS = 10;

/** Providers by ID, for lookups. */
export type ProviderDirectory = ReadonlyMap<ProviderId, ProviderInfo>;

export function providerDirectory(providers: readonly ProviderInfo[]): ProviderDirectory {
  return new Map(providers.map((provider) => [provider.id, provider]));
}

/** What views show for a provider, so an unexpected ID still renders. */
export function providerLabel(
  directory: ProviderDirectory,
  id: ProviderId,
): Pick<ProviderInfo, "id" | "name" | "host" | "mark"> {
  const info = directory.get(id);
  return info === undefined
    ? { id, name: id, host: "", mark: null }
    : { id, name: info.name, host: info.host, mark: info.mark };
}

/**
 * A component's state, normalised from the provider's own words. "unknown" is never stored: it is
 * what infrared shows when the feed hasn't been read recently.
 */
export type ComponentState =
  "operational" | "degraded" | "partial_outage" | "major_outage" | "maintenance";

export type ShownComponentState = ComponentState | "unknown";

/** The words shown for each state, everywhere. */
export const COMPONENT_STATE_WORDS: Record<ShownComponentState, string> = {
  operational: "Operational",
  degraded: "Degraded",
  partial_outage: "Partial outage",
  major_outage: "Major outage",
  maintenance: "Maintenance",
  unknown: "Unknown",
};

const SEVERITY: Record<ShownComponentState, number> = {
  operational: 0,
  maintenance: 1,
  unknown: 2,
  degraded: 3,
  partial_outage: 4,
  major_outage: 5,
};

/** The worst of several states, or operational when there are none. */
export function worstState(states: readonly ShownComponentState[]): ShownComponentState {
  return states.reduce<ShownComponentState>(
    (worst, state) => (SEVERITY[state] > SEVERITY[worst] ? state : worst),
    "operational",
  );
}

export type ProviderEventKind = "incident" | "maintenance";

/** The provider's own impact rating. "none" is an incident the provider rated as no impact. */
export type ProviderImpact = "none" | "minor" | "major" | "critical" | "maintenance";

/** Five-minute reads, so a feed missing three reads in a row shows Unknown. */
export const PROVIDER_READ_INTERVAL_MINUTES = 5;
export const PROVIDER_READS_PER_DAY = (24 * 60) / PROVIDER_READ_INTERVAL_MINUTES;
export const FEED_STALE_AFTER_MS = 15 * 60_000;

/** Provider incidents and maintenance are kept as long as infrared's own availability history. */
export const PROVIDER_EVENT_RETENTION_DAYS = 90;

/** Why a feed couldn't be read, as recorded by infrared. */
export type FeedProblem = "timeout" | "network" | "http_status" | "too_large" | "invalid";

/** What infrared itself depends on, for the System page's Providers card. */
export interface InfraredDependency {
  provider: BuiltInProviderId;
  /** Component names exactly as the provider's feed spells them. */
  components: readonly string[];
  /** What infrared uses them for. */
  usedFor: string;
}

export const INFRARED_DEPENDENCIES: readonly InfraredDependency[] = [
  {
    provider: "cloudflare",
    components: ["Workers", "Workflows", "D1", "Workers KV", "Access"],
    usedFor: "the monitoring cycle, this dashboard and the status page",
  },
  {
    provider: "resend",
    components: ["Single Email", "Email Events"],
    usedFor: "alert emails and their delivery reports",
  },
  {
    provider: "github",
    components: ["Git Operations", "Webhooks"],
    usedFor: "infrared’s repository and the builds it triggers",
  },
];

/**
 * Which provider components a node depends on. For Google Cloud, components are products (such as
 * "Cloud Run") and `regions` narrows incidents to those locations, plus global ones.
 */
export interface ProviderMapping {
  provider: ProviderId;
  components: string[];
  regions: string[];
}

type Defaults = readonly ProviderMapping[];

/**
 * What each kind of node depends on by default, from its platform or pipeline. A node's
 * `providers` in the topology replaces these. Pipelines and platforms are listed apart, since
 * Vercel and Netlify are both.
 */
export const DEFAULT_PROVIDER_MAPPINGS = {
  repository: [
    { provider: "github", components: ["Git Operations", "Pull Requests"], regions: [] },
  ],
  pipelines: {
    "workers-builds": [
      { provider: "cloudflare", components: ["Workers Builds"], regions: [] },
      // Workers Builds is triggered from GitHub.
      { provider: "github", components: ["Webhooks", "Git Operations"], regions: [] },
    ],
    "github-actions": [{ provider: "github", components: ["Actions"], regions: [] }],
    // Google Cloud's status feed names its products this way.
    dataform: [{ provider: "google-cloud", components: ["Dataform"], regions: [] }],
    // Vercel and Netlify build from GitHub too, through its webhooks.
    vercel: [
      {
        provider: "vercel",
        components: ["Builds", "Git Integrations", "Deploy Hooks"],
        regions: [],
      },
      { provider: "github", components: ["Webhooks"], regions: [] },
    ],
    netlify: [
      { provider: "netlify", components: ["Build Pipeline"], regions: [] },
      { provider: "github", components: ["Webhooks"], regions: [] },
    ],
  },
  platforms: {
    "cloudflare-workers": [
      {
        provider: "cloudflare",
        components: ["Workers", "Workers Assets", "D1", "Workers KV"],
        regions: [],
      },
    ],
    "google-cloud-run": [{ provider: "google-cloud", components: ["Cloud Run"], regions: [] }],
    bigquery: [{ provider: "google-cloud", components: ["Google BigQuery"], regions: [] }],
    vercel: [
      {
        provider: "vercel",
        components: ["Functions", "Routing Middleware", "DNS", "Firewall"],
        regions: [],
      },
    ],
    netlify: [
      {
        provider: "netlify",
        components: [
          "Standard Edge Network",
          "Origin Servers",
          "Netlify Functions",
          "Edge Functions",
        ],
        regions: [],
      },
    ],
  },
} as const satisfies {
  repository: Defaults;
  pipelines: Record<Exclude<DeliveryPipeline, "other">, Defaults>;
  platforms: Record<Exclude<RuntimePlatform, "other">, Defaults>;
};

/** Providers whose feeds list data centres, which a topology can name to watch. */
export const PROVIDERS_WITH_LOCATIONS = ["cloudflare", "vercel"] as const;

/**
 * Whether a provider's component is the data centre `code` names: its name is the code, ends with
 * the code in parentheses, as Cloudflare's "Sydney, Australia - (SYD)", or starts with it, as
 * Vercel's "SYD1 - Sydney, Australia".
 */
export function isLocation(name: string, code: string): boolean {
  return name === code || name.endsWith(`(${code})`) || name.startsWith(`${code} - `);
}
