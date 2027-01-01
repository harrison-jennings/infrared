import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseJsonc } from "../../scripts/configure/jsonc.ts";
import { parseInstallConfig } from "../../scripts/configure/render.ts";
import { buildInstall } from "./build.ts";
import { runDoctor, type Check } from "./doctor.ts";
import { main } from "./main.ts";
import type { RunResult, Wrangler } from "./wrangler.ts";

const example = parseInstallConfig(readFileSync("config/infrared.example.jsonc", "utf8"));
let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "infrared-cli-"));
  copyFileSync("config/infrared.example.jsonc", join(root, "infrared.jsonc"));
  copyFileSync("config/topology.example.yml", join(root, "topology.yml"));
  // A stand-in package: just the folders build copies from.
  const pkg = join(root, "node_modules/getinfrared");
  mkdirSync(join(pkg, "web/icons"), { recursive: true });
  writeFileSync(join(pkg, "web/index.html"), "<!doctype html>");
  writeFileSync(join(pkg, "web/icons/infrared.svg"), "<svg/>");
  mkdirSync(join(pkg, "status/public/assets"), { recursive: true });
  writeFileSync(join(pkg, "status/public/assets/status.css"), "");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("buildInstall", () => {
  it("writes the config, topology and assets an install deploys from", () => {
    mkdirSync(join(root, "icons"));
    writeFileSync(join(root, "icons/site.svg"), "<svg/>");
    const result = buildInstall(root, join(root, "node_modules/getinfrared"));

    expect(result.files.sort()).toEqual([
      ".infrared/preview-migrations.wrangler.jsonc",
      ".infrared/status.wrangler.jsonc",
      ".infrared/topology.json",
      "wrangler.jsonc",
    ]);
    const worker = parseJsonc(readFileSync(join(root, "wrangler.jsonc"), "utf8")) as {
      main: string;
      alias: Record<string, string>;
    };
    expect(worker.main).toBe("./node_modules/getinfrared/worker/index.js");
    expect(worker.alias["@getinfrared/topology"]).toBe("./.infrared/topology.json");
    expect(JSON.parse(readFileSync(join(root, ".infrared/topology.json"), "utf8"))).toMatchObject({
      hash: result.topology.hash,
    });
    for (const assets of [".infrared/web", ".infrared/status-assets"]) {
      expect(existsSync(join(root, assets, "icons/site.svg"))).toBe(true);
    }
    expect(existsSync(join(root, ".infrared/web/icons/infrared.svg"))).toBe(true);
    expect(result.lines[0]).toMatch(/^Built infrared from infrared\.jsonc and topology\.yml/);
  });

  it("warns about a provider declared with its built-in status page", () => {
    const path = join(root, "topology.yml");
    const topology = readFileSync(path, "utf8").replace(
      "  fly:\n",
      "  npm:\n    name: npm\n    statuspage: https://status.npmjs.org\n  fly:\n",
    );
    writeFileSync(path, topology);
    const result = buildInstall(root, join(root, "node_modules/getinfrared"));
    expect(result.warnings).toContain(
      '  Warning: Provider "npm" is built in, so its entry under providers is ignored and can be removed.',
    );
  });

  it("replaces assets left by an earlier build", () => {
    mkdirSync(join(root, ".infrared/web"), { recursive: true });
    writeFileSync(join(root, ".infrared/web/stale.js"), "");
    buildInstall(root, join(root, "node_modules/getinfrared"));
    expect(existsSync(join(root, ".infrared/web/stale.js"))).toBe(false);
  });

  it("says what's missing", () => {
    rmSync(join(root, "topology.yml"));
    expect(() => buildInstall(root, join(root, "node_modules/getinfrared"))).toThrow(
      "topology.yml is missing.",
    );
    rmSync(join(root, "infrared.jsonc"));
    expect(() => buildInstall(root, join(root, "node_modules/getinfrared"))).toThrow(
      "infrared.jsonc is missing.",
    );
  });
});

const ok = (stdout: unknown): RunResult => ({
  code: 0,
  stdout: JSON.stringify(stdout),
  stderr: "",
});

function fakeWrangler(overrides: Partial<Record<string, RunResult>> = {}): Wrangler {
  const answers: Record<string, RunResult> = {
    "d1 list": ok([
      { uuid: example.production.database.id, name: example.production.database.name },
      { uuid: example.previews.database.id, name: example.previews.database.name },
    ]),
    "kv namespace": ok([
      { id: example.production.statusKv, title: "infrared-status" },
      { id: example.previews.statusKv, title: "infrared-status-preview" },
    ]),
    "secret list": ok([
      { name: "MONITORING_ENABLED" },
      { name: "RESEND_API_KEY" },
      { name: "ALERT_RECIPIENTS_JSON" },
    ]),
    ...overrides,
  };
  return (args) => {
    const key = args.slice(0, 2).join(" ");
    return Promise.resolve(answers[key] ?? { code: 1, stdout: "", stderr: "unexpected" });
  };
}

