/**
 * Assembles what the published package will hold, in dist/package, from a finished `vite build`:
 *
 *   worker/index.js     the dashboard Worker, bundled with its dependencies, reading the install's
 *                       topology as "@getinfrared/topology" (resolved when the install bundles it)
 *   web/                the prebuilt web app
 *   status/index.js     the status page Worker, and status/public its assets
 *   migrations/         the D1 migrations
 *   schema/             the JSON Schemas for topology.yml and infrared.jsonc
 *   cli/index.js        the infrared command (src/cli), bundled for Node.js
 *   package.json        the published package's manifest
 *   README.md           what npm shows on the package's page
 *   CHANGELOG.md        what changed in each release, with upgrade steps
 *
 * The install's own site icons aren't included: they belong to the install. The drill's icon is
 * the product's, so it stays.
 *
 * It also assembles create-infrared in dist/create-infrared: the scaffolder behind
 * npm create infrared, with the example topology as its template.
 *
 * Usage: node scripts/package/build.ts   (after npm run build)
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";
import { DRILL_ICON_FILE } from "../../src/shared/drill.ts";

export const PACKAGE_DIR = "dist/package";
/** create-infrared, the package behind npm create infrared, which starts a new install. */
export const CREATE_DIR = "dist/create-infrared";

/** The repository both packages are published from: npm checks provenance against it. */
export const REPOSITORY_URL = "git+https://github.com/harrison-jennings/infrared.git";

/** The links npm shows on both packages' pages. */
const LINKS = {
  homepage: "https://infrared.harrisonjennings.au",
  repository: { type: "git", url: REPOSITORY_URL },
  bugs: { url: "https://github.com/harrison-jennings/infrared/issues" },
};

/** Bundles a Worker entry the way Wrangler would, leaving runtime and install modules external. */
async function bundleWorker(entry: string, outfile: string): Promise<void> {
  await build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: "es2024",
    conditions: ["workerd", "worker", "browser"],
    mainFields: ["browser", "module", "main"],
    external: ["cloudflare:*", "node:*", "@getinfrared/topology"],
    define: { __INFRARED_VERSION__: JSON.stringify(rootManifest().version ?? "0.0.0") },
    sourcemap: "linked",
    sourcesContent: true,
    legalComments: "inline",
    logLevel: "warning",
  });
}

/** Bundles a command for Node.js, with its dependencies (the topology compiler's YAML and Ajv). */
async function bundleCommand(entry: string, outfile: string): Promise<void> {
  await build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node22",
    // Lets bundled CommonJS dependencies require Node's built-in modules.
    banner: {
      js: '#!/usr/bin/env node\nimport { createRequire as __createRequire } from "node:module";\nconst require = __createRequire(import.meta.url);',
    },
    legalComments: "inline",
    logLevel: "warning",
  });
}

function rootManifest() {
  return JSON.parse(readFileSync("package.json", "utf8")) as {
    version?: string;
    description: string;
  };
}

/**
 * The Wrangler this repository's checks ran with: the version npm installed from the lockfile, not
 * the range in package.json.
 */
export function testedWrangler(): string {
  const { version } = JSON.parse(readFileSync("node_modules/wrangler/package.json", "utf8")) as {
    version?: string;
  };
  if (version === undefined || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error("node_modules/wrangler has no release version: run npm ci first.");
  }
  return version;
}

/**
 * The published manifest. Wrangler is a dependency, pinned to exactly the version this release was
 * checked with, so every install bundles and deploys with it: a range would let an install pick up
 * a newer Wrangler, untested here, the day it first runs npm install.
 */
function manifest(): string {
  const root = rootManifest();
  return `${JSON.stringify(
    {
      name: "getinfrared",
      version: root.version ?? "0.0.0",
      description: root.description,
      license: "MIT",
      ...LINKS,
      keywords: [
        "cloudflare",
        "cloudflare-workers",
        "monitoring",
        "uptime",
        "status-page",
        "incident-management",
        "observability",
      ],
      type: "module",
      bin: { infrared: "cli/index.js" },
      engines: { node: ">=22.12" },
      dependencies: { wrangler: testedWrangler() },
    },
    null,
    2,
  )}\n`;
}

/** Assembles create-infrared, released with the same version as getinfrared. */
export async function buildCreatePackage(out = CREATE_DIR): Promise<void> {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, "template"), { recursive: true });
  await bundleCommand("src/create/bin.ts", join(out, "index.js"));
  const root = rootManifest();
  writeFileSync(
    join(out, "package.json"),
    `${JSON.stringify(
      {
        name: "create-infrared",
        version: root.version ?? "0.0.0",
        description: "Starts a new infrared install: npm create infrared",
        license: "MIT",
        ...LINKS,
        keywords: ["infrared", "create", "cloudflare-workers", "monitoring"],
        type: "module",
        bin: { "create-infrared": "index.js" },
        engines: { node: ">=22.12" },
      },
      null,
      2,
    )}\n`,
  );
  cpSync("config/topology.example.yml", join(out, "template/topology.yml"));
  cpSync("scripts/package/readme/create-infrared.md", join(out, "README.md"));
  cpSync("LICENSE", join(out, "LICENSE"));
}

export async function buildPackage(out = PACKAGE_DIR): Promise<void> {
  if (!existsSync("dist/client/index.html")) {
    throw new Error("dist/client is missing: run npm run build first.");
  }
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });

  await bundleWorker("src/worker/index.ts", join(out, "worker/index.js"));
  await bundleWorker("status/src/index.ts", join(out, "status/index.js"));
  await bundleCommand("src/cli/bin.ts", join(out, "cli/index.js"));
  writeFileSync(join(out, "package.json"), manifest());

  cpSync("dist/client", join(out, "web"), {
    recursive: true,
    filter: (path) => !/[/\\]icons[/\\]/.test(path) || path.endsWith(DRILL_ICON_FILE),
  });
  cpSync("status/public", join(out, "status/public"), {
    recursive: true,
    filter: (path) => !/[/\\]icons([/\\]|$)/.test(path),
  });
  const fonts = join(out, "status/public/assets/fonts");
  mkdirSync(fonts, { recursive: true });
  cpSync(
    "node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2",
    join(fonts, "geist.woff2"),
  );
  cpSync(
    "node_modules/@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2",
    join(fonts, "geist-mono.woff2"),
  );

  cpSync("migrations", join(out, "migrations"), { recursive: true });
  mkdirSync(join(out, "schema"), { recursive: true });
  cpSync("config/topology.schema.json", join(out, "schema/topology.schema.json"));
  cpSync("config/infrared.schema.json", join(out, "schema/infrared.schema.json"));
  cpSync("scripts/package/readme/getinfrared.md", join(out, "README.md"));
  cpSync("LICENSE", join(out, "LICENSE"));
  cpSync("CHANGELOG.md", join(out, "CHANGELOG.md"));
  cpSync("THIRD_PARTY_NOTICES.md", join(out, "THIRD_PARTY_NOTICES.md"));
  cpSync("LICENSES", join(out, "LICENSES"), { recursive: true });
}

if (import.meta.main) {
  await buildPackage();
  await buildCreatePackage();
  console.log(`Packages assembled in ${PACKAGE_DIR} and ${CREATE_DIR}`);
}
