import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { contentSecurityPolicy, DEMO_POLICY } from "./scripts/vite/content-security-policy.ts";

const { version = "0.0.0" } = JSON.parse(readFileSync("package.json", "utf8")) as {
  version?: string;
};
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/**
 * The in-browser demo: the dashboard, with infrared's Worker code answering its API in the page
 * over the demo topology's sample data. Static files only, served under /demo/ (npm run build:demo
 * writes dist/demo).
 */
export default defineConfig({
  root: here("./src/demo"),
  base: "/demo/",
  publicDir: here("./public"),
  // Its own, so the dashboard's dev server can run beside it without mixing pre-bundled packages.
  cacheDir: here("./node_modules/.vite-demo"),
  plugins: [react(), contentSecurityPolicy(DEMO_POLICY)],
  define: { __INFRARED_VERSION__: JSON.stringify(version) },
  resolve: {
    alias: {
      // Compiled from config/topology.demo.yml by the demo's npm scripts.
      "@getinfrared/topology": here("./src/generated/topology.demo.json"),
      "@infrared/demo-server": here("./src/demo/server/index.ts"),
    },
  },
  server: { fs: { allow: [here(".")] } },
  build: { outDir: here("./dist/demo"), emptyOutDir: true },
});