const loginUrl = (aud: string) =>
  `${example.access.teamDomain}/cdn-cgi/access/login/${example.dashboard.domain}?kid=${aud}&redirect_url=%2F`;

function fakeFetch(answers: Record<string, Response | Error>): typeof fetch {
  return (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const answer = answers[url];
    if (answer === undefined) return Promise.reject(new Error(`unexpected ${url}`));
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer.clone());
  };
}

const healthy = (): Record<string, Response | Error> => ({
  [`https://${example.dashboard.domain}/`]: new Response(null, {
    status: 302,
    headers: { location: loginUrl(example.access.aud) },
  }),
  [`https://${example.dashboard.domain}/hooks/github`]: new Response(null, { status: 405 }),
  [`https://${example.statusPage.domain}/`]: new Response("ok", { status: 200 }),
});

const byName = (checks: Check[]) => Object.fromEntries(checks.map((check) => [check.name, check]));

describe("runDoctor", () => {
  it("passes a healthy install", async () => {
    const checks = await runDoctor({ root, wrangler: fakeWrangler(), fetch: fakeFetch(healthy()) });
    expect(checks.filter((check) => check.status !== "pass")).toEqual([]);
    expect(checks.map((check) => check.name)).toEqual([
      "Settings",
      "Topology",
      "Production database",
      "Preview database",
      "Status namespace",
      "Preview status namespace",
      "Secrets",
      "Dashboard behind Access",
      "Webhooks",
      "Status page",
    ]);
  });

  it("stops at settings that don't parse", async () => {
    writeFileSync(join(root, "infrared.jsonc"), "{ nope");
    const checks = await runDoctor({ root, wrangler: fakeWrangler(), fetch: fakeFetch({}) });
    expect(checks).toHaveLength(1);
    expect(checks[0]).toMatchObject({ name: "Settings", status: "fail" });
  });

  it("names missing resources and secrets", async () => {
    const checks = byName(
      await runDoctor({
        root,
        wrangler: fakeWrangler({
          "d1 list": ok([{ uuid: example.production.database.id, name: "renamed" }]),
          "kv namespace": ok([]),
          "secret list": ok([{ name: "MONITORING_ENABLED" }]),
        }),
        fetch: fakeFetch(healthy()),
      }),
    );
    expect(checks["Production database"]?.detail).toContain("is renamed, not infrared");
    expect(checks["Preview database"]?.status).toBe("fail");
    expect(checks["Status namespace"]?.status).toBe("fail");
    expect(checks.Secrets?.detail).toBe("Not set: RESEND_API_KEY, ALERT_RECIPIENTS_JSON.");
  });

  it("warns before the first deploy, and fails when secrets can't be read", async () => {
    for (const [stderr, status] of [
      [`Worker "${example.name}" not found.`, "warn"],
      ["fetch failed", "fail"],
    ] as const) {
      const checks = byName(
        await runDoctor({
          root,
          wrangler: fakeWrangler({ "secret list": { code: 1, stdout: "", stderr } }),
          fetch: fakeFetch(healthy()),
        }),
      );
      expect(checks.Secrets?.status).toBe(status);
    }
  });

  it("asks for a Wrangler login when it can't list resources", async () => {
    const checks = byName(
      await runDoctor({
        root,
        wrangler: fakeWrangler({ "d1 list": { code: 1, stdout: "", stderr: "not logged in" } }),
        fetch: fakeFetch(healthy()),
      }),
    );
    expect(checks.Cloudflare?.detail).toContain("npx wrangler login");
  });

  it("catches a dashboard outside Access, or behind the wrong application", async () => {
    const open = healthy();
    open[`https://${example.dashboard.domain}/`] = new Response("hi", { status: 200 });
    const wrong = healthy();
    wrong[`https://${example.dashboard.domain}/`] = new Response(null, {
      status: 302,
      headers: { location: loginUrl("f".repeat(64)) },
    });
    for (const [answers, expected] of [
      [open, "without sending visitors"],
      [wrong, "different audience tag"],
    ] as const) {
      const checks = byName(
        await runDoctor({ root, wrangler: fakeWrangler(), fetch: fakeFetch(answers) }),
      );
      expect(checks["Dashboard behind Access"]?.status).toBe("fail");
      expect(checks["Dashboard behind Access"]?.detail).toContain(expected);
    }
  });

  it("passes webhooks on an install without the GitHub App", async () => {
    const answers = healthy();
    answers[`https://${example.dashboard.domain}/hooks/github`] = new Response(null, {
      status: 404,
    });
    const checks = byName(
      await runDoctor({ root, wrangler: fakeWrangler(), fetch: fakeFetch(answers) }),
    );
    expect(checks.Webhooks?.status).toBe("pass");
  });

  it("warns when the webhooks answer like nothing is deployed", async () => {
    const answers = healthy();
    answers[`https://${example.dashboard.domain}/hooks/github`] = new Response(null, {
      status: 522,
    });
    const checks = byName(
      await runDoctor({ root, wrangler: fakeWrangler(), fetch: fakeFetch(answers) }),
    );
    expect(checks.Webhooks?.status).toBe("warn");
  });

  it("catches webhooks behind Access and a status page behind Access", async () => {
    const answers = healthy();
    answers[`https://${example.dashboard.domain}/hooks/github`] = new Response(null, {
      status: 302,
      headers: { location: loginUrl(example.access.aud) },
    });
    answers[`https://${example.statusPage.domain}/`] = new Response(null, {
      status: 302,
      headers: { location: "https://other.cloudflareaccess.com/cdn-cgi/access/login/x" },
    });
    const checks = byName(
      await runDoctor({ root, wrangler: fakeWrangler(), fetch: fakeFetch(answers) }),
    );
    expect(checks.Webhooks?.detail).toContain("add a Bypass application");
    expect(checks["Status page"]?.detail).toContain("must be public");
  });

  it("reads a redirect as Access only when it goes to a cloudflareaccess.com host", async () => {
    const answers = healthy();
    answers[`https://${example.statusPage.domain}/`] = new Response(null, {
      status: 302,
      headers: { location: "https://elsewhere.example.com/?next=team.cloudflareaccess.com" },
    });
    const checks = byName(
      await runDoctor({ root, wrangler: fakeWrangler(), fetch: fakeFetch(answers) }),
    );
    expect(checks["Status page"]).toMatchObject({ status: "warn" });
    expect(checks["Status page"]?.detail).toContain("answered 302");
  });

  it("reports an address that doesn't answer", async () => {
    const answers = healthy();
    answers[`https://${example.statusPage.domain}/`] = new Error("getaddrinfo ENOTFOUND");
    const checks = byName(
      await runDoctor({ root, wrangler: fakeWrangler(), fetch: fakeFetch(answers) }),
    );
    expect(checks["Status page"]).toMatchObject({ status: "fail" });
    expect(checks["Status page"]?.detail).toContain("ENOTFOUND");
  });
});

