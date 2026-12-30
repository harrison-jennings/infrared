import type { ErrorObject } from "ajv";
import Ajv2020 from "ajv/dist/2020.js";
import schema from "../../config/infrared.schema.json" with { type: "json" };
import { statusWorkerName, workflowNames } from "../../src/shared/names.ts";
import { parseJsonc } from "./jsonc.ts";

/** One install's own values (config/infrared.schema.json). */
export interface InstallConfig {
  name: string;
  dashboard: { domain: string; displayName?: string };
  statusPage: { domain: string };
  alerts: { from: string };
  access: { teamDomain: string; aud: string; previewAud?: string };
  /** Defaults to true (config/infrared.schema.json). */
  updateCheck?: boolean;
  production: Resources;
  previews: Resources;
}

interface Resources {
  database: { name: string; id: string };
  statusKv: string;
}

export class InstallConfigError extends Error {
  readonly problems: string[];

  constructor(problems: string[]) {
    super(`Invalid install settings:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`);
    this.name = "InstallConfigError";
    this.problems = problems;
  }
}

const validate = new Ajv2020({ allErrors: true, strict: true }).compile<InstallConfig>(schema);

/** Parses and validates an install's settings file. */
export function parseInstallConfig(text: string): InstallConfig {
  let value: unknown;
  try {
    value = parseJsonc(text);
  } catch (error) {
    throw new InstallConfigError([`not valid JSONC: ${(error as Error).message}`]);
  }
  if (!validate(value)) throw new InstallConfigError((validate.errors ?? []).map(formatError));
  if (value.production.database.id === value.previews.database.id) {
    throw new InstallConfigError(["/previews/database: must not be the production database"]);
  }
  if (value.production.statusKv === value.previews.statusKv) {
    throw new InstallConfigError(["/previews/statusKv: must not be the production namespace"]);
  }
  if (value.dashboard.domain === value.statusPage.domain) {
    throw new InstallConfigError(["/statusPage/domain: must differ from the dashboard's"]);
  }
  return value;
}

function formatError(error: ErrorObject): string {
  const path = error.instancePath === "" ? "(root)" : error.instancePath;
  const params = error.params as Record<string, unknown>;
  if (error.keyword === "additionalProperties") {
    return `${path}: unknown property "${String(params.additionalProperty)}"`;
  }
  return `${path}: ${error.message ?? "is invalid"}`;
}

/**
 * Where the generated files go and what they point at.
 * - `repository`: this repository, where Vite builds the Worker and web app from source.
 * - `package`: an install's own repository, which bundles the published Worker from
 *   node_modules/getinfrared with Wrangler and serves the assets `infrared build` assembles in
 *   .infrared/. The compiled topology is .infrared/topology.json, wired in through Wrangler's
 *   `alias`.
 */
export interface Layout {
  /** The comment at the top of each generated file. */
  header: string;
  workerConfig: string;
  statusConfig: string;
  previewMigrationsConfig: string;
  /** Each config file's path back to the install's root, for its relative paths. */
  toRoot: { worker: string; status: string; previewMigrations: string };
  workerMain: string;
  statusMain: string;
  statusAssets: string;
  migrations: string;
  /** Prebuilt web assets, when Vite doesn't provide them. */
  webAssets?: string;
  /** The compiled topology, when the Worker isn't built by Vite (which aliases it itself). */
  topology?: string;
}

export const REPOSITORY_LAYOUT: Layout = {
  header:
    "// Generated from infrared.jsonc by npm run configure: edit that file instead, then run\n" +
    "// npm run configure. Not committed.\n",
  workerConfig: "wrangler.jsonc",
  statusConfig: "status/wrangler.jsonc",
  previewMigrationsConfig: "wrangler.preview-migrations.jsonc",
  toRoot: { worker: "./", status: "../", previewMigrations: "./" },
  workerMain: "src/worker/index.ts",
  statusMain: "status/src/index.ts",
  statusAssets: "status/public",
  migrations: "migrations",
};

