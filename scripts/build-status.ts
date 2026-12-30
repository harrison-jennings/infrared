/**
 * Prepares the status Worker's static assets: Geist from node_modules and the site icons from
 * public/icons, copied into status/public so the page loads nothing from anywhere else.
 *
 * Usage: node scripts/build-status.ts
 */
import { cpSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";

const fonts = "status/public/assets/fonts";
mkdirSync(fonts, { recursive: true });
cpSync(
  "node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2",
  join(fonts, "geist.woff2"),
);
cpSync(
  "node_modules/@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2",
  join(fonts, "geist-mono.woff2"),
);

const icons = "status/public/icons";
mkdirSync(icons, { recursive: true });
for (const file of readdirSync("public/icons"))
  cpSync(join("public/icons", file), join(icons, file));

console.log(`Status assets ready in status/public (${String(readdirSync(icons).length)} icons)`);
