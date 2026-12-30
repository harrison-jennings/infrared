import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { compileTopology } from "../../scripts/topology/compile.ts";
import type { InstallConfig } from "../../scripts/configure/render.ts";
import { INSTALL_FILES, readInstallConfig } from "./build.ts";
import { listDatabases, listNamespaces, listSecretNames } from "./resources.ts";
import type { Wrangler } from "./wrangler.ts";

/** Whether a redirect goes to an Access login page, on a host under cloudflareaccess.com. */
function isAccessLogin(location: string | null, base: string): boolean {
  if (location === null) return false;
  try {
    const host = new URL(location, base).hostname;
    return host === "cloudflareaccess.com" || host.endsWith(".cloudflareaccess.com");
  } catch {
    return false;
  }
}

export type CheckStatus = "pass" | "warn" | "fail";

export interface Check {
  name: string;
  status: CheckStatus;
  detail: string;
}

export interface DoctorDeps {
  root: string;
  wrangler: Wrangler;
  fetch: typeof fetch;
}

/** The secrets a deploy needs; the Worker refuses to deploy without them. */
export const REQUIRED_SECRETS = ["MONITORING_ENABLED", "RESEND_API_KEY", "ALERT_RECIPIENTS_JSON"];

async function request(deps: DoctorDeps, url: string): Promise<Response | string> {
  try {
    return await deps.fetch(url, { redirect: "manual", signal: AbortSignal.timeout(10_000) });
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

async function cloudflareChecks(deps: DoctorDeps, install: InstallConfig): Promise<Check[]> {
  const checks: Check[] = [];
  const dbList = await listDatabases(deps.wrangler);
  if (dbList === null) {
    return [
      {
        name: "Cloudflare",
        status: "fail",
        detail: "Wrangler couldn't list your account's resources. Run npx wrangler login.",
      },
    ];
  }
  for (const [label, database] of [
    ["Production database", install.production.database],
    ["Preview database", install.previews.database],
  ] as const) {
    const found = dbList.find((entry) => entry.uuid === database.id);
    checks.push(
      found === undefined
        ? { name: label, status: "fail", detail: `No D1 database with ID ${database.id}.` }
        : found.name === database.name
          ? { name: label, status: "pass", detail: `${found.name} exists.` }
          : {
              name: label,
              status: "fail",
              detail: `ID ${database.id} is ${found.name}, not ${database.name}.`,
            },
    );
  }

  const namespaces = await listNamespaces(deps.wrangler);
  for (const [label, id] of [
    ["Status namespace", install.production.statusKv],
    ["Preview status namespace", install.previews.statusKv],
  ] as const) {
    const found = namespaces?.find((entry) => entry.id === id);
    checks.push(
      found === undefined
        ? { name: label, status: "fail", detail: `No KV namespace with ID ${id}.` }
        : { name: label, status: "pass", detail: `${found.title} exists.` },
    );
  }

  const names = await listSecretNames(deps.wrangler, install.name);
  if (names === "no-worker") {
    checks.push({
      name: "Secrets",
      status: "warn",
      detail: `${install.name} isn't deployed yet, so it has no secrets to check.`,
    });
  } else if (names === null) {
    checks.push({
      name: "Secrets",
      status: "fail",
      detail: `Couldn't read ${install.name}'s secrets.`,
    });
  } else {
    const missing = REQUIRED_SECRETS.filter((name) => !names.includes(name));
    checks.push(
      missing.length === 0
        ? { name: "Secrets", status: "pass", detail: `The required secrets are set.` }
        : { name: "Secrets", status: "fail", detail: `Not set: ${missing.join(", ")}.` },
    );
  }
  return checks;
}

async function addressChecks(deps: DoctorDeps, install: InstallConfig): Promise<Check[]> {
  const checks: Check[] = [];
  const dashboard = `https://${install.dashboard.domain}`;

  const home = await request(deps, `${dashboard}/`);
  if (typeof home === "string") {
    checks.push({
      name: "Dashboard behind Access",
      status: "fail",
      detail: `${dashboard} didn't answer: ${home}`,
    });
  } else {
    const location = home.headers.get("location") ?? "";
    let login: URL | null;
    try {
      login = new URL(location);
    } catch {
      login = null;
    }
    if (login === null || !location.startsWith(`${install.access.teamDomain}/`)) {
      checks.push({
        name: "Dashboard behind Access",
        status: "fail",
        detail: `${dashboard} answered ${String(home.status)} without sending visitors to ${install.access.teamDomain}: add the Access application.`,
      });
    } else if (login.searchParams.get("kid") !== install.access.aud) {
      checks.push({
        name: "Dashboard behind Access",
        status: "fail",
        detail: `The Access application in front of ${install.dashboard.domain} has a different audience tag from access.aud.`,
      });
    } else {
      checks.push({
        name: "Dashboard behind Access",
        status: "pass",
        detail: `${install.dashboard.domain} asks visitors to sign in, with the audience tag in access.aud.`,
      });
    }
  }

  const hooks = await request(deps, `${dashboard}/hooks/github`);
  checks.push(
    typeof hooks === "string"
      ? { name: "Webhooks", status: "fail", detail: `${dashboard}/hooks/ didn't answer: ${hooks}` }
      : // 405 is the GitHub webhook refusing a GET; 404 is the same path with no GitHub App set up.
        hooks.status === 405 || hooks.status === 404
        ? { name: "Webhooks", status: "pass", detail: "/hooks/ reaches the Worker past Access." }
        : (hooks.headers.get("location") ?? "").startsWith(install.access.teamDomain)
          ? {
              name: "Webhooks",
              status: "fail",
              detail: `/hooks/ is behind Access: add a Bypass application for ${install.dashboard.domain}/hooks/*.`,
            }
          : {
              name: "Webhooks",
              status: "warn",
              detail: `/hooks/ answered ${String(hooks.status)}: the Worker may not be deployed yet.`,
            },
  );

  const statusUrl = `https://${install.statusPage.domain}/`;
  const status = await request(deps, statusUrl);
  checks.push(
    typeof status === "string"
      ? { name: "Status page", status: "fail", detail: `${statusUrl} didn't answer: ${status}` }
      : status.status === 200
        ? { name: "Status page", status: "pass", detail: `${install.statusPage.domain} is public.` }
        : isAccessLogin(status.headers.get("location"), statusUrl)
          ? {
              name: "Status page",
              status: "fail",
              detail: `${install.statusPage.domain} is behind Access, but the page must be public.`,
            }
          : {
              name: "Status page",
              status: "warn",
              detail: `${statusUrl} answered ${String(status.status)}: it may not be deployed yet.`,
            },
  );
  return checks;
}

/**
 * Checks an install without changing anything: its settings and topology, the resources and
 * secrets they name, Access in front of the dashboard (with the right audience), the webhooks'
 * bypass, and the public status page.
 */
export async function runDoctor(deps: DoctorDeps): Promise<Check[]> {
  let install: InstallConfig;
  try {
    install = readInstallConfig(deps.root);
  } catch (error) {
    return [{ name: "Settings", status: "fail", detail: (error as Error).message }];
  }
  const checks: Check[] = [
    { name: "Settings", status: "pass", detail: `${INSTALL_FILES.settings} is valid.` },
  ];

  const topologyPath = join(deps.root, INSTALL_FILES.topology);
  try {
    if (!existsSync(topologyPath)) throw new Error(`${INSTALL_FILES.topology} is missing.`);
    const icons = join(deps.root, INSTALL_FILES.icons);
    const topology = compileTopology(readFileSync(topologyPath, "utf8"), {
      readIcon: (file) => (existsSync(join(icons, file)) ? readFileSync(join(icons, file)) : null),
    });
    checks.push({
      name: "Topology",
      status: "pass",
      detail: `${String(topology.projects.length)} projects, ${String(topology.monitors.length)} monitors.`,
    });
  } catch (error) {
    checks.push({ name: "Topology", status: "fail", detail: (error as Error).message });
  }

  if (install.access.previewAud === undefined) {
    checks.push({
      name: "Previews",
      status: "warn",
      detail:
        "access.previewAud isn't set, so Previews refuse every request. Turn on Access for the Worker's Previews and add its audience tag.",
    });
  }
  checks.push(...(await cloudflareChecks(deps, install)));
  checks.push(...(await addressChecks(deps, install)));
  return checks;
}
