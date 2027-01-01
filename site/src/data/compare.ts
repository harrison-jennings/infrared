// The comparison pages (/compare/ and /compare/<product>/): one table, the same rows on every page,
// with infrared's column filled once. What's said about another product comes from its own site or
// repository, read on the date each page shows; a dash means it isn't among the features listed there.

export const CHECKED_ON = "29 December 2026";

/** A row that isn't among a product's features on its own pages. */
export const NOT_LISTED = "—";

export interface Row {
  key: RowKey;
  label: string;
  infrared: string;
}

export interface RowGroup {
  heading: string;
  rows: readonly Row[];
}

export type RowKey =
  | "map"
  | "delivery"
  | "releases"
  | "previews"
  | "incidents"
  | "providers"
  | "heartbeats"
  | "domains"
  | "certificates"
  | "code"
  | "frequency"
  | "from"
  | "types"
  | "monitors"
  | "alerts"
  | "onCall"
  | "statusPage"
  | "maintenance"
  | "where"
  | "upkeep"
  | "price"
  | "licence";

/**
 * Across the stack first, where infrared does what the others don't; then checks and alerts, where
 * they do more; then what it takes to run.
 */
export const GROUPS: readonly RowGroup[] = [
  {
    heading: "Across your stack",
    rows: [
      {
        key: "map",
        label: "Map of your stack",
        infrared: "One live map, from commit to live address",
      },
      {
        key: "delivery",
        label: "CI and deploys",
        infrared:
          "GitHub Actions, Workers Builds, Vercel and Worker deployments; Netlify coming soon",
      },
      {
        key: "releases",
        label: "Releases",
        infrared: "GitHub releases, and the live VS Code Marketplace, Open VSX and npm versions",
      },
      { key: "previews", label: "Pull request previews", infrared: "Read from GitHub" },
      {
        key: "incidents",
        label: "What changed during an incident",
        infrared: "Deploys on the failing path, what each runtime served, and provider incidents",
      },
      {
        key: "providers",
        label: "Provider status",
        infrared:
          "Cloudflare, GitHub, Vercel, Netlify, Resend, Google Cloud, npm and any Statuspage feed, on the nodes they affect",
      },
      {
        key: "heartbeats",
        label: "Scheduled jobs",
        infrared: "Signed heartbeats, on the node they run on",
      },
      {
        key: "domains",
        label: "Domains",
        infrared: "Expiry warnings 30 days ahead, and name server and DNSSEC changes, by email",
      },
      {
        key: "certificates",
        label: "Certificates",
        infrared: "Read from Certificate Transparency, with expiry warnings by email",
      },
      {
        key: "code",
        label: "Set up as code",
        infrared: "topology.yml in your repository, reviewed in pull requests",
      },
    ],
  },
  {
    heading: "Checks and alerts",
    rows: [
      { key: "frequency", label: "Fastest checks", infrared: "Every minute" },
      { key: "from", label: "Checks from", infrared: "One place, on Cloudflare's network" },
      { key: "types", label: "Check types", infrared: "HTTP(S), with an optional content check" },
      { key: "monitors", label: "Monitors", infrared: "Up to 24" },
      { key: "alerts", label: "Alerts", infrared: "Email, through Resend" },
      { key: "onCall", label: "On-call schedules", infrared: NOT_LISTED },
      { key: "statusPage", label: "Status page", infrared: "One public page, as its own Worker" },
      { key: "maintenance", label: "Maintenance windows", infrared: "Yes" },
    ],
  },
  {
    heading: "Running it",
    rows: [
      { key: "where", label: "Where it runs", infrared: "Your Cloudflare account, as two Workers" },
      { key: "upkeep", label: "What you look after", infrared: "No server or database" },
      {
        key: "price",
        label: "Price",
        infrared: "Cloudflare Workers Paid, US$5 a month, usually nothing more",
      },
      { key: "licence", label: "Licence", infrared: "MIT" },
    ],
  },
];

export interface Section {
  heading: string;
  paragraphs: readonly string[];
}

export interface Product {
  slug: string;
  name: string;
  /** The page's title, for search results and link previews. */
  title: string;
  description: string;
  /** One line for its card on /compare/. */
  card: string;
  /** Two sentences under the heading. */
  summary: string;
  chooseInfrared: readonly string[];
  chooseThem: readonly string[];
  /** Sections after the choices, such as what running both showed. */
  sections: readonly Section[];
  cells: Readonly<Record<RowKey, string>>;
  sources: readonly (readonly [label: string, url: string])[];
}

const FREE_SOFTWARE = "Free to use; you pay for the server";

