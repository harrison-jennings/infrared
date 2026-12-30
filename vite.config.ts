import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { contentSecurityPolicy } from "./scripts/vite/content-security-policy.ts";

const { version = "0.0.0" } = JSON.parse(readFileSync("package.json", "utf8")) as {
  version?: string;
};

export default defineConfig({
  plugins: [react(), cloudflare(), contentSecurityPolicy()],
  // The dashboard's page only: the demo's (src/demo/index.html) has its own config.
  optimizeDeps: { entries: ["index.html"] },
  // infrared's release version (src/shared/version.ts).
  define: { __INFRARED_VERSION__: JSON.stringify(version) },
  resolve: {
    // The install's compiled topology (src/worker/topology.ts).
    alias: {
      "@getinfrared/topology": fileURLToPath(
        new URL("./src/generated/topology.json", import.meta.url),
      ),
    },
  },
});
