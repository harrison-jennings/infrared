import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseJsonc } from "../../scripts/configure/jsonc.ts";
import { parseInstallConfig, type InstallConfig } from "../../scripts/configure/render.ts";
import { INSTALL_FILES } from "./build.ts";
import { InstallError } from "./errors.ts";
import { listDatabases, listNamespaces, listSecretNames } from "./resources.ts";
import type { Wrangler } from "./wrangler.ts";

/** The answers setup needs, by the option that supplies each one without a prompt. */
export interface SetupValues {
  name?: string;
  dashboard?: string;
  "status-page"?: string;
  "display-name"?: string;
  "alerts-from"?: string;
  "team-domain"?: string;
  aud?: string;
  "preview-aud"?: string;
}

export interface SetupDeps {
  root: string;
  wrangler: Wrangler;
  /** Asks a question and returns the answer, or `fallback` when there's no one to ask. */
  ask: (question: string, fallback: string) => Promise<string>;
  log: (line: string) => void;
  values: SetupValues;
}

/** Secrets setup can set safely: monitoring off and no alert recipients, until the person decides. */
const STARTING_SECRETS = { MONITORING_ENABLED: "false", ALERT_RECIPIENTS_JSON: "[]" };

const SCHEMA = "./node_modules/getinfrared/schema/infrared.schema.json";
const PLACEHOLDER_AUD = "0".repeat(64);

