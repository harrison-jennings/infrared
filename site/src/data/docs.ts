// The documentation pages: each file in ../docs, what search engines show as its title and
// description, and the sidebar that orders them. docs/ is the one source; scripts/sync-content.ts
// copies it into the site at build time.
//
// A page's address is its path: docs/connectors/github.md is /docs/connectors/github/, and a
// folder's README.md is the folder's own address (docs/README.md is /docs/). Its folder is its
// sidebar group, and this table's order is the sidebar's order within each group.

interface DocsPage {
  /** What search engines show as the page's title; its heading stays its own. */
  searchTitle: string;
  /** What search engines and link previews show. */
  description: string;
  /** The sidebar's label, when it isn't the page's own "# Title". */
  label?: string;
}

export const DOCS: Readonly<Record<string, DocsPage>> = {
  "README.md": {
    searchTitle: "infrared documentation: self-hosted stack monitoring on Cloudflare | infrared",
    description:
      "The documentation for infrared, open-source stack monitoring in your own Cloudflare account: installing it, the guides, the connectors and the reference.",
    label: "Overview",
  },
  "install.md": {
    searchTitle: "Install infrared: self-hosted stack monitoring on Cloudflare | infrared",
    description:
      "Set up infrared in your own Cloudflare account: a private dashboard behind Access, checks every minute, alert email through Resend and an optional public status page.",
    label: "Install",
  },
  "install-with-an-agent.md": {
    searchTitle: "Install infrared with a coding agent | infrared",
    description:
      "Install infrared with Claude Code, Codex or another coding agent: a runbook it follows step by step, checking each one, while you sign in and type the secrets.",
    label: "Install with an agent",
  },
  "what-runs.md": {
    searchTitle:
      "What runs in your account: infrared's Workers and its cycle every minute | infrared",
    description:
      "How infrared runs in your own Cloudflare account: two Workers and a D1 database, a check of every monitor each minute, incidents, alert email, and the context around them.",
  },
  "costs.md": {
    searchTitle: "Cost and usage on Cloudflare Workers Paid | infrared",
    description:
      "Why infrared needs Cloudflare Workers Paid, what it uses of Workflows, D1 and KV, and how its usage stays bounded.",
    label: "Costs",
  },
  "faq.md": {
    searchTitle: "Questions about infrared: cost, checks and privacy | infrared",
    description:
      "Answers to common questions about infrared: what it costs, what it can check, who can see the dashboard, and what it sends anywhere.",
    label: "FAQ",
  },
  "connectors/README.md": {
    searchTitle: "Connectors: what infrared reads | infrared",
    description:
      "What each infrared connector reads, from GitHub and Cloudflare to domains, certificates and marketplace listings, and what each needs to set up.",
    label: "All connectors",
  },
  "connectors/github.md": {
    searchTitle: "GitHub connector: CI, deploys and pull requests | infrared",
    description:
      "Set up infrared's read-only GitHub App to show commits, workflow runs, Workers Builds and pull request previews on the map.",
    label: "GitHub",
  },
  "connectors/vercel.md": {
    searchTitle: "Vercel: deploys and previews through GitHub | infrared",
    description:
      "Show Vercel builds, production deploys and pull request previews in infrared, read through its GitHub App with no Vercel token.",
    label: "Vercel",
  },
  "connectors/cloudflare.md": {
    searchTitle: "Cloudflare connector: Worker deployments | infrared",
    description:
      "Give infrared a read-only Cloudflare token to show each Worker's deployments, bindings and cron schedules.",
    label: "Cloudflare",
  },
  "connectors/alert-email.md": {
    searchTitle: "Alert email through Resend | infrared",
    description:
      "infrared's alert email through Resend: recipients and their labels, delivery events, and what to check when an alert doesn't arrive.",
  },
  "connectors/domains.md": {
    searchTitle: "Domains connector: DNS and registration | infrared",
    description:
      "How infrared reads your domains' DNS and registration with no credentials, and warns before a domain lapses.",
    label: "Domains",
  },
  "connectors/certificates.md": {
    searchTitle: "Certificates connector: Certificate Transparency | infrared",
    description:
      "How infrared reads each monitored host's certificates from Cert Spotter, and when to add an SSLMate API key.",
    label: "Certificates",
  },
  "connectors/listings.md": {
    searchTitle: "Listings connector: VS Code Marketplace, Open VSX and npm | infrared",
    description:
      "How infrared reads a listing's live version on the VS Code Marketplace, Open VSX and npm, and compares it with GitHub releases.",
    label: "Listings",
  },
  "using/dashboard.md": {
    searchTitle: "Getting around infrared's dashboard | infrared",
    description:
      "infrared's dashboard: its pages, the header, the banners about infrared's own state, panels, times, and keyboard and small-screen use.",
    label: "Getting around",
  },
  "using/control-room.md": {
    searchTitle: "The Control Room: the verdict, incidents and the map | infrared",
    description:
      "Using infrared's Control Room: how everything is now, open incidents, the map of each project, providers, search, and the node, commit and heartbeat panels.",
  },
  "using/projects.md": {
    searchTitle: "Project pages: figures, activity and history | infrared",
    description:
      "A project's page in infrared: availability, deploys, incidents, commit to live and releases over 7 to 90 days, its activity, current state and history.",
  },
  "using/monitors.md": {
    searchTitle: "Monitors, heartbeats and domains | infrared",
    description:
      "Using infrared's Monitors page and a monitor's page: availability, response times and checks, heartbeats, domains, Check again now, exports and the printable summary.",
  },
  "using/incidents.md": {
    searchTitle: "Incidents: what failed, what changed and where to look | infrared",
    description:
      "Using infrared's Incidents page and an incident's page: the figures and filters, Where to look, checks and emails, and public updates and internal notes.",
  },
  "using/maintenance.md": {
    searchTitle: "Maintenance windows: planned work without alerts | infrared",
    description:
      "Scheduling maintenance in infrared: what a window covers, how long it lasts, what shows on the status page, and extending, ending, editing and cancelling windows.",
    label: "Maintenance windows",
  },
  "using/system.md": {
    searchTitle: "The System page: infrared's own health | infrared",
    description:
      "infrared's System page: whether cycles run on schedule, the connectors and reporters, alert email and the failure drill, and usage against what Workers Paid includes.",
    label: "The System page",
  },
  "using/status-page.md": {
    searchTitle: "The public status page, as your users see it | infrared",
    description:
      "What visitors see on infrared's public status page: what's happening now, each service's last 90 days, planned maintenance, past incidents, and times in their own zone.",
    label: "The public status page",
  },
  "guides/topology.md": {
    searchTitle: "Topology configuration: projects, nodes and monitors | infrared",
    description:
      "Describe what infrared watches in topology.yml: projects, their repositories, builds, runtimes and addresses, the monitors that check them, and how they connect.",
  },
  "guides/reporting.md": {
    searchTitle: "Report runs, versions and heartbeats from your jobs | infrared",
    description:
      "Send infrared signed reports from scheduled jobs, CI and deploy scripts: heartbeats, runs and the versions you deploy.",
    label: "Reporting",
  },
  "guides/status-page.md": {
    searchTitle: "The public status page | infrared",
    description:
      "infrared's public status page: a separate Worker that shows the monitors you choose, and what to check when it says it's out of date.",
  },
  "guides/running.md": {
    searchTitle: "Running infrared: kill switch, watchdog and rollback | infrared",
    description:
      "Running an infrared install day to day: turning monitoring off and on, the watchdog, rollback, the failure drill and checking its own health.",
  },
  "guides/troubleshooting.md": {
    searchTitle: "Troubleshooting infrared | infrared",
    description:
      "What to check when infrared isn't checking, a check fails but the site works, an alert doesn't arrive, a deploy fails or a connector stops reading.",
  },
  "guides/updating.md": {
    searchTitle: "Updating infrared | infrared",
    description:
      "How an infrared install takes each new release: a Dependabot pull request, its upgrading notes, and a deploy that applies migrations first.",
  },
  "guides/removing.md": {
    searchTitle: "Removing infrared | infrared",
    description:
      "Take an infrared install down: what teardown deletes, and the Access applications and policies to remove afterwards.",
  },
  "reference/cli.md": {
    searchTitle: "The infrared command: setup, deploy, doctor and more | infrared",
    description:
      "Every infrared command, from starting an install to setup, deploy, Previews, doctor and teardown, and what each one changes.",
  },
  "reference/topology.md": {
    searchTitle: "Topology reference: every field of topology.yml | infrared",
    description:
      "Every field of an infrared topology.yml, from its schema: projects and their nodes, monitors and assertions, heartbeats, domains, providers and the status page.",
    label: "Topology",
  },
  "reference/infrared-jsonc.md": {
    searchTitle: "infrared.jsonc reference: an install's settings | infrared",
    description:
      "Every field of infrared.jsonc, from its schema: the install's name, its dashboard and status page domains, alert email, Access and resource IDs.",
    label: "infrared.jsonc",
  },
  "reference/report-api.md": {
    searchTitle: "The report API: signed runs, versions and heartbeats | infrared",
    description:
      "The format of an infrared report: its signature, the fields of runs, versions and heartbeats, the answers and the rate limits.",
  },
  "reference/limits.md": {
    searchTitle: "Limits: monitors, alerts, reports and retention | infrared",
    description:
      "Every fixed limit in infrared: monitors and checks, the topology, alert email, reports, connectors and how long history is kept.",
  },
  "reference/permissions.md": {
    searchTitle: "Permissions: every credential and what it allows | infrared",
    description:
      "Everything infrared can do in another system, who holds the access and why: Cloudflare, Access, Resend, the GitHub App and report keys.",
  },
  "reference/security.md": {
    searchTitle: "Security: threats, boundaries and credentials | infrared",
    description:
      "What infrared protects, who it defends against, the threats and what stops them, and what's left to you.",
  },
};

