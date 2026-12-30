import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // The install's compiled topology (src/worker/topology.ts).
    alias: {
      "@getinfrared/topology": fileURLToPath(
        new URL("./src/generated/topology.json", import.meta.url),
      ),
      // The demo's in-page server, which its tests start in Node.
      "@infrared/demo-server": fileURLToPath(
        new URL("./src/demo/server/index.ts", import.meta.url),
      ),
    },
  },
  test: {
    projects: [
      {
        // The root's alias for the compiled topology, which the demo's server imports.
        extends: true,
        test: {
          name: "node",
          environment: "node",
          include: [
            "test/**/*.test.ts",
            "scripts/**/*.test.ts",
            "src/cli/**/*.test.ts",
            "src/create/**/*.test.ts",
            "src/demo/**/*.test.ts",
            "src/shared/**/*.test.ts",
            "src/web/**/*.test.ts",
            "status/**/*.test.ts",
            "site/worker/**/*.test.ts",
            "site/src/**/*.test.ts",
          ],
        },
      },
      {
        plugins: [
          cloudflareTest(async () => ({
            wrangler: { configPath: "./wrangler.jsonc" },
            miniflare: {
              bindings: {
                // Scheduled checks stay off unless a test opts in explicitly.
                MONITORING_ENABLED: "false",
                RESEND_API_KEY: "re_test_not_a_real_key",
                ALERT_RECIPIENTS_JSON: '["alerts@example.com"]',
                // A test-only signing secret for Resend's delivery webhooks.
                RESEND_WEBHOOK_SECRET: "whsec_aW5mcmFyZWQtdGVzdC13ZWJob29rLXNpZ25pbmcta2V5",
                TEST_MIGRATIONS: await readD1Migrations("./migrations"),
              },
              // Automated tests never reach the network: every real outbound request fails.
              outboundService: () =>
                new Response("Outbound requests are blocked in tests", { status: 599 }),
            },
          })),
        ],
        test: {
          name: "workers",
          include: ["src/worker/**/*.test.ts"],
          setupFiles: ["./src/worker/test/setup.ts"],
        },
      },
    ],
  },
});
