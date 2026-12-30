/**
 * The infrared command, run in an install's own repository (npx infrared <command>).
 *
 *   setup              create or find the install's resources and write infrared.jsonc
 *   build              compile the topology, assemble the assets, generate the Wrangler config
 *   migrate            apply D1 migrations to production (--preview: the Preview database)
 *   deploy             build, migrate, then deploy the dashboard Worker (--status: the status page)
 *   preview            build, migrate the Preview database, add sample data if it has none
 *                      (--reseed: replace it), then upload a Preview (--status: the status page's,
 *                      with a fresh sample snapshot)
 *   dev                build, migrate the local database, then run the dashboard locally
 *   doctor             check the install without changing anything
 *   teardown           delete the install's Workers, Workflows, databases and namespaces
 *
 * Options: --dry-run (deploy: bundle without uploading or migrating), --port (dev).
 */
import { existsSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { InstallConfigError, packageLayout } from "../../scripts/configure/render.ts";
import { TopologyValidationError } from "../../scripts/topology/compile.ts";
import { buildInstall, type BuildResult } from "./build.ts";
import { InstallError } from "./errors.ts";
import { runDoctor, type CheckStatus } from "./doctor.ts";
import { seedPreviewDatabase, seedPreviewStatus } from "./seed.ts";
import { runSetup, type SetupValues } from "./setup.ts";
import { runTeardown } from "./teardown.ts";
import { wranglerIn, type Wrangler } from "./wrangler.ts";

const USAGE = `Usage: infrared <command> [options]

Commands:
  setup                 Create or find the install's resources and write infrared.jsonc
  build                 Compile the topology and generate the Wrangler configuration
  migrate [--preview]   Apply D1 migrations to production, or to the Preview database
  deploy [--status]     Build, migrate and deploy the dashboard (or the status page)
         [--dry-run]    Bundle without migrating or uploading
  preview [--status]    Build and upload a Preview of the dashboard (or the status page),
          [--reseed]    with sample data; --reseed replaces the dashboard's
  dev [--port <port>]   Build and run the dashboard locally
  doctor                Check the install without changing anything
  teardown              Delete the install's Workers, Workflows, databases and namespaces
  help                  Show this message`;

/** The package's own folder: the parent of cli/, where the published files sit. */
function packageDir(): string {
  return process.env.INFRARED_PACKAGE_DIR ?? resolve(dirname(fileURLToPath(import.meta.url)), "..");
}

function version(dir: string): string {
  const path = join(dir, "package.json");
  return existsSync(path)
    ? ((JSON.parse(readFileSync(path, "utf8")) as { version?: string }).version ?? "unknown")
    : "unknown";
}

async function must(wrangler: Wrangler, args: string[]): Promise<void> {
  const result = await wrangler(args, { show: true });
  if (result.code !== 0) throw new InstallError(`wrangler ${args[0] ?? ""} failed.`);
}

function build(root: string, pkg: string): BuildResult {
  const result = buildInstall(root, pkg);
  for (const line of result.lines) console.log(line);
  for (const warning of result.warnings) console.warn(warning);
  return result;
}

const MARKS: Record<CheckStatus, string> = {
  pass: "ok  ",
  warn: "warn",
  fail: "FAIL",
};

/** What main runs against; tests swap in fakes. */
export interface MainDeps {
  root?: string;
  wrangler?: Wrangler;
  fetch?: typeof fetch;
  ask?: (question: string, fallback: string) => Promise<string>;
}

/** Asks in the terminal, showing the fallback in brackets; without a terminal, takes the fallback. */
async function askInTerminal(question: string, fallback: string): Promise<string> {
  if (!process.stdin.isTTY) return fallback;
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await prompt.question(
      fallback === "" ? `${question}: ` : `${question} [${fallback}]: `,
    );
    return answer.trim() === "" ? fallback : answer;
  } finally {
    prompt.close();
  }
}

function parse(argv: string[]) {
  return parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      preview: { type: "boolean", default: false },
      status: { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
      reseed: { type: "boolean", default: false },
      port: { type: "string", default: "8787" },
      confirm: { type: "string" },
      name: { type: "string" },
      dashboard: { type: "string" },
      "status-page": { type: "string" },
      "display-name": { type: "string" },
      "alerts-from": { type: "string" },
      "team-domain": { type: "string" },
      aud: { type: "string" },
      "preview-aud": { type: "string" },
      version: { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });
}