export const PRODUCTS: readonly Product[] = [
  {
    slug: "better-stack",
    name: "Better Stack",
    title: "infrared vs Better Stack: stack monitoring or hosted uptime | infrared",
    description:
      "Better Stack checks your sites from many places and pages your team. infrared shows the whole path from commit to live, in your own Cloudflare account. From two weeks running both.",
    card: "Hosted uptime checks, on-call and status pages.",
    summary:
      "Better Stack watches whether your sites answer, from several places at once, and pages whoever is on call. infrared also shows what's on their path: the CI, the deploy that just ran, the provider incident and the job that didn't report, on one map in your own Cloudflare account.",
    chooseInfrared: [
      "Your stack runs on Cloudflare and GitHub, and you want to see it whole: commits, CI, deploys, runtimes, releases and scheduled jobs beside the checks.",
      "You want an incident to show what changed on its path while it was failing.",
      "You'd rather keep your monitoring and its data in your own account.",
    ],
    chooseThem: [
      "You need checks from outside Cloudflare, confirmed from several regions.",
      "You need on-call schedules, escalation, or SMS and phone alerts.",
      "Your status page needs email subscribers, or you need more than 24 monitors.",
    ],
    sections: [
      {
        heading: "From running both",
        paragraphs: [
          "infrared and Better Stack's free plan watched the same sites from 28 November to 13 December 2026. In a 10-minute test outage, infrared recorded 10 minutes. Better Stack, checking every 3 minutes, recorded 8.",
          "infrared's incident and its status page update closed themselves when the site recovered. Better Stack's status report needed resolving by hand. Both handled a maintenance window correctly.",
          "Better Stack confirms an outage from at least three locations. infrared checks from one place, so an outage of Cloudflare's own network can hide from it.",
        ],
      },
      {
        heading: "Use them together",
        paragraphs: [
          "They work well side by side. Better Stack can watch infrared's status page and health endpoint from outside Cloudflare, so you hear about it if infrared itself stops. infrared's own production does this.",
        ],
      },
    ],
    cells: {
      map: NOT_LISTED,
      delivery: NOT_LISTED,
      releases: NOT_LISTED,
      previews: NOT_LISTED,
      incidents: NOT_LISTED,
      providers: "Rows on a status page, from a list of vendors, without alerts",
      heartbeats: "Heartbeat monitors",
      domains: "Expiry alerts on paid plans",
      certificates: "Expiry alerts on paid plans",
      code: "Terraform and a REST API",
      frequency: "Every 30 seconds on paid plans, every 3 minutes on the free plan",
      from: "At least 4 locations per monitor; an incident needs 3 to fail",
      types: "HTTP, keyword, SSL, heartbeat and Playwright",
      monitors: "10 on the free plan, more on paid plans",
      alerts: "Email and Slack on the free plan; phone, SMS, push, Teams and webhooks",
      onCall: "Yes, with a Responder licence (US$29 a month each, billed yearly)",
      statusPage: "One on the free plan, with email subscribers",
      maintenance: "Yes",
      where: "Hosted by Better Stack",
      upkeep: "Nothing",
      price: "Free plan; paid plans by monitors and responder licences",
      licence: "Hosted service",
    },
    sources: [
      ["Pricing", "https://betterstack.com/uptime/pricing"],
      ["Uptime", "https://betterstack.com/uptime"],
      ["Check frequency", "https://betterstack.com/docs/uptime/check-frequency/"],
      ["Locations and regions", "https://betterstack.com/docs/uptime/locations-and-regions/"],
      ["Heartbeat monitors", "https://betterstack.com/docs/uptime/cron-and-heartbeat-monitor/"],
      ["Domain expiration", "https://betterstack.com/docs/uptime/domain-expiration-monitoring/"],
      ["SSL certificates", "https://betterstack.com/docs/uptime/ssl-certificate-monitor/"],
      [
        "Third-party services",
        "https://betterstack.com/docs/uptime/status-pages/working-with-status-pages/third-party-services/",
      ],
    ],
  },
  {
    slug: "uptime-kuma",
    name: "Uptime Kuma",
    title: "infrared vs Uptime Kuma: stack monitoring with no server | infrared",
    description:
      "Uptime Kuma is a monitor you run on your own server. infrared runs on Cloudflare Workers and shows your whole stack, from commit to live. What each watches, and when to choose which.",
    card: "Self-hosted uptime checks, on your own server.",
    summary:
      "Uptime Kuma is a popular open-source monitor you run on your own server, with many check types and notification services. infrared needs no server: it runs in your Cloudflare account and shows your whole stack, from commit to live address, with the end checked every minute.",
    chooseInfrared: [
      "You'd rather not run a server, and your sites run on Cloudflare and GitHub.",
      "You want deploys, builds, releases and scheduled jobs on the same map as the checks.",
      "You want provider incidents and domain renewals in the same place.",
    ],
    chooseThem: [
      "You have a server or home lab, and want checks inside your own network: ping, TCP, DNS or Docker.",
      "You want alerts in Telegram, Discord, Slack or one of its many other services.",
      "You need checks more often than once a minute, or more than 24 monitors.",
    ],
    sections: [],
    cells: {
      map: NOT_LISTED,
      delivery: NOT_LISTED,
      releases: NOT_LISTED,
      previews: NOT_LISTED,
      incidents: NOT_LISTED,
      providers: NOT_LISTED,
      heartbeats: "Push monitors",
      domains: NOT_LISTED,
      certificates: "Certificate details",
      code: NOT_LISTED,
      frequency: "Every 20 seconds",
      from: "Where you install it",
      types:
        "HTTP(S), keyword, JSON query, TCP, WebSocket, ping, DNS, push, Steam game servers and Docker containers",
      monitors: "No limit stated",
      alerts: "Telegram, Discord, Slack, email and 90+ other services",
      onCall: NOT_LISTED,
      statusPage: "Several, on your own domains",
      maintenance: "Yes",
      where: "Your server, in Docker or on Node.js",
      upkeep: "A server, and its SQLite database",
      price: FREE_SOFTWARE,
      licence: "MIT",
    },
    sources: [
      ["README", "https://github.com/louislam/uptime-kuma"],
      ["Licence", "https://github.com/louislam/uptime-kuma/blob/master/LICENSE"],
      [
        "How to install",
        "https://github.com/louislam/uptime-kuma/wiki/%F0%9F%94%A7-How-to-Install",
      ],
      ["Status pages", "https://github.com/louislam/uptime-kuma/wiki/Status-Page"],
      ["Maintenance", "https://github.com/louislam/uptime-kuma/wiki/Maintenance"],
    ],
  },
  {
    slug: "checkmate",
    name: "Checkmate",
    title: "infrared vs Checkmate: stack monitoring or server monitoring | infrared",
    description:
      "Checkmate monitors uptime and hardware from your own server. infrared runs on Cloudflare Workers and shows deploys, releases and scheduled jobs beside the checks. What each does best.",
    card: "Self-hosted uptime and hardware monitoring.",
    summary:
      "Checkmate, from BlueWave Labs, is open-source monitoring you host with Docker and MongoDB. It covers uptime, page speed and, with its Capture agent, server CPU, memory and disk. infrared needs no server and follows your code from commit to live address.",
    chooseInfrared: [
      "Your stack is serverless on Cloudflare, and you'd rather not run anything yourself.",
      "You want deploys, releases, heartbeats, domains and checks on one map.",
      "You want a warning before a domain or certificate expires, not only when it fails.",
    ],
    chooseThem: [
      "You run your own servers and want hardware metrics from them.",
      "You want page speed, port, gRPC, Docker or game server checks.",
      "You want alerts in Slack, Discord, Teams, PagerDuty or webhooks, or checks from several regions.",
    ],
    sections: [],
    cells: {
      map: NOT_LISTED,
      delivery: NOT_LISTED,
      releases: NOT_LISTED,
      previews: NOT_LISTED,
      incidents: NOT_LISTED,
      providers: NOT_LISTED,
      heartbeats: "Heartbeat monitors",
      domains: "Expiry date shown, without warnings",
      certificates: "Expiry date shown; alerts when a certificate fails",
      code: NOT_LISTED,
      frequency: "Every 15 seconds",
      from: "Its server, plus six regions for HTTP and ping checks",
      types:
        "HTTP, ping, port, DNS, gRPC, WebSocket, SSL, Docker, game servers, heartbeat, PageSpeed and hardware",
      monitors: "No limit stated",
      alerts: "Email, Slack, Discord, Teams, Telegram, PagerDuty, Twilio SMS, webhooks and more",
      onCall: NOT_LISTED,
      statusPage: "Yes",
      maintenance: "Yes",
      where: "Your server, with Docker Compose",
      upkeep: "A server, and MongoDB",
      price: FREE_SOFTWARE,
      licence: "AGPL-3.0",
    },
    sources: [
      ["README", "https://github.com/bluewave-labs/Checkmate"],
      ["Licence", "https://github.com/bluewave-labs/Checkmate/blob/develop/LICENSE"],
      ["Docs", "https://checkmate.so/docs/"],
      ["Installation", "https://checkmate.so/docs/getting-started/installation"],
      ["Domain expiry", "https://checkmate.so/docs/uptime-monitoring/domain-expiry"],
      ["SSL/TLS monitoring", "https://checkmate.so/docs/uptime-monitoring/ssl-tls-monitoring"],
      ["Geo checks", "https://checkmate.so/docs/uptime-monitoring/distributed-monitoring"],
    ],
  },
];

/** The /compare/ page's lead and the tools infrared brings together. */
export const COMPARE = {
  title: "Compare infrared: stack monitoring, not just uptime | infrared",
  description:
    "Uptime monitors check the end of the path. infrared shows the whole path, from commit to live, and checks the end every minute. How it compares with Better Stack, Uptime Kuma and Checkmate.",
  lead: "Uptime monitors check the end of the path: whether your site answers. infrared shows the whole path, from commit to live address, and checks the end every minute. Here's how it compares, and when something else fits better.",
  /** What watching a small stack takes without it. */
  without: [
    "An uptime monitor for the sites",
    "The Actions tab for CI and releases",
    "The Cloudflare dashboard for what each Worker serves",
    "Status pages for every provider you depend on",
    "Registrar reminders for domain renewals",
    "A cron monitor for the nightly jobs",
  ],
} as const;
