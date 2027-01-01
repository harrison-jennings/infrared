import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
import {
  packageLayout,
  parseInstallConfig,
  renderConfigs,
  type InstallConfig,
} from "../../scripts/configure/render.ts";
import { compileTopology } from "../../scripts/topology/compile.ts";
import { summarizeTopology } from "../../scripts/topology/summary.ts";
import type { CompiledTopology } from "../shared/topology.ts";
import { InstallError } from "./errors.ts";

/** An install's own files, relative to its root. */
export const INSTALL_FILES = {
  settings: "infrared.jsonc",
  topology: "topology.yml",
  icons: "icons",
  generated: ".infrared",
} as const;

export interface BuildResult {
  install: InstallConfig;
  topology: CompiledTopology;
  files: string[];
  lines: string[];
  warnings: string[];
}

export function readInstallConfig(root: string): InstallConfig {
  const path = join(root, INSTALL_FILES.settings);
  if (!existsSync(path)) {
    throw new InstallError(`${INSTALL_FILES.settings} is missing.`);
  }
  return parseInstallConfig(readFileSync(path, "utf8"));
}

/** The package's folder as a path from the install's root, with forward slashes. */
function packagePath(root: string, packageDir: string): string {
  return relative(root, packageDir).split(sep).join("/");
}

/**
 * Builds an install: validates its settings, compiles its topology (with its icons), assembles the
 * web and status assets from the package plus the install's icons, and generates the Wrangler
 * configuration. Everything it writes is in .infrared/, apart from the dashboard's wrangler.jsonc.
 */
export function buildInstall(root: string, packageDir: string): BuildResult {
  const install = readInstallConfig(root);
  const topologyPath = join(root, INSTALL_FILES.topology);
  if (!existsSync(topologyPath)) throw new InstallError(`${INSTALL_FILES.topology} is missing.`);
  const icons = join(root, INSTALL_FILES.icons);
  const topologyWarnings: string[] = [];
  const topology = compileTopology(readFileSync(topologyPath, "utf8"), {
    readIcon: (fileName) => {
      const path = join(icons, fileName);
      return existsSync(path) ? readFileSync(path) : null;
    },
    warn: (message) => topologyWarnings.push(`  Warning: ${message}.`),
  });

  const layout = packageLayout(packagePath(root, packageDir));
  const generated = join(root, INSTALL_FILES.generated);
  for (const [assets, from] of [
    [layout.webAssets, join(packageDir, "web")],
    [layout.statusAssets, join(packageDir, "status/public")],
  ] as const) {
    const to = join(root, assets);
    rmSync(to, { recursive: true, force: true });
    cpSync(from, to, { recursive: true });
    if (existsSync(icons)) {
      // Skips dotfiles such as the .gitkeep a new install starts with.
      cpSync(icons, join(to, "icons"), {
        recursive: true,
        filter: (path) => path === icons || !basename(path).startsWith("."),
      });
    }
  }

  const files: Record<string, string> = {
    ...renderConfigs(install, layout),
    [layout.topology]: `${JSON.stringify(topology, null, 2)}\n`,
  };
  mkdirSync(generated, { recursive: true });
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const summary = summarizeTopology(topology);
  return {
    install,
    topology,
    files: Object.keys(files),
    lines: [
      `Built ${install.name} from ${INSTALL_FILES.settings} and ${INSTALL_FILES.topology} (${topology.hash.slice(0, 19)})`,
      ...summary.lines,
    ],
    warnings: [...topologyWarnings, ...summary.warnings],
  };
}
