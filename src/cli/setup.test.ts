import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseInstallConfig } from "../../scripts/configure/render.ts";
import { normalizeTeamDomain, runSetup, type SetupValues } from "./setup.ts";
import { runTeardown } from "./teardown.ts";
import type { RunOptions, RunResult, Wrangler } from "./wrangler.ts";

const AUD = "a".repeat(64);
const PREVIEW_AUD = "b".repeat(64);

/** A pretend Cloudflare account that answers the Wrangler commands setup and teardown run. */
class Account {
  databases: { uuid: string; name: string }[] = [];
  namespaces: { id: string; title: string }[] = [];
  secrets = new Map<string, Set<string>>();
  calls: { args: string[]; input?: string }[] = [];
  failing = new Set<string>();
  private next = 1;

  readonly wrangler: Wrangler = (args, options: RunOptions = {}) => {
    this.calls.push({ args, ...(options.input === undefined ? {} : { input: options.input }) });
    return Promise.resolve(this.answer(args, options));
  };

  private id(width: number): string {
    return String(this.next++).padStart(width, "0");
  }

  private answer(args: string[], options: RunOptions): RunResult {
    const ok = (stdout: unknown = ""): RunResult => ({
      code: 0,
      stdout: typeof stdout === "string" ? stdout : JSON.stringify(stdout),
      stderr: "",
    });
    const key = args.slice(0, 2).join(" ");
    if (this.failing.has(key)) return { code: 1, stdout: "", stderr: `✘ ${key} failed\nmore` };
    if (key === "d1 list") return ok(this.databases);
    if (key === "kv namespace" && args[2] === "list") return ok(this.namespaces);
    if (key === "d1 create") {
      const id = this.id(12);
      this.databases.push({ uuid: `00000000-0000-4000-8000-${id}`, name: args[2] ?? "" });
      return ok();
    }
    if (key === "kv namespace" && args[2] === "create") {
      this.namespaces.push({ id: this.id(32), title: args[3] ?? "" });
      return ok();
    }
    if (key === "secret list") {
      const names = this.secrets.get(args[3] ?? "");
      return names === undefined
        ? {
            code: 1,
            stdout: "",
            stderr: `\u001b[31m✘ \u001b[1mWorker "${args[3] ?? ""}" not found.\u001b[0m\n`,
          }
        : ok([...names].map((name) => ({ name })));
    }
    if (key === "secret bulk") {
      const worker = args[3] ?? "";
      const names = this.secrets.get(worker) ?? new Set<string>();
      for (const name of Object.keys(JSON.parse(options.input ?? "{}") as object)) names.add(name);
      this.secrets.set(worker, names);
      return ok();
    }
    return ok();
  }
}

const answers: SetupValues = {
  name: "trial",
  dashboard: "ops.example.com",
  "status-page": "status.example.com",
  "team-domain": "example",
  aud: AUD,
};

let root: string;
let account: Account;
let log: string[];

const setup = (values: SetupValues = answers, ask = (_: string, fallback: string) => fallback) =>
  runSetup({
    root,
    wrangler: account.wrangler,
    ask: (question, fallback) => Promise.resolve(ask(question, fallback)),
    log: (line) => log.push(line),
    values,
  });

const settings = () => parseInstallConfig(readFileSync(join(root, "infrared.jsonc"), "utf8"));

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "infrared-setup-"));
  account = new Account();
  log = [];
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("normalizeTeamDomain", () => {
  it("accepts a team name, a hostname or a URL", () => {
    for (const value of [
      "example",
      "example.cloudflareaccess.com",
      "https://example.cloudflareaccess.com/",
    ]) {
      expect(normalizeTeamDomain(value)).toBe("https://example.cloudflareaccess.com");
    }
  });
});

