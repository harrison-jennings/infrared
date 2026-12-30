import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { RETENTION } from "../src/shared/budget.ts";

/**
 * Guards the Worker configuration against changes that would break the free-tier and
 * least-privilege boundaries. These resources are deliberately absent; adding one must be a
 * conscious decision that also updates this test and the cost documentation.
 */

function readWranglerConfig(path = "wrangler.jsonc"): Record<string, unknown> {
  const result: { config?: unknown; error?: ts.Diagnostic } = ts.parseConfigFileTextToJson(
    path,
    readFileSync(path, "utf8"),
  );
  if (result.error !== undefined) {
    const message = ts.flattenDiagnosticMessageText(result.error.messageText, "\n");
    throw new Error(`Unable to parse ${path}: ${message}`);
  }
  return result.config as Record<string, unknown>;
}

const config = readWranglerConfig();

describe("Worker configuration", () => {
  it.each([
    ["r2_buckets", "R2 object storage"],
    ["durable_objects", "Durable Objects"],
  ])("does not bind %s (%s)", (key) => {
    expect(config).not.toHaveProperty(key);
  });

  it("does not consume a top-level Cron Trigger", () => {
    const triggers = config.triggers as { crons?: unknown[] } | undefined;
    expect(triggers?.crons ?? []).toHaveLength(0);
  });

  it("keeps the workers.dev route disabled", () => {
    expect(config.workers_dev).toBe(false);
  });

  it("routes same-zone checks through Cloudflare's public front door", () => {
    expect(config.compatibility_flags).toContain("global_fetch_strictly_public");
  });

  it("exposes version metadata for the System view", () => {
    expect(config.version_metadata).toEqual({ binding: "CF_VERSION_METADATA" });
  });

  it("binds exactly one D1 database", () => {
    expect(config.d1_databases).toHaveLength(1);
  });

  it("schedules the monitoring cycle every minute, provider reads every 5, and the GitHub reconcile and Cloudflare read every 15, with short retention", () => {
    const workflows = config.workflows as {
      class_name?: string;
      schedules?: string[];
      default_retention?: { success_retention?: string; error_retention?: string };
    }[];
    expect(workflows.map((workflow) => [workflow.class_name, workflow.schedules])).toEqual([
      ["MonitorCycle", ["* * * * *"]],
      ["ProviderStatus", ["*/5 * * * *"]],
      ["GitHubReconcile", ["*/15 * * * *"]],
      ["CloudflareRead", ["*/15 * * * *"]],
    ]);
    for (const workflow of workflows) {
      expect(workflow.default_retention?.success_retention).toBe(
        `${String(RETENTION.workflowInstanceSuccessDays)} day`,
      );
      expect(workflow.default_retention?.error_retention).toBe(
        `${String(RETENTION.workflowInstanceErrorDays)} days`,
      );
    }
  });

  it("keeps the GitHub App's settings and the Cloudflare token out of the configuration's vars", () => {
    for (const name of [
      "GITHUB_APP_ID",
      "GITHUB_APP_PRIVATE_KEY",
      "GITHUB_WEBHOOK_SECRET",
      "CLOUDFLARE_API_TOKEN",
    ]) {
      expect(config.vars ?? {}).not.toHaveProperty(name);
    }
  });

  it("keeps the kill switch, Resend key and recipients as secrets", () => {
    const secrets = config.secrets as { required?: string[] } | undefined;
    expect(secrets?.required).toEqual(
      expect.arrayContaining(["MONITORING_ENABLED", "RESEND_API_KEY", "ALERT_RECIPIENTS_JSON"]),
    );
    for (const name of secrets?.required ?? []) {
      expect(config.vars ?? {}).not.toHaveProperty(name);
    }
  });

  it("runs the Worker first only for the API and the hooks outside Access", () => {
    const assets = config.assets as { run_worker_first?: string[] } | undefined;
    expect(assets?.run_worker_first).toEqual(["/api/*", "/hooks/*"]);
    expect(config.vars ?? {}).not.toHaveProperty("RESEND_WEBHOOK_SECRET");
  });

  it("limits plain-text variables to non-sensitive settings", () => {
    expect(Object.keys(config.vars ?? {}).sort()).toEqual([
      "ACCESS_AUD",
      "ACCESS_PREVIEW_AUD",
      "ACCESS_TEAM_DOMAIN",
      "ALERT_FROM",
      "DASHBOARD_ORIGIN",
      "DISPLAY_NAME",
      "ENVIRONMENT",
      "UPDATE_CHECK",
      "WORKER_NAME",
    ]);
  });

  it("serves production only on the custom domain", () => {
    expect(config.routes).toEqual([
      { pattern: "dev-ops.harrisonjennings.au", custom_domain: true },
    ]);
  });
});

describe("Provisioning values", () => {
  it.each(["wrangler.jsonc", "wrangler.preview-migrations.jsonc"])(
    "%s contains no pending placeholders",
    (path) => {
      expect(readFileSync(path, "utf8")).not.toMatch(/PENDING_[A-Z_]+/);
    },
  );
});

describe("Preview configuration", () => {
  interface D1Binding {
    binding: string;
    database_name: string;
    database_id: string;
  }
  const previews = config.previews as {
    d1_databases?: D1Binding[];
    vars?: Record<string, string>;
    workflows?: unknown;
  };
  const production = (config.d1_databases as D1Binding[])[0];

  it("binds Previews to a separate database", () => {
    const [preview] = previews.d1_databases ?? [];
    expect(preview?.binding).toBe("DB");
    expect(preview?.database_name).not.toBe(production?.database_name);
    expect(preview?.database_id).not.toBe(production?.database_id);
  });

  it("labels Previews as the preview environment", () => {
    expect(previews.vars?.ENVIRONMENT).toBe("preview");
    expect((config.vars as Record<string, string>).ENVIRONMENT).toBe("production");
  });

  it("never gives Previews the monitoring Workflow", () => {
    expect(previews).not.toHaveProperty("workflows");
  });

  it("keeps the preview migration config pointed at the Preview database", () => {
    const migrations = readWranglerConfig("wrangler.preview-migrations.jsonc");
    const [target] = migrations.d1_databases as (D1Binding & { migrations_dir: string })[];
    const [preview] = previews.d1_databases ?? [];
    expect(target?.database_name).toBe(preview?.database_name);
    expect(target?.database_id).toBe(preview?.database_id);
    expect(target?.migrations_dir).toBe("./migrations");
  });

  it("uses the same Access team domain as production, with its own audience tag", () => {
    const vars = config.vars as Record<string, string>;
    expect(previews.vars?.ACCESS_TEAM_DOMAIN).toBe(vars.ACCESS_TEAM_DOMAIN);
    expect(previews.vars?.ACCESS_AUD).toMatch(/^[0-9a-f]{64}$/);
    expect(previews.vars?.ACCESS_AUD).not.toBe(vars.ACCESS_AUD);
  });

  it("declares no token-like plain-text variables", () => {
    const vars = (config.vars ?? {}) as Record<string, unknown>;
    const tokenLike = Object.keys(vars).filter((name) =>
      /token|secret|key|password|credential/i.test(name),
    );
    expect(tokenLike).toEqual([]);
  });
});
