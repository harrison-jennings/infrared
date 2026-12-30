/**
 * Writes THIRD_PARTY_NOTICES.md: the licences of the packages, fonts and marks infrared ships with.
 * Run it after changing production dependencies; a test fails while the file is out of date.
 *
 * Usage: node scripts/third-party-notices.ts
 */
import { writeFileSync } from "node:fs";
import { renderNotices, shippedPackages } from "./notices/notices.ts";

writeFileSync("THIRD_PARTY_NOTICES.md", renderNotices());
console.log(`THIRD_PARTY_NOTICES.md written (${String(shippedPackages(".").length)} packages)`);