describe("runSetup", () => {
  it("creates the resources, writes valid settings and sets the safe secrets", async () => {
    await setup();
    expect(account.databases.map((db) => db.name)).toEqual(["trial", "trial-preview"]);
    expect(account.namespaces.map((ns) => ns.title)).toEqual([
      "trial-status",
      "trial-status-preview",
    ]);
    const install = settings();
    expect(install).toMatchObject({
      name: "trial",
      dashboard: { domain: "ops.example.com" },
      alerts: { from: "infrared <alerts@ops.example.com>" },
      access: { teamDomain: "https://example.cloudflareaccess.com", aud: AUD },
      production: { database: { name: "trial", id: account.databases[0]?.uuid } },
      previews: { statusKv: account.namespaces[1]?.id },
    });
    expect(install.access.previewAud).toBeUndefined();
    expect(install.dashboard.displayName).toBeUndefined();
    const bulk = account.calls.find((call) => call.args[1] === "bulk");
    expect(bulk?.args).toEqual(["secret", "bulk", "--name", "trial"]);
    expect(JSON.parse(bulk?.input ?? "")).toEqual({
      MONITORING_ENABLED: "false",
      ALERT_RECIPIENTS_JSON: "[]",
    });
    expect(log).toContain("  npx wrangler secret put RESEND_API_KEY --name trial");
    expect(log.at(-1)).toMatch(/access\.previewAud/);
  });

  it("changes nothing when run again", async () => {
    await setup();
    const before = readFileSync(join(root, "infrared.jsonc"), "utf8");
    account.calls = [];
    log = [];
    await setup();
    expect(readFileSync(join(root, "infrared.jsonc"), "utf8")).toBe(before);
    expect(account.calls.map((call) => call.args.slice(0, 2).join(" "))).not.toContain("d1 create");
    expect(account.calls.some((call) => call.args[1] === "bulk")).toBe(false);
    expect(log).toContain("infrared.jsonc is up to date.");
  });

  it("keeps existing values as the defaults and adds the Preview audience tag", async () => {
    await setup();
    const asked: string[] = [];
    await setup({ "preview-aud": PREVIEW_AUD }, (question, fallback) => {
      asked.push(`${question}=${fallback}`);
      return fallback;
    });
    expect(asked).toContain("Worker name=trial");
    expect(asked).toContain("Dashboard domain=ops.example.com");
    expect(asked).toContain(`Audience tag=${AUD}`);
    expect(settings().access.previewAud).toBe(PREVIEW_AUD);
    expect(log.at(-1)).toBe("  npx infrared doctor");
  });

  it("uses resources that already exist under the install's names", async () => {
    account.databases.push({ uuid: "11111111-1111-4111-8111-111111111111", name: "trial" });
    account.namespaces.push({ id: "f".repeat(32), title: "trial-status" });
    await setup();
    expect(settings().production).toEqual({
      database: { name: "trial", id: "11111111-1111-4111-8111-111111111111" },
      statusKv: "f".repeat(32),
    });
    expect(log).toContain("Using D1 database trial.");
  });

  it("checks the answers before creating anything", async () => {
    await expect(setup({ ...answers, name: "Not Valid" })).rejects.toThrow("/name");
    await expect(setup({ ...answers, dashboard: "" })).rejects.toThrow(
      "Dashboard domain is required (--dashboard).",
    );
    expect(account.calls).toEqual([]);
  });

  it("asks for a Wrangler login when it can't list resources", async () => {
    account.failing.add("d1 list");
    await expect(setup()).rejects.toThrow("Run npx wrangler login.");
  });

  it("never sets secrets it couldn't read first", async () => {
    account.failing.add("secret list");
    await expect(setup()).rejects.toThrow("Couldn't read trial's secrets, so none were set.");
    expect(account.calls.some((call) => call.args[1] === "bulk")).toBe(false);
  });

  it("only sets the secrets that are missing", async () => {
    account.secrets.set("trial", new Set(["MONITORING_ENABLED", "RESEND_API_KEY"]));
    await setup();
    const bulk = account.calls.find((call) => call.args[1] === "bulk");
    expect(JSON.parse(bulk?.input ?? "")).toEqual({ ALERT_RECIPIENTS_JSON: "[]" });
    expect(log).not.toContain("secret put RESEND_API_KEY");
  });
});

describe("runTeardown", () => {
  const teardown = (confirm?: string) =>
    runTeardown({
      root,
      wrangler: account.wrangler,
      ask: () => Promise.resolve(""),
      log: (line) => log.push(line),
      ...(confirm === undefined ? {} : { confirm }),
    });

  beforeEach(async () => {
    await setup();
    account.calls = [];
    log = [];
  });

  it("deletes nothing unless the install's name is typed", async () => {
    expect(await teardown()).toBe(false);
    expect(await teardown("infrared")).toBe(false);
    expect(account.calls.every((call) => call.args[1] === "list")).toBe(true);
    expect(log).toContain("Nothing deleted.");
  });

  it("deletes the Workers, Workflows, databases and namespaces", async () => {
    expect(await teardown("trial")).toBe(true);
    const deletes = account.calls
      .filter((call) => call.args[1] !== "list")
      .map((call) => call.args.join(" "));
    expect(deletes).toEqual([
      "delete trial",
      "delete trial-status",
      "workflows delete trial-monitor-cycle",
      "workflows delete trial-provider-status",
      "workflows delete trial-github-reconcile",
      "workflows delete trial-cloudflare-read",
      "d1 delete trial -y",
      "d1 delete trial-preview -y",
      `kv namespace delete --namespace-id ${account.namespaces[0]?.id ?? ""} -y`,
      `kv namespace delete --namespace-id ${account.namespaces[1]?.id ?? ""} -y`,
    ]);
    expect(log.at(-1)).toMatch(/^Left in place: the Access applications/);
  });

  it("skips a database whose name now belongs to another ID", async () => {
    const preview = account.databases[1];
    if (preview) preview.uuid = "22222222-2222-4222-8222-222222222222";
    expect(await teardown("trial")).toBe(false);
    expect(account.calls.some((call) => call.args.join(" ") === "d1 delete trial-preview -y")).toBe(
      false,
    );
    expect(log.some((line) => line.startsWith("Skipping D1 database trial-preview"))).toBe(true);
  });

  it("carries on past a failed step and reports it", async () => {
    account.failing.add("workflows delete");
    expect(await teardown("trial")).toBe(false);
    expect(log).toContain(
      "Couldn't delete Workflow trial-monitor-cycle: ✘ workflows delete failed",
    );
    expect(log).toContain("Deleted D1 database trial.");
  });

  it("stops before listing when Wrangler isn't logged in", async () => {
    account.failing.add("d1 list");
    await expect(teardown("trial")).rejects.toThrow("Run npx wrangler login.");
  });
});
