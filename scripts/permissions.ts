/**
 * Rewrites the connectors' section of docs/reference/permissions.md from their manifests in
 * src/shared/connectors.ts. Run it after changing a manifest; a test fails while the page is out of
 * date.
 *
 * Usage: npm run docs:permissions
 */
import { readFileSync, writeFileSync } from "node:fs";
import { withConnectors } from "./permissions/render.ts";

const PATH = "docs/reference/permissions.md";
writeFileSync(PATH, await withConnectors(readFileSync(PATH, "utf8"), PATH));
console.log(`${PATH} written`);