/** Accepts a team name, its cloudflareaccess.com hostname or the full URL. */
export function normalizeTeamDomain(value: string): string {
  const host = value
    .trim()
    .replace(/^https?:\/\//, "")
    .replace(/\/+$/, "");
  return `https://${host.includes(".") ? host : `${host}.cloudflareaccess.com`}`;
}

function readExisting(root: string): InstallConfig | null {
  const path = join(root, INSTALL_FILES.settings);
  return existsSync(path) ? parseInstallConfig(readFileSync(path, "utf8")) : null;
}

/**
 * Sets up an install, or brings an existing one up to date, without ever deleting anything:
 * asks for the settings (options answer without a prompt), finds or creates the databases and
 * status namespaces by name, asks for the Access audience tag, writes infrared.jsonc and sets the
 * secrets that have safe starting values. Running it again keeps what's there.
 */
export async function runSetup(deps: SetupDeps): Promise<void> {
  const { root, wrangler, log, values } = deps;
  const existing = readExisting(root);

  async function answer(
    key: keyof SetupValues,
    question: string,
    fallback: string,
    required = true,
  ): Promise<string> {
    const value = (values[key] ?? (await deps.ask(question, fallback))).trim();
    if (required && value === "") throw new InstallError(`${question} is required (--${key}).`);
    return value;
  }

  const name = await answer("name", "Worker name", existing?.name ?? "infrared");
  const dashboard = await answer("dashboard", "Dashboard domain", existing?.dashboard.domain ?? "");
  const statusPage = await answer(
    "status-page",
    "Status page domain",
    existing?.statusPage.domain ?? "",
  );
  const displayName = await answer(
    "display-name",
    "Name the dashboard greets (optional)",
    existing?.dashboard.displayName ?? "",
    false,
  );
  const alertsFrom = await answer(
    "alerts-from",
    "Alert sender",
    existing?.alerts.from ?? `infrared <alerts@${dashboard}>`,
  );
  const teamDomain = normalizeTeamDomain(
    await answer("team-domain", "Access team domain", existing?.access.teamDomain ?? ""),
  );

  const settings = (ids: {
    production: InstallConfig["production"];
    previews: InstallConfig["previews"];
    aud: string;
    previewAud: string;
  }): InstallConfig => ({
    name,
    dashboard: { domain: dashboard, ...(displayName === "" ? {} : { displayName }) },
    statusPage: { domain: statusPage },
    alerts: { from: alertsFrom },
    access: {
      teamDomain,
      aud: ids.aud,
      ...(ids.previewAud === "" ? {} : { previewAud: ids.previewAud }),
    },
    production: ids.production,
    previews: ids.previews,
  });

  // Check the answers before creating anything, with stand-ins for what setup hasn't found yet.
  parseInstallConfig(
    JSON.stringify(
      settings({
        production: {
          database: { name, id: "00000000-0000-4000-8000-000000000001" },
          statusKv: "0".repeat(31) + "1",
        },
        previews: {
          database: { name: `${name}-preview`, id: "00000000-0000-4000-8000-000000000002" },
          statusKv: "0".repeat(31) + "2",
        },
        aud: PLACEHOLDER_AUD,
        previewAud: "",
      }),
    ),
  );

  const production = {
    database: await database(deps, existing?.production.database, name),
    statusKv: await namespace(deps, existing?.production.statusKv, `${name}-status`),
  };
  const previews = {
    database: await database(deps, existing?.previews.database, `${name}-preview`),
    statusKv: await namespace(deps, existing?.previews.statusKv, `${name}-status-preview`),
  };

  let aud = values.aud ?? existing?.access.aud ?? "";
  if (values.aud === undefined) {
    log("");
    log("Access: in Cloudflare Zero Trust, add two self-hosted applications:");
    log(`  1. ${dashboard}, with an Allow policy for the people who use the dashboard`);
    log(`  2. ${dashboard}/hooks/*, with a Bypass policy for Everyone`);
    log("Then copy the first one's Application Audience (AUD) Tag.");
    aud = await answer("aud", "Audience tag", aud);
  }
  const previewAud = (values["preview-aud"] ?? existing?.access.previewAud ?? "").trim();

  const install = settings({ production, previews, aud: aud.trim(), previewAud });
  const text = JSON.stringify({ $schema: SCHEMA, ...install }, null, 2);
  parseInstallConfig(text);
  const path = join(root, INSTALL_FILES.settings);
  const unchanged =
    existing !== null &&
    JSON.stringify({
      ...(parseJsonc(readFileSync(path, "utf8")) as object),
      $schema: undefined,
    }) === JSON.stringify({ ...install, $schema: undefined });
  if (unchanged) {
    log(`${INSTALL_FILES.settings} is up to date.`);
  } else {
    writeFileSync(
      path,
      `// This install's settings. infrared build generates the Wrangler configuration from them.\n${text}\n`,
    );
    log(`Wrote ${INSTALL_FILES.settings}.`);
  }

  const listed = await listSecretNames(wrangler, name);
  if (listed === null) {
    throw new InstallError(`Couldn't read ${name}'s secrets, so none were set. Run setup again.`);
  }
  const secrets = listed === "no-worker" ? [] : listed;
  const missing = Object.fromEntries(
    Object.entries(STARTING_SECRETS).filter(([key]) => !secrets.includes(key)),
  );
  if (Object.keys(missing).length > 0) {
    // Read from standard input, so the values never touch a file. Creates the Worker if it doesn't
    // exist yet; the first deploy replaces it.
    const result = await wrangler(["secret", "bulk", "--name", name], {
      input: JSON.stringify(missing),
    });
    if (result.code !== 0) {
      throw new InstallError(`Couldn't set ${Object.keys(missing).join(" and ")} on ${name}.`);
    }
    log(`Set ${Object.keys(missing).join(" and ")}: monitoring is off and alerts go to no one.`);
  }

  log("");
  log("Next:");
  if (!secrets.includes("RESEND_API_KEY")) {
    log(`  npx wrangler secret put RESEND_API_KEY --name ${name}`);
  }
  log(`  npx wrangler secret put ALERT_RECIPIENTS_JSON --name ${name}`);
  log("  npx infrared deploy");
  log("  npx infrared deploy --status");
  log("  npx infrared doctor");
  if (previewAud === "") {
    log(
      "After the first deploy, turn on Access for the Worker's Previews and add its audience tag to infrared.jsonc as access.previewAud.",
    );
  }
}

async function database(
  deps: SetupDeps,
  configured: { name: string; id: string } | undefined,
  name: string,
): Promise<{ name: string; id: string }> {
  const list = await listDatabases(deps.wrangler);
  if (list === null) {
    throw new InstallError(
      "Wrangler couldn't list your account's resources. Run npx wrangler login.",
    );
  }
  const kept =
    list.find((entry) => entry.uuid === configured?.id) ??
    list.find((entry) => entry.name === name);
  if (kept !== undefined) {
    deps.log(`Using D1 database ${kept.name}.`);
    return { name: kept.name, id: kept.uuid };
  }
  const created = await deps.wrangler(["d1", "create", name, "--no-update-config"]);
  const found = (await listDatabases(deps.wrangler))?.find((entry) => entry.name === name);
  if (created.code !== 0 || found === undefined) {
    throw new InstallError(`Couldn't create the D1 database ${name}.`);
  }
  deps.log(`Created D1 database ${name}.`);
  return { name, id: found.uuid };
}

async function namespace(
  deps: SetupDeps,
  configured: string | undefined,
  title: string,
): Promise<string> {
  const list = await listNamespaces(deps.wrangler);
  if (list === null) {
    throw new InstallError(
      "Wrangler couldn't list your account's resources. Run npx wrangler login.",
    );
  }
  const kept =
    list.find((entry) => entry.id === configured) ?? list.find((entry) => entry.title === title);
  if (kept !== undefined) {
    deps.log(`Using KV namespace ${kept.title}.`);
    return kept.id;
  }
  const created = await deps.wrangler(["kv", "namespace", "create", title, "--no-update-config"]);
  const found = (await listNamespaces(deps.wrangler))?.find((entry) => entry.title === title);
  if (created.code !== 0 || found === undefined) {
    throw new InstallError(`Couldn't create the KV namespace ${title}.`);
  }
  deps.log(`Created KV namespace ${title}.`);
  return found.id;
}