/**
 * The layout of an install's own repository, with the package at `pkg` (relative to the install's
 * root; node_modules/getinfrared unless the package manager put it elsewhere). `infrared build`
 * assembles the assets into .infrared/ so the install's icons sit beside the package's files.
 */
export function packageLayout(pkg = "node_modules/getinfrared"): Required<Layout> {
  return {
    header:
      "// Generated from infrared.jsonc by infrared build: edit that file instead. Not committed.\n",
    workerConfig: "wrangler.jsonc",
    statusConfig: ".infrared/status.wrangler.jsonc",
    previewMigrationsConfig: ".infrared/preview-migrations.wrangler.jsonc",
    toRoot: { worker: "./", status: "../", previewMigrations: "../" },
    workerMain: `${pkg}/worker/index.js`,
    statusMain: `${pkg}/status/index.js`,
    statusAssets: ".infrared/status-assets",
    migrations: `${pkg}/migrations`,
    webAssets: ".infrared/web",
    topology: ".infrared/topology.json",
  };
}

export const PACKAGE_LAYOUT = packageLayout();

/** The files `npm run configure` writes, by path, relative to the install's root. */
export function renderConfigs(
  install: InstallConfig,
  layout: Layout = REPOSITORY_LAYOUT,
): Record<string, string> {
  return {
    [layout.workerConfig]: renderWorkerConfig(install, layout),
    [layout.previewMigrationsConfig]: renderPreviewMigrationsConfig(install, layout),
    [layout.statusConfig]: renderStatusConfig(install, layout),
  };
}

const j = (value: unknown) => JSON.stringify(value);