describe("main", () => {
  let calls: string[];
  let output: string[];
  /** Records each call; the Preview database holds `checks` checks. */
  const recording =
    (failOn?: string, checks = 0): Wrangler =>
    (args) => {
      const line = args.join(" ");
      calls.push(line);
      return Promise.resolve({
        code: failOn && line.startsWith(failOn) ? 1 : 0,
        stdout: line.includes("SELECT COUNT(*)")
          ? JSON.stringify([{ results: [{ n: checks }] }])
          : "",
        stderr: "",
      });
    };
  const PREVIEW_CONFIG = ".infrared/preview-migrations.wrangler.jsonc";
  const COUNT = `d1 execute PREVIEW_DB --remote --config ${PREVIEW_CONFIG} --json --command SELECT COUNT(*) AS n FROM check_results`;
  const SEED = `d1 execute PREVIEW_DB --remote --config ${PREVIEW_CONFIG} --yes --file .infrared/seed.sql`;

  beforeEach(() => {
    calls = [];
    output = [];
    vi.stubEnv("INFRARED_PACKAGE_DIR", join(root, "node_modules/getinfrared"));
    const capture = (...parts: unknown[]) => {
      output.push(parts.join(" "));
    };
    vi.spyOn(console, "log").mockImplementation(capture);
    vi.spyOn(console, "warn").mockImplementation(capture);
    vi.spyOn(console, "error").mockImplementation(capture);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("migrates production before deploying the dashboard", async () => {
    expect(await main(["deploy"], { root, wrangler: recording() })).toBe(0);
    expect(calls).toEqual(["d1 migrations apply DB --remote", "deploy"]);
  });

  it("doesn't deploy when the migrations fail", async () => {
    expect(await main(["deploy"], { root, wrangler: recording("d1") })).toBe(1);
    expect(calls).toEqual(["d1 migrations apply DB --remote"]);
    expect(output).toContain("wrangler d1 failed.");
  });

  it("deploys the status page without migrating", async () => {
    expect(await main(["deploy", "--status"], { root, wrangler: recording() })).toBe(0);
    expect(calls).toEqual(["deploy --config .infrared/status.wrangler.jsonc"]);
  });

  it("bundles without migrating or uploading on a dry run", async () => {
    expect(await main(["deploy", "--dry-run"], { root, wrangler: recording() })).toBe(0);
    expect(calls).toEqual([`deploy --dry-run --outdir ${join(root, ".infrared/out/dashboard")}`]);
  });

  it("migrates the Preview database and fills it with sample data before uploading a Preview", async () => {
    expect(await main(["preview"], { root, wrangler: recording() })).toBe(0);
    expect(calls).toEqual([
      `d1 migrations apply PREVIEW_DB --remote --config ${PREVIEW_CONFIG}`,
      COUNT,
      SEED,
      "preview",
    ]);
    expect(readFileSync(join(root, ".infrared/seed.sql"), "utf8")).toContain(
      "INSERT INTO check_results",
    );
  });

  it("keeps the Preview database's data unless asked to reseed", async () => {
    expect(await main(["preview"], { root, wrangler: recording(undefined, 1440) })).toBe(0);
    expect(calls).toEqual([
      `d1 migrations apply PREVIEW_DB --remote --config ${PREVIEW_CONFIG}`,
      COUNT,
      "preview",
    ]);
    expect(output).toContain("The Preview database already has data. --reseed replaces it.");

    calls = [];
    expect(
      await main(["preview", "--reseed"], { root, wrangler: recording(undefined, 1440) }),
    ).toBe(0);
    expect(calls).toEqual([
      `d1 migrations apply PREVIEW_DB --remote --config ${PREVIEW_CONFIG}`,
      SEED,
      "preview",
    ]);
  });

  it("doesn't upload a Preview when the Preview database can't be read", async () => {
    expect(await main(["preview"], { root, wrangler: recording("d1 execute") })).toBe(1);
    expect(calls).not.toContain("preview");
    expect(output).toContain("Couldn't read the Preview database.");
  });

  it("writes a sample snapshot to the Preview status namespace before a status page Preview", async () => {
    expect(await main(["preview", "--status"], { root, wrangler: recording() })).toBe(0);
    expect(calls).toEqual([
      `kv key put snapshot --path .infrared/status-snapshot.json --namespace-id ${example.previews.statusKv} --remote`,
      "preview --config .infrared/status.wrangler.jsonc",
    ]);
    const snapshot = JSON.parse(
      readFileSync(join(root, ".infrared/status-snapshot.json"), "utf8"),
    ) as {
      version: number;
    };
    expect(snapshot.version).toBe(1);
  });

  it("keeps localhost as the upstream in dev", async () => {
    expect(await main(["dev", "--port", "9000"], { root, wrangler: recording() })).toBe(0);
    expect(calls).toEqual([
      "d1 migrations apply DB --local",
      "dev --local --port 9000 --local-upstream localhost:9000",
    ]);
  });

  it("exits 1 when doctor finds a failure, and 0 when it doesn't", async () => {
    const answers = healthy();
    expect(
      await main(["doctor"], { root, wrangler: fakeWrangler(), fetch: fakeFetch(answers) }),
    ).toBe(0);
    answers[`https://${example.statusPage.domain}/`] = new Response(null, {
      status: 302,
      headers: { location: loginUrl(example.access.aud) },
    });
    expect(
      await main(["doctor"], { root, wrangler: fakeWrangler(), fetch: fakeFetch(answers) }),
    ).toBe(1);
    expect(output.some((line) => line.startsWith("FAIL  Status page"))).toBe(true);
  });

  it("prints a missing file without a stack trace", async () => {
    rmSync(join(root, "topology.yml"));
    expect(await main(["build"], { root, wrangler: recording() })).toBe(1);
    expect(output).toEqual(["topology.yml is missing."]);
  });

  it("rejects unknown commands and options with usage", async () => {
    expect(await main(["deplyo"], { root, wrangler: recording() })).toBe(2);
    expect(output[0]).toMatch(/^Unknown command: deplyo/);
    expect(await main(["deploy", "--force"], { root, wrangler: recording() })).toBe(2);
    expect(output[1]).toMatch(/Unknown option '--force'/);
    expect(calls).toEqual([]);
  });
});
