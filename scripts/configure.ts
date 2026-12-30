/**
 * Generates the Wrangler configuration from the install's settings (infrared.jsonc): the
 * dashboard Worker's wrangler.jsonc, the Preview database's migration config and the status
 * Worker's status/wrangler.jsonc. Runs on install and before builds and tests.
 *
 * Usage: node scripts/configure.ts [--input <jsonc>]
 *        node scripts/configure.ts --get <path>   prints one setting, such as previews.statusKv
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { InstallConfigError, parseInstallConfig, renderConfigs } from "./configure/render.ts";

const { values } = parseArgs({
  options: {
    input: { type: "string", default: "infrared.jsonc" },
    get: { type: "string" },
  },
});

try {
  const install = parseInstallConfig(readFileSync(values.input, "utf8"));
  if (values.get !== undefined) {
    let value: unknown = install;
    for (const key of values.get.split(".")) {
      value =
        typeof value === "object" && value !== null
          ? (value as Record<string, unknown>)[key]
          : undefined;
    }
    if (typeof value !== "string") throw new InstallConfigError([`${values.get}: not a setting`]);
    console.log(value);
  } else {
    const files = renderConfigs(install);
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    }
    console.log(
      `Configured ${install.name} from ${values.input}: ${Object.keys(files).join(", ")}`,
    );
  }
} catch (error) {
  if (error instanceof InstallConfigError || (error as NodeJS.ErrnoException).code === "ENOENT") {
    console.error((error as Error).message);
    process.exit(1);
  }
  throw error;
}