function vars(install: InstallConfig, environment: "production" | "preview"): string {
  const preview = environment === "preview";
  return `{
    // Alert sender, on a domain verified with Resend. Not secret.
    "ALERT_FROM": ${j(install.alerts.from)},
    // Origin used for incident links in alert emails.
    "DASHBOARD_ORIGIN": ${j(`https://${install.dashboard.domain}`)},
    // This Worker's name, which also names its Workflows: the System page links to them.
    "WORKER_NAME": ${j(install.name)},
    // Shown in the interface: "production" here, "preview" in Previews. Requests to localhost report
    // "development".
    "ENVIRONMENT": ${j(environment)},
    // The name the Control Room greets. Empty for a greeting without a name.
    "DISPLAY_NAME": ${j(install.dashboard.displayName ?? "")},
    // "off" stops the daily look at npm for a newer release (src/worker/maintenance/updates.ts).
    "UPDATE_CHECK": ${j(install.updateCheck === false ? "off" : "on")},
    // Cloudflare Access team domain and the audience tag of the Access application in front of this
    // address. Neither is secret; the Worker uses them to verify the Access JWT on API requests.
    "ACCESS_TEAM_DOMAIN": ${j(install.access.teamDomain)},
    // Empty until access.previewAud is set, so Previews refuse every request (src/worker/access.ts).
    "ACCESS_AUD": ${j(preview ? (install.access.previewAud ?? "") : install.access.aud)},
    // The Access application Cloudflare created for Previews, which also covers each version's
    // workers.dev address. Accepted only on workers.dev addresses (src/worker/access.ts).
    "ACCESS_PREVIEW_AUD": ${j(install.access.previewAud ?? "")},
  }`;
}

function workflow(
  name: string,
  binding: string,
  className: string,
  schedule: string,
  comment: string,
): string {
  return `    {
      // ${comment}
      "name": ${j(name)},
      "binding": ${j(binding)},
      "class_name": ${j(className)},
      "schedules": [${j(schedule)}],
      // D1 holds operational history; Workflow instance state is kept only briefly.
      "default_retention": {
        "success_retention": "1 day",
        "error_retention": "3 days",
      },
    }`;
}

export function renderWorkerConfig(
  install: InstallConfig,
  layout: Layout = REPOSITORY_LAYOUT,
): string {
  const names = workflowNames(install.name);
  const root = layout.toRoot.worker;
  const alias =
    layout.topology === undefined
      ? ""
      : `
  // The Worker reads the install's compiled topology as "@getinfrared/topology".
  "alias": { "@getinfrared/topology": ${j(root + layout.topology)} },`;
  return `${layout.header}{
  "$schema": ${j(`${root}node_modules/wrangler/config-schema.json`)},
  "name": ${j(install.name)},
  "main": ${j(root + layout.workerMain)},${alias}
  "compatibility_date": "2026-11-21",
  // Monitored sites may share infrared's zone. Without this flag, same-zone fetch() bypasses Workers
  // on routes and Cloudflare security settings; with it, checks travel the public path a visitor's
  // request would.
  "compatibility_flags": ["global_fetch_strictly_public"],
  // The dashboard is private. Production traffic arrives only through the Access-protected custom
  // domain; the production workers.dev route stays disabled.
  "workers_dev": false,
  "routes": [{ "pattern": ${j(install.dashboard.domain)}, "custom_domain": true }],
  // Pull request Previews are served on workers.dev and protected by Worker-level Access.
  "preview_urls": true,
  "assets": {${layout.webAssets === undefined ? "" : `\n    "directory": ${j(root + layout.webAssets)},`}
    "not_found_handling": "single-page-application",
    "run_worker_first": ["/api/*", "/hooks/*"],
  },
  "d1_databases": [
    {
      "binding": "DB",
      "database_name": ${j(install.production.database.name)},
      "database_id": ${j(install.production.database.id)},
      "migrations_dir": ${j(root + layout.migrations)},
    },
  ],
  // The public status snapshot, written by each cycle and read only by the status Worker
  // (status/wrangler.jsonc). Previews run no cycles, so they have no binding.
  "kv_namespaces": [
    {
      "binding": "STATUS_KV",
      "id": ${j(install.production.statusKv)},
    },
  ],
  // Each Workflow is created directly on its schedule by its binding: no top-level Cron Trigger.
  "workflows": [
${workflow(names.monitorCycle, "MONITOR_CYCLE", "MonitorCycle", "* * * * *", "The monitoring cycle, one instance a minute.")},
${workflow(names.providerStatus, "PROVIDER_STATUS", "ProviderStatus", "*/5 * * * *", "Provider status from public feeds, every 5 minutes, apart from monitoring.")},
${workflow(names.githubReconcile, "GITHUB_RECONCILE", "GitHubReconcile", "*/15 * * * *", "The GitHub connector's reconcile, every 15 minutes: fills what webhooks missed and runs the credential guard. Does nothing until the GitHub App is set up.")},
${workflow(names.cloudflareRead, "CLOUDFLARE_READ", "CloudflareRead", "*/15 * * * *", "The Cloudflare connector's read, every 15 minutes and for one Worker after each deploy. Does nothing until CLOUDFLARE_API_TOKEN is set.")},
  ],
  "vars": ${vars(install, "production")},
  // Signed reports (/hooks/events/{reporter}): at most 60 a minute per reporter. Approximate, and
  // counted per Cloudflare location, which is enough against a looping script; each reporter's
  // daily cap is counted exactly in D1.
  "ratelimits": [
    {
      "name": "REPORT_LIMITER",
      "namespace_id": "1001",
      "simple": { "limit": 60, "period": 60 },
    },
  ],
  // Exposes the deployed version's ID and tag for the System view.
  "version_metadata": {
    "binding": "CF_VERSION_METADATA",
  },
  "secrets": {
    // MONITORING_ENABLED: "true" enables scheduled checks; any other value disables them. Stored as a
    // secret so it can be changed without redeploying and is never overwritten by a deploy.
    // RESEND_API_KEY: Resend API key with sending access only.
    // ALERT_RECIPIENTS_JSON: JSON array of up to five alert addresses; [] turns alert email off.
    // Optional, and off until set: RESEND_WEBHOOK_SECRET; GITHUB_APP_ID (not secret, but set with
    // the others so the settings carry no account details), GITHUB_APP_PRIVATE_KEY (PKCS #8) and
    // GITHUB_WEBHOOK_SECRET for the read-only GitHub App; CLOUDFLARE_API_TOKEN, an account token
    // with Workers Metadata Read-Only on the topology's Workers (docs/connectors/cloudflare.md);
    // REPORT_KEY_{ID} for each reporter the topology names, and REPORT_KEY_{ID}_PREVIOUS while
    // rotating it (docs/guides/reporting.md); CERTSPOTTER_API_KEY, an SSLMate API key for installs
    // past Cert Spotter's free use (docs/connectors/certificates.md); WATCHDOG_URL, an outside
    // heartbeat's https URL that each completed cycle pings (docs/guides/running.md).
    "required": ["MONITORING_ENABLED", "RESEND_API_KEY", "ALERT_RECIPIENTS_JSON"],
  },
  // Previews do not inherit production settings. They read their own database, never run the
  // monitoring Workflow and have no alert secrets, so a Preview can never send checks or email.
  "previews": {
    "d1_databases": [
      {
        "binding": "DB",
        "database_name": ${j(install.previews.database.name)},
        "database_id": ${j(install.previews.database.id)},
      },
    ],
    "vars": ${vars(install, "preview").replaceAll("\n", "\n  ")},
    "version_metadata": {
      "binding": "CF_VERSION_METADATA",
    },
  },
  "observability": {
    "enabled": true,
  },
  "upload_source_maps": true,
}
`;
}

export function renderPreviewMigrationsConfig(
  install: InstallConfig,
  layout: Layout = REPOSITORY_LAYOUT,
): string {
  const root = layout.toRoot.previewMigrations;
  return `${layout.header}// Used only to apply D1 migrations to the Preview database:
