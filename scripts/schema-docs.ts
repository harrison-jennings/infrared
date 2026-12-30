/**
 * Rewrites the generated sections of docs/reference/topology.md and docs/reference/infrared-jsonc.md
 * from their schemas in config/. Run it after changing a schema; a test fails while a page is out
 * of date.
 *
 * Usage: npm run docs:schemas
 */
import { readFileSync, writeFileSync } from "node:fs";
import { REFERENCES, withReference } from "./schema/render.ts";

for (const reference of REFERENCES) {
  writeFileSync(
    reference.path,
    await withReference(readFileSync(reference.path, "utf8"), reference),
  );
  console.log(`${reference.path} written`);
}
