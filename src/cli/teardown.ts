import { statusWorkerName, workflowNames } from "../shared/names.ts";
import { readInstallConfig } from "./build.ts";
import { InstallError } from "./errors.ts";
import { listDatabases } from "./resources.ts";
import type { Wrangler } from "./wrangler.ts";

export interface TeardownDeps {
  root: string;
  wrangler: Wrangler;
  /** Asks a question and returns the answer, or "" when there's no one to ask. */
  ask: (question: string, fallback: string) => Promise<string>;
  log: (line: string) => void;
  /** The install's name, typed in advance (--confirm), for running without a prompt. */
  confirm?: string;
}

interface Step {
  label: string;
  args: string[];
}

function firstLine(text: string): string {
  return (
    text
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line !== "") ?? "no output"
  );
}

/**
 * Deletes everything setup and deploy created for the install named in infrared.jsonc: both
 * Workers (their custom domains go with them), the four Workflows, both databases and both status
 * namespaces. Only after the person types the install's name. Leaves the Access applications, their
 * policies and infrared.jsonc alone. Returns whether every step succeeded.
 */
export async function runTeardown(deps: TeardownDeps): Promise<boolean> {
  const { wrangler, log } = deps;
  const install = readInstallConfig(deps.root);
  const name = install.name;

  // A database is deleted by name, so make sure the name still belongs to the configured ID.
  const databases = await listDatabases(wrangler);
  if (databases === null) {
    throw new InstallError(
      "Wrangler couldn't list your account's resources. Run npx wrangler login.",
    );
  }
  const steps: Step[] = [
    { label: `Worker ${name}`, args: ["delete", name] },
    { label: `Worker ${statusWorkerName(name)}`, args: ["delete", statusWorkerName(name)] },
    ...Object.values(workflowNames(name)).map((workflow) => ({
      label: `Workflow ${workflow}`,
      args: ["workflows", "delete", workflow],
    })),
  ];
  const skipped: string[] = [];
  for (const database of [install.production.database, install.previews.database]) {
    if (databases.some((entry) => entry.uuid === database.id && entry.name === database.name)) {
      steps.push({
        label: `D1 database ${database.name}`,
        args: ["d1", "delete", database.name, "-y"],
      });
    } else {
      skipped.push(
        `D1 database ${database.name} (no database with that name has ID ${database.id})`,
      );
    }
  }
  for (const [label, id] of [
    ["status namespace", install.production.statusKv],
    ["Preview status namespace", install.previews.statusKv],
  ] as const) {
    steps.push({
      label: `KV ${label} ${id}`,
      args: ["kv", "namespace", "delete", "--namespace-id", id, "-y"],
    });
  }

  log("This deletes, with all their data:");
  for (const step of steps) log(`  ${step.label}`);
  for (const line of skipped) log(`Skipping ${line}.`);
  const typed = (deps.confirm ?? (await deps.ask(`Type ${name} to delete all of this`, ""))).trim();
  if (typed !== name) {
    log("Nothing deleted.");
    return false;
  }

  let ok = true;
  for (const step of steps) {
    const result = await wrangler(step.args);
    if (result.code === 0) {
      log(`Deleted ${step.label}.`);
    } else {
      ok = false;
      log(`Couldn't delete ${step.label}: ${firstLine(result.stderr || result.stdout)}`);
    }
  }
  log("");
  log(
    "Left in place: the Access applications and any policies made for them (remove them in Zero Trust), and infrared.jsonc.",
  );
  return ok && skipped.length === 0;
}
