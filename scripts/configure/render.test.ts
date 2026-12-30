import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { statusWorkerName, workflowNames } from "../../src/shared/names.ts";
import { parseJsonc } from "./jsonc.ts";
import {
  InstallConfigError,
  PACKAGE_LAYOUT,
  parseInstallConfig,
  renderConfigs,
  type InstallConfig,
} from "./render.ts";

const exampleText = readFileSync("config/infrared.example.jsonc", "utf8");
const example = parseInstallConfig(exampleText);

function problemsFor(change: (config: InstallConfig) => void): string[] {
  const config = parseJsonc(exampleText) as InstallConfig;
  change(config);
  try {
    parseInstallConfig(JSON.stringify(config));
  } catch (error) {
    if (error instanceof InstallConfigError) return error.problems;
    throw error;
  }
  return [];
}

interface D1 {
  database_id: string;
}
interface Kv {
  id: string;
}
interface Route {
  pattern: string;
  custom_domain: boolean;
}
interface WorkerConfig {
  main: string;
  alias?: Record<string, string>;
  assets: { directory?: string };
  routes: Route[];
  workflows: { name: string }[];
  vars: Record<string, string>;
  d1_databases: (D1 & { migrations_dir?: string })[];
  previews: { d1_databases: D1[]; vars: Record<string, string> };
}
interface StatusConfig {
  name: string;
  main: string;
  assets: { directory: string };
  routes: Route[];
  kv_namespaces: Kv[];
  previews: { kv_namespaces: Kv[] };
}

function rendered(install: InstallConfig = example) {
  const files = renderConfigs(install);
  return {
    worker: parseJsonc(files["wrangler.jsonc"] ?? "") as WorkerConfig,
    status: parseJsonc(files["status/wrangler.jsonc"] ?? "") as StatusConfig,
    migrations: parseJsonc(files["wrangler.preview-migrations.jsonc"] ?? "") as {
      d1_databases: D1[];
    },
  };
}

describe("parseJsonc", () => {
  it("removes comments and trailing commas outside strings", () => {
    expect(
      parseJsonc(`// heading
      { "a": [1, 2,], /* note */ "b": { "c": "d", }, }`),
    ).toEqual({ a: [1, 2], b: { c: "d" } });
  });

  it("leaves comment markers, commas and escaped quotes inside strings alone", () => {
    expect(parseJsonc(String.raw`{ "url": "https://x.example/a", "s": "a \" // b,]" }`)).toEqual({
      url: "https://x.example/a",
      s: 'a " // b,]',
    });
  });

  it("rejects what isn't JSON once comments are gone", () => {
    expect(() => parseJsonc("{ a: 1 }")).toThrow(SyntaxError);
    expect(() => parseJsonc('{ "a": 1 /* open')).toThrow("Unterminated block comment");
  });
});

describe("install settings", () => {
  it("accepts the example and this repository's own settings", () => {
    expect(example.name).toBe("infrared");
    expect(() => parseInstallConfig(readFileSync("infrared.jsonc", "utf8"))).not.toThrow();
  });

  it.each([
    [
      "an unknown property",
      (c) => ((c as unknown as Record<string, unknown>).extra = 1),
      'unknown property "extra"',
    ],
    [
      "a hostname with a scheme",
      (c: InstallConfig) => (c.dashboard.domain = "https://ops.example.com"),
      "/dashboard/domain",
    ],
    ["a Worker name with capitals", (c: InstallConfig) => (c.name = "Infrared"), "/name"],
    [
      "a team domain that isn't Access",
      (c: InstallConfig) => (c.access.teamDomain = "https://example.com"),
      "/access/teamDomain",
    ],
    [
      "Previews on the production database",
      (c: InstallConfig) => (c.previews.database.id = c.production.database.id),
      "/previews/database",
    ],
    [
      "Previews on the production namespace",
      (c: InstallConfig) => (c.previews.statusKv = c.production.statusKv),
      "/previews/statusKv",
    ],
    [
      "the status page on the dashboard's domain",
      (c: InstallConfig) => (c.statusPage.domain = c.dashboard.domain),
      "/statusPage/domain",
    ],
    ["a missing section", (c) => delete (c as Partial<InstallConfig>).access, "(root)"],
  ])("rejects %s", (_, change, expected) => {
    expect(problemsFor(change).join("\n")).toContain(expected);
  });

  it("reports text that isn't JSONC as a settings problem", () => {
    expect(() => parseInstallConfig("{ name: infrared }")).toThrow(InstallConfigError);
  });
});

