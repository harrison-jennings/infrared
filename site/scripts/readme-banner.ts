// Writes the README's banner in both themes to .github/readme/ (src/og/banner.ts draws it). The
// files are committed, since GitHub shows them from the repository; a test fails while they're out of
// date. Run by the root package's site:banner script.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { renderBanner } from "../src/og/banner.ts";

export const BANNER_DIR = ".github/readme";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
mkdirSync(join(repo, BANNER_DIR), { recursive: true });
for (const theme of ["dark", "light"] as const) {
  writeFileSync(join(repo, BANNER_DIR, `banner-${theme}.svg`), await renderBanner(theme));
}
console.log(`wrote the README's banner to ${BANNER_DIR}/`);
