/**
 * Proves the package works the way an install will use it, without publishing anything: builds
 * dist/package and dist/create-infrared, packs getinfrared as npm would publish it, starts a
 * throwaway install with create-infrared, adds the example settings and an icon, and installs the
 * packed tarball with npm, as a fresh install would, so npm resolves its dependencies itself. Checks
 * npm installed exactly the Wrangler this repository was checked with, then runs the package's own
 * `infrared deploy --dry-run` for both Workers, so Wrangler bundles them as a real deploy would.
 * Then checks the dashboard Worker carries the install's topology, not this repository's, exports
 * the four Workflow classes Wrangler binds by name, and that the install's icon and the package's
 * migrations are where Wrangler looks.
 *
 * Usage: node scripts/package/check.ts   (after npm run build)
 */
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  buildCreatePackage,
  buildPackage,
  CREATE_DIR,
  PACKAGE_DIR,
  REPOSITORY_URL,
  testedWrangler,
} from "./build.ts";

const WORKFLOW_CLASSES = ["MonitorCycle", "ProviderStatus", "GitHubReconcile", "CloudflareRead"];
const ICON = "check-site.svg";

function fail(message: string): never {
  console.error(`Package check failed: ${message}`);
  process.exit(1);
}

function run(cwd: string, command: string, args: string[]): string {
  try {
    return execFileSync(command, args, {
      cwd,
      encoding: "utf8",
      env: { ...process.env, WRANGLER_SEND_METRICS: "false", NO_COLOR: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    const { stdout, stderr } = error as { stdout?: string; stderr?: string };
    fail(`${[command, ...args].join(" ")}\n${stdout ?? ""}${stderr ?? ""}`);
  }
}

await buildPackage();
await buildCreatePackage();

/** The files npm would publish from `dir`, as npm pack lists them. */
function packed(dir: string): { files: string[]; size: number } {
  const [result] = JSON.parse(
    run(dir, "npm", ["pack", "--dry-run", "--json", "--ignore-scripts"]),
  ) as {
    files: { path: string }[];
    size: number;
  }[];
  if (result === undefined) fail(`npm pack listed nothing in ${dir}`);
  return { files: result.files.map((file) => file.path), size: result.size };
}

for (const [dir, required] of [
  [
    PACKAGE_DIR,
    [
      "package.json",
      "README.md",
      "LICENSE",
      "CHANGELOG.md",
      "THIRD_PARTY_NOTICES.md",
      "cli/index.js",
      "worker/index.js",
      "status/index.js",
      "web/index.html",
      "migrations/0001_monitoring_cycle.sql",
      "schema/infrared.schema.json",
      "schema/topology.schema.json",
    ],
  ],
  [CREATE_DIR, ["package.json", "README.md", "LICENSE", "index.js", "template/topology.yml"]],
] as const) {
  const { files, size } = packed(dir);
  for (const file of required) {
    if (!files.includes(file)) fail(`${dir} would publish without ${file}`);
  }
  const stray = files.find(
    (file) =>
      /\.(ts|tsx)$|\.test\.|(^|\/)\.env|(^|\/)src\//.test(file) ||
      (/(^|\/)icons\//.test(file) && !file.endsWith("/infrared.svg")),
  );
  if (stray !== undefined) fail(`${dir} would publish ${stray}`);
  // npm refuses a provenance statement whose repository doesn't match the manifest's.
  const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
    repository?: { url?: string };
    homepage?: string;
    bugs?: { url?: string };
  };
  if (manifest.repository?.url !== REPOSITORY_URL) {
    fail(`${dir}/package.json doesn't name ${REPOSITORY_URL} as its repository`);
  }
  if (manifest.homepage === undefined || manifest.bugs?.url === undefined) {
    fail(`${dir}/package.json has no homepage or bugs link`);
  }
  console.log(
    `${dir}: ${String(files.length)} files, ${String(Math.round(size / 1024))} KiB packed`,
  );
}

const install = mkdtempSync(join(tmpdir(), "infrared-install-"));
const packs = mkdtempSync(join(tmpdir(), "infrared-packs-"));
try {
  const [tarball] = JSON.parse(
    run(packs, "npm", ["pack", resolve(PACKAGE_DIR), "--json", "--ignore-scripts"]),
  ) as { filename: string }[];
  if (tarball === undefined) fail("npm pack made no tarball of getinfrared");

  // Start the install the way a person will: npm create infrared.
  run(tmpdir(), process.execPath, [resolve(CREATE_DIR, "index.js"), install]);
  const scaffolded = JSON.parse(readFileSync(join(install, "package.json"), "utf8")) as {
    dependencies: Record<string, string>;
  };
  const version = (
    JSON.parse(readFileSync(join(PACKAGE_DIR, "package.json"), "utf8")) as {
      version: string;
    }
  ).version;
  if (scaffolded.dependencies.getinfrared !== `^${version}`) {
    fail("npm create infrared doesn't depend on this version of getinfrared");
  }
  // The release isn't on npm yet, so the install takes the packed tarball in its place; npm
  // resolves everything else, Wrangler included, as it will for anyone.
  writeFileSync(
    join(install, "package.json"),
    `${JSON.stringify(
      {
        ...scaffolded,
        dependencies: {
          ...scaffolded.dependencies,
          getinfrared: `file:${join(packs, tarball.filename)}`,
        },
      },
      null,
      2,
    )}\n`,
  );
  run(install, "npm", ["install", "--no-audit", "--no-fund"]);
  const wrangler = testedWrangler();
  const installed = (path: string) =>
    existsSync(join(install, path))
      ? (JSON.parse(readFileSync(join(install, path), "utf8")) as { version: string }).version
      : null;
  if (installed("node_modules/wrangler/package.json") !== wrangler) {
    fail(
      `npm installed Wrangler ${String(installed("node_modules/wrangler/package.json"))}, not ${wrangler}`,
    );
  }
  if (installed("node_modules/getinfrared/node_modules/wrangler/package.json") !== null) {
    fail("npm installed a second Wrangler for getinfrared");
  }
  if (installed("node_modules/getinfrared/package.json") !== version) {
    fail("npm didn't install this version of getinfrared");
  }
  copyFileSync("config/infrared.example.jsonc", join(install, "infrared.jsonc"));
  writeFileSync(
    join(install, "icons", ICON),
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>\n',
  );

  const cli = join(install, "node_modules/getinfrared/cli/index.js");
  const built = run(install, process.execPath, [cli, "deploy", "--dry-run"]);
  run(install, process.execPath, [cli, "deploy", "--status", "--dry-run"]);
  const migrations = run(install, process.execPath, [
    join(install, "node_modules/wrangler/bin/wrangler.js"),
    "d1",
    "migrations",
    "list",
    "DB",
    "--local",
  ]);

  const topology = JSON.parse(readFileSync(join(install, ".infrared/topology.json"), "utf8")) as {
    hash: string;
  };
  const bundle = readFileSync(join(install, ".infrared/out/dashboard/index.js"), "utf8");
  if (!bundle.includes(topology.hash)) fail("the Worker doesn't carry the install's topology");
  const own = JSON.parse(readFileSync("src/generated/topology.json", "utf8")) as { hash: string };
  if (own.hash !== topology.hash && bundle.includes(own.hash)) {
    fail("the Worker carries this repository's topology");
  }
  const exportAt = bundle.lastIndexOf("export {");
  const exported = exportAt === -1 ? "" : bundle.slice(exportAt + 8, bundle.indexOf("}", exportAt));
  const names = new Set(exported.split(",").map((part) => part.trim().split(" as ").pop()?.trim()));
  for (const name of [...WORKFLOW_CLASSES, "default"]) {
    if (!names.has(name)) fail(`the Worker doesn't export ${name}`);
  }
  if (!existsSync(join(install, ".infrared/out/status/index.js"))) {
    fail("the status Worker didn't bundle");
  }
  for (const assets of [".infrared/web", ".infrared/status-assets"]) {
    if (!existsSync(join(install, assets, "icons", ICON))) {
      fail(`the install's icon isn't in ${assets}`);
    }
  }
  if (!migrations.includes("0001_monitoring_cycle.sql")) {
    fail("Wrangler can't find the migrations in the package");
  }
  console.log(built.split("\n").find((line) => line.startsWith("Built ")) ?? "");
  console.log(
    `Package check passed: an install started by npm create infrared, with getinfrared installed by npm from its packed tarball and Wrangler ${wrangler}, bundles both Workers with infrared deploy --dry-run, with its own topology, icons, the four Workflow classes and the migrations.`,
  );
} finally {
  rmSync(install, { recursive: true, force: true });
  rmSync(packs, { recursive: true, force: true });
}