export async function main(argv: string[], deps: MainDeps = {}): Promise<number> {
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(argv);
  } catch (error) {
    console.error(`${(error as Error).message}\n\n${USAGE}`);
    return 2;
  }
  const { positionals, values } = parsed;
  const command = positionals[0] ?? (values.version ? "version" : "help");
  const root = deps.root ?? process.cwd();
  const pkg = packageDir();
  const layout = packageLayout();
  const wrangler = deps.wrangler ?? wranglerIn(root);
  const ask = deps.ask ?? askInTerminal;

  try {
    switch (command) {
      case "setup": {
        const keys = [
          "name",
          "dashboard",
          "status-page",
          "display-name",
          "alerts-from",
          "team-domain",
          "aud",
          "preview-aud",
        ] as const;
        const given: SetupValues = {};
        for (const key of keys) {
          const value = values[key];
          if (value !== undefined) given[key] = value;
        }
        await runSetup({ root, wrangler, ask, log: console.log, values: given });
        return 0;
      }
      case "teardown": {
        const ok = await runTeardown({
          root,
          wrangler,
          ask,
          log: console.log,
          ...(values.confirm === undefined ? {} : { confirm: values.confirm }),
        });
        return ok ? 0 : 1;
      }
      case "build":
        build(root, pkg);
        return 0;
      case "migrate": {
        await must(
          wrangler,
          values.preview
            ? [
                "d1",
                "migrations",
                "apply",
                "PREVIEW_DB",
                "--remote",
                "--config",
                layout.previewMigrationsConfig,
              ]
            : ["d1", "migrations", "apply", "DB", "--remote"],
        );
        return 0;
      }
      case "deploy": {
        build(root, pkg);
        const config = values.status ? ["--config", layout.statusConfig] : [];
        if (values["dry-run"]) {
          await must(wrangler, [
            "deploy",
            "--dry-run",
            "--outdir",
            join(root, ".infrared/out", values.status ? "status" : "dashboard"),
            ...config,
          ]);
          return 0;
        }
        if (!values.status) await must(wrangler, ["d1", "migrations", "apply", "DB", "--remote"]);
        await must(wrangler, ["deploy", ...config]);
        return 0;
      }
      case "preview": {
        const built = build(root, pkg);
        const now = Date.now();
        if (values.status) {
          await seedPreviewStatus({
            root,
            wrangler,
            topology: built.topology,
            namespaceId: built.install.previews.statusKv,
            now,
            log: console.log,
          });
          await must(wrangler, ["preview", "--config", layout.statusConfig]);
        } else {
          await must(wrangler, [
            "d1",
            "migrations",
            "apply",
            "PREVIEW_DB",
            "--remote",
            "--config",
            layout.previewMigrationsConfig,
          ]);
          await seedPreviewDatabase({
            root,
            wrangler,
            topology: built.topology,
            previewConfig: layout.previewMigrationsConfig,
            reseed: values.reseed,
            now,
            log: console.log,
          });
          await must(wrangler, ["preview"]);
        }
        return 0;
      }
      case "dev": {
        build(root, pkg);
        await must(wrangler, ["d1", "migrations", "apply", "DB", "--local"]);
        // Wrangler's dev server rewrites requests to the dashboard's own hostname, which Access
        // would then refuse; keeping localhost lets the API's local-development rule apply.
        await must(wrangler, [
          "dev",
          "--local",
          "--port",
          values.port,
          "--local-upstream",
          `localhost:${values.port}`,
        ]);
        return 0;
      }
      case "doctor": {
        const checks = await runDoctor({ root, wrangler, fetch: deps.fetch ?? fetch });
        for (const check of checks)
          console.log(`${MARKS[check.status]}  ${check.name}: ${check.detail}`);
        return checks.some((check) => check.status === "fail") ? 1 : 0;
      }
      case "version":
        console.log(version(pkg));
        return 0;
      case "help":
        console.log(USAGE);
        return 0;
      default:
        console.error(`Unknown command: ${command}\n\n${USAGE}`);
        return 2;
    }
  } catch (error) {
    if (
      error instanceof InstallError ||
      error instanceof InstallConfigError ||
      error instanceof TopologyValidationError
    ) {
      console.error(error.message);
      return 1;
    }
    throw error;
  }
}