/** A page's place under /docs/, without slashes: "" for docs/README.md, "connectors/github". */
export function docsPath(file: string): string {
  return file.replace(/(^|\/)README\.md$/, "").replace(/\.md$/, "");
}

/** A page's address: /docs/, /docs/connectors/, /docs/connectors/github/. */
export function docsAddress(file: string): string {
  const path = docsPath(file);
  return path === "" ? "/docs/" : `/docs/${path}/`;
}

/** Each folder's sidebar group, in the sidebar's order. */
const GROUPS: readonly { folder: string; label: string }[] = [
  { folder: "", label: "Start" },
  { folder: "using", label: "Using infrared" },
  { folder: "guides", label: "Guides" },
  { folder: "connectors", label: "Connectors" },
  { folder: "reference", label: "Reference" },
  { folder: "project", label: "Project" },
];

function folderOf(file: string): string {
  const at = file.lastIndexOf("/");
  return at === -1 ? "" : file.slice(0, at);
}

for (const file of Object.keys(DOCS)) {
  if (!GROUPS.some((group) => group.folder === folderOf(file))) {
    throw new Error(`docs/${file} is in a folder the sidebar has no group for.`);
  }
}

// The docs sidebar: each group's pages in DOCS order. Labels are each page's own "# Title" unless
// DOCS gives one. Project holds the changelog, which isn't under docs/.
export const SIDEBAR = GROUPS.map(({ folder, label }) => ({
  label,
  items: [
    ...(folder === "project" ? [{ label: "Changelog", link: "/changelog/" }] : []),
    ...Object.entries(DOCS)
      .filter(([file]) => folderOf(file) === folder)
      .map(([file, page]) => {
        const path = docsPath(file);
        const slug = path === "" ? "docs" : `docs/${path}`;
        return page.label === undefined ? { slug } : { slug, label: page.label };
      }),
  ],
}));