describe("renderConfigs", () => {
  it("names the status Worker and the Workflows after the install", () => {
    const install = { ...example, name: "infrared-trial" };
    const { worker, status } = rendered(install);
    expect(status.name).toBe(statusWorkerName("infrared-trial"));
    expect(status.name).toBe("infrared-trial-status");
    expect(worker.workflows.map((workflow) => workflow.name)).toEqual(
      Object.values(workflowNames("infrared-trial")),
    );
    expect(worker.workflows[0]?.name).toBe("infrared-trial-monitor-cycle");
  });

  it("serves the dashboard and status page on their own domains", () => {
    const { worker, status } = rendered();
    expect(worker.routes).toEqual([{ pattern: "ops.example.com", custom_domain: true }]);
    expect(worker.vars.DASHBOARD_ORIGIN).toBe("https://ops.example.com");
    expect(status.routes).toEqual([{ pattern: "status.example.com", custom_domain: true }]);
  });

  it("gives Previews their own database, namespace and Access audience", () => {
    const { worker, status, migrations } = rendered();
    expect(worker.d1_databases[0]?.database_id).toBe(example.production.database.id);
    expect(worker.previews.d1_databases[0]?.database_id).toBe(example.previews.database.id);
    expect(migrations.d1_databases[0]?.database_id).toBe(example.previews.database.id);
    expect(worker.vars.ACCESS_AUD).toBe(example.access.aud);
    expect(worker.previews.vars.ACCESS_AUD).toBe(example.access.previewAud);
    expect(worker.previews.vars.ENVIRONMENT).toBe("preview");
    expect(status.kv_namespaces[0]?.id).toBe(example.production.statusKv);
    expect(status.previews.kv_namespaces[0]?.id).toBe(example.previews.statusKv);
  });

  it("has Previews refuse every request until the Preview audience tag is set", () => {
    const { worker } = rendered({
      ...example,
      access: { teamDomain: example.access.teamDomain, aud: example.access.aud },
    });
    expect(worker.previews.vars.ACCESS_AUD).toBe("");
    expect(worker.vars.ACCESS_PREVIEW_AUD).toBe("");
    expect(worker.vars.ACCESS_AUD).toBe(example.access.aud);
  });

  it("greets without a name when none is set", () => {
    const { dashboard, ...rest } = example;
    const { worker } = rendered({ ...rest, dashboard: { domain: dashboard.domain } });
    expect(worker.vars.DISPLAY_NAME).toBe("");
  });

  it("keeps values that need escaping intact", () => {
    const { worker } = rendered({ ...example, alerts: { from: 'Ops "on call" <a@example.com>' } });
    expect(worker.vars.ALERT_FROM).toBe('Ops "on call" <a@example.com>');
  });

  it("marks every file as generated", () => {
    for (const text of Object.values(renderConfigs(example))) {
      expect(text.startsWith("// Generated from infrared.jsonc by npm run configure")).toBe(true);
    }
  });

  it("matches the files on disk, which npm run configure wrote from infrared.jsonc", () => {
    const files = renderConfigs(parseInstallConfig(readFileSync("infrared.jsonc", "utf8")));
    for (const [path, text] of Object.entries(files)) {
      expect(readFileSync(path, "utf8"), path).toBe(text);
    }
  });
});

describe("the package layout", () => {
  const files = renderConfigs(example, PACKAGE_LAYOUT);
  const worker = parseJsonc(files["wrangler.jsonc"] ?? "") as WorkerConfig;
  const status = parseJsonc(files[".infrared/status.wrangler.jsonc"] ?? "") as StatusConfig;
  const migrations = parseJsonc(files[".infrared/preview-migrations.wrangler.jsonc"] ?? "") as {
    d1_databases: (D1 & { migrations_dir: string })[];
  };

  it("keeps the dashboard Worker's config at the install's root, for wrangler secret put", () => {
    expect(Object.keys(files).sort()).toEqual([
      ".infrared/preview-migrations.wrangler.jsonc",
      ".infrared/status.wrangler.jsonc",
      "wrangler.jsonc",
    ]);
  });

  it("bundles the published Workers with the install's compiled topology", () => {
    expect(worker.main).toBe("./node_modules/getinfrared/worker/index.js");
    expect(worker.alias).toEqual({ "@getinfrared/topology": "./.infrared/topology.json" });
    expect(status.main).toBe("../node_modules/getinfrared/status/index.js");
  });

  it("serves the assets infrared build assembles and applies the package's migrations", () => {
    expect(worker.assets.directory).toBe("./.infrared/web");
    expect(status.assets.directory).toBe("../.infrared/status-assets");
    expect(worker.d1_databases[0]?.migrations_dir).toBe("./node_modules/getinfrared/migrations");
    expect(migrations.d1_databases[0]?.migrations_dir).toBe(
      "../node_modules/getinfrared/migrations",
    );
  });

  it("leaves the repository layout to Vite, with no alias or assets directory", () => {
    const { worker: repository } = rendered();
    expect(repository.alias).toBeUndefined();
    expect(repository.assets.directory).toBeUndefined();
    expect(repository.main).toBe("./src/worker/index.ts");
  });
});