//   npx wrangler d1 migrations apply PREVIEW_DB --remote --config ${layout.previewMigrationsConfig}
{
  "$schema": ${j(`${root}node_modules/wrangler/config-schema.json`)},
  "name": ${j(install.name)},
  "d1_databases": [
    {
      "binding": "PREVIEW_DB",
      "database_name": ${j(install.previews.database.name)},
      "database_id": ${j(install.previews.database.id)},
      "migrations_dir": ${j(root + layout.migrations)},
    },
  ],
}
`;
}

export function renderStatusConfig(
  install: InstallConfig,
  layout: Layout = REPOSITORY_LAYOUT,
): string {
  const root = layout.toRoot.status;
  return `${layout.header}{
  "$schema": ${j(`${root}node_modules/wrangler/config-schema.json`)},
  // The public status page: a separate Worker that only reads a snapshot. Its only binding is the
  // snapshot's KV namespace: no database, no secrets, no outbound requests.
  "name": ${j(statusWorkerName(install.name))},
  "main": ${j(root + layout.statusMain)},
  "compatibility_date": "2026-11-21",
  "workers_dev": false,
  "routes": [{ "pattern": ${j(install.statusPage.domain)}, "custom_domain": true }],
  // Pull request Previews are served on workers.dev with sample data. The page is public anyway.
  "preview_urls": true,
  // The stylesheet, script, fonts and icons, built into public/ by npm run build:status.
  "assets": {
    "directory": ${j(root + layout.statusAssets)},
    "not_found_handling": "none",
  },
  "kv_namespaces": [
    {
      "binding": "SNAPSHOT",
      "id": ${j(install.production.statusKv)},
    },
  ],
  // Previews read the preview namespace, which npm run db:seed:preview fills with sample data.
  "previews": {
    "kv_namespaces": [
      {
        "binding": "SNAPSHOT",
        "id": ${j(install.previews.statusKv)},
      },
    ],
  },
  "observability": {
    "enabled": true,
  },
}
`;
}
