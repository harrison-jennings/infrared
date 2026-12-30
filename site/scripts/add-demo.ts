// Puts the in-browser demo (npm run build:demo, which writes ../dist/demo for the base path /demo/)
// into the built site at /demo/. Run by the root package's site:build after Astro builds the site.

import { cpSync, existsSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const site = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const from = resolve(site, "../dist/demo");
const to = join(site, "dist/demo");

if (!existsSync(join(from, "index.html")))
  throw new Error("No demo build at dist/demo: run npm run build:demo first.");
if (!existsSync(join(site, "dist/index.html")))
  throw new Error("No site build at site/dist: run astro build first.");

rmSync(to, { recursive: true, force: true });
cpSync(from, to, { recursive: true });
// The dashboard's own _headers comes along from public/. Only the site's top-level _headers applies,
// and the Worker sets the demo's headers (site/worker/index.ts), so this copy would only be served as
// a file.
rmSync(join(to, "_headers"));

console.log("added the demo at /demo/");
