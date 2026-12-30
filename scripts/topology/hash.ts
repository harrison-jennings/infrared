import { createHash } from "node:crypto";

/** The SHA-256 of a text, in hex. The browser's stand-in is hash.browser.ts. */
export function sha256Hex(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}
