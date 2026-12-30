import initSqlJs from "sql.js";
import { dueTimes } from "../../shared/heartbeats";
import { cloudflareTargets } from "../../worker/connectors/cloudflare/read";
import { recordCloudflareState } from "../../worker/connectors/cloudflare/state";
import { recordReadState, recordWebhook } from "../../worker/connectors/github/state";
import { githubTargets } from "../../worker/connectors/github/targets";
import { createHandler } from "../../worker/handler";
import { monitorsToCheck, toRunId } from "../../worker/monitor/cycle";
import { runMonitoringCycle } from "../../worker/monitor/run";
import { readAlertConfig } from "../../worker/notify/config";
import { SIGNATURE_HEADER } from "../../worker/reports/signature";
import { topology } from "../../worker/topology";
import { failingHeartbeat, generateSeedSql, STILL_DOWN } from "../../../scripts/seed/generate";
import type { DemoOptions, DemoServer } from "../contract";
import { d1Over } from "./d1";
import { simulatedNetwork } from "./network";

const MINUTE = 60_000;
/** Real cycles finish a few seconds into their minute; so do the demo's. */
const CYCLE_OFFSET_MS = 3_000;
/** The GitHub and Cloudflare connectors read every 15 minutes (wrangler.jsonc). */
const CONNECTOR_EVERY = 15 * MINUTE;

/** Made-up keys for the demo's signed reports and delivery events; they never leave the page. */
const REPORT_KEY = "demo-report-key";
const RESEND_SECRET = `whsec_${btoa("infrared demo webhook signing key")}`;

async function hmac(key: Uint8Array, text: string): Promise<Uint8Array> {
  const imported = await crypto.subtle.importKey(
    "raw",
    key,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", imported, new TextEncoder().encode(text)));
}

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

/** A KV namespace that keeps the public status page's data in memory. */
function memoryKv(): KVNamespace {
  const values = new Map<string, string>();
  return {
    get: (key: string) => Promise.resolve(values.get(key) ?? null),
    put: (key: string, value: string) => {
      values.set(key, value);
      return Promise.resolve();
    },
  } as unknown as KVNamespace;
}

/**
 * infrared in the page: the sample database, the Worker's own request handler, and a clock that
 * runs the real monitoring cycle each minute against a simulated internet, with the heartbeats'
 * reporters reporting as their schedules come due. Nothing is stored: a reload starts afresh.
 */
export async function startDemo(options: DemoOptions): Promise<DemoServer> {
  const SQL = await initSqlJs({ locateFile: () => options.wasmUrl });
  const sqlite = new SQL.Database();
  for (const migration of options.migrations) sqlite.exec(migration);
  sqlite.exec(generateSeedSql(topology, Date.now()));
  const db = d1Over(sqlite);

  const env = {
    DB: db,
    STATUS_KV: memoryKv(),
    CF_VERSION_METADATA: { id: "demo", tag: "", timestamp: new Date().toISOString() },
    ALERT_FROM: "infrared <alerts@example.com>",
    DASHBOARD_ORIGIN: options.origin,
    WORKER_NAME: "infrared",
    ENVIRONMENT: "production",
    DISPLAY_NAME: "",
    UPDATE_CHECK: "off",
    ACCESS_TEAM_DOMAIN: "",
    ACCESS_AUD: "",
    ACCESS_PREVIEW_AUD: "",
    MONITORING_ENABLED: "true",
    RESEND_API_KEY: "re_demo",
    ALERT_RECIPIENTS_JSON: JSON.stringify([{ email: "you@example.com", label: "You" }]),
    RESEND_WEBHOOK_SECRET: RESEND_SECRET,
    // Set, so the connectors show as set up; the demo records their reads itself (connectorsRead).
    GITHUB_APP_ID: "demo",
    GITHUB_APP_PRIVATE_KEY: "demo",
    GITHUB_WEBHOOK_SECRET: "demo",
    CLOUDFLARE_API_TOKEN: "demo",
    ...Object.fromEntries(topology.reporters.map((reporter) => [reporter.secret, REPORT_KEY])),
  } as unknown as Env;

  // Work the Worker leaves running after its answer, such as counting the request's usage.
  const ctx = {
    waitUntil: (promise: Promise<unknown>) => {
      promise.catch((error: unknown) => {
        console.error("Demo background work failed", error);
      });
    },
    passThroughOnException: () => undefined,
    props: {},
  } as unknown as ExecutionContext;

  // The Worker and the simulated network call each other: "Check again now" goes out to the
  // network, and Resend's delivery events come back to the Worker.
  const handler = createHandler({
    access: false,
    sameOrigin: false,
    outbound: (input, init) => network(input, init),
  });
  const worker = (request: Request) => handler(request, env, ctx);
  const network = simulatedNetwork({
    topology,
    origin: options.origin,
    down: STILL_DOWN,
    worker,
    signResendEvent: async (id, timestamp, body) => {
      const key = Uint8Array.from(atob(RESEND_SECRET.slice("whsec_".length)), (c) =>
        c.charCodeAt(0),
      );
      return base64(await hmac(key, `${id}.${String(timestamp)}.${body}`));
    },
    later: (run, ms) => {
      setTimeout(run, ms);
    },
  });

  const failing = failingHeartbeat(topology);
  const report = async (heartbeat: (typeof topology.heartbeats)[number], at: number) => {
    const failed = heartbeat.id === failing;
    const body = JSON.stringify({
      type: "heartbeat",
      id: `${heartbeat.id}-${String(at)}`,
      heartbeat: heartbeat.id,
      state: failed ? "failed" : "passed",
      ...(failed ? { errors: ["D1_ERROR: query timed out after 30 s"] } : {}),
    });
    const t = Math.floor(Date.now() / 1000);
    const signature = hex(await hmac(new TextEncoder().encode(REPORT_KEY), `${String(t)}.${body}`));
    const reporter = topology.reporters.find((each) => each.id === heartbeat.reporter);
    if (reporter === undefined) return;
    await worker(
      new Request(new URL(`/hooks/events/${reporter.id}`, options.origin), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          [SIGNATURE_HEADER]: `t=${String(t)},v1=${signature}`,
        },
        body,
      }),
    );
  };

  // The connectors' reads, on their schedule: each reaches everything it reads, and the sample data
  // already holds what they found.
  const repositories = [...githubTargets(topology).values()].map((target) => ({
    repository: target.repository,
    problem: null,
  }));
  const workers = cloudflareTargets(topology).workers.map((target) => ({
    worker: target.worker,
    problem: null,
  }));
  const connectorsRead = async (at: number) => {
    const iso = new Date(at).toISOString();
    await db.batch([
      recordReadState(db, { attemptedAt: iso, lastReadAt: iso, problem: null, repositories }),
      recordCloudflareState(db, {
        attemptedAt: iso,
        lastReadAt: iso,
        problem: null,
        guardCheckedAt: iso,
        workers,
      }),
      recordWebhook(db, new Date(at - 4 * MINUTE).toISOString()),
    ]);
  };
  await connectorsRead(
    Math.min(Date.now(), Math.floor(Date.now() / CONNECTOR_EVERY) * CONNECTOR_EVERY + 20_000),
  );

  const monitors = monitorsToCheck(topology);
  const alerts = readAlertConfig(env);
  let reportedUpTo = Date.now();
  // Heartbeats on an interval report from the page's start.
  const intervalReported = new Map(topology.heartbeats.map((each) => [each.id, Date.now()]));

  const minute = async (minuteStart: number) => {
    const now = Date.now();
    for (const heartbeat of topology.heartbeats) {
      if (heartbeat.cron !== null) {
        for (const due of dueTimes(heartbeat, null, reportedUpTo, now, 5))
          await report(heartbeat, due);
      } else if (heartbeat.everyMinutes !== null) {
        const last = intervalReported.get(heartbeat.id) ?? now;
        if (now - last >= heartbeat.everyMinutes * MINUTE) {
          intervalReported.set(heartbeat.id, now);
          await report(heartbeat, now);
        }
      }
    }
    reportedUpTo = now;
    if (minuteStart % CONNECTOR_EVERY === 0) await connectorsRead(now);
    await runMonitoringCycle({
      db,
      topology,
      monitors,
      runId: toRunId(minuteStart),
      alerts,
      fetch: network,
      now: () => Date.now(),
      dashboardOrigin: options.origin,
      statusKv: env.STATUS_KV,
      watchdog: null,
      attempt: 1,
    });
  };

  // One cycle at a time, each a few seconds into its minute, from the minute after the sample data.
  const schedule = () => {
    const next = Math.floor(Date.now() / MINUTE) * MINUTE + MINUTE;
    setTimeout(
      () => {
        minute(next)
          .catch((error: unknown) => {
            console.error("Demo cycle failed", error);
          })
          .finally(schedule);
      },
      next + CYCLE_OFFSET_MS - Date.now(),
    );
  };
  schedule();

  return {
    fetch: (path, init) => worker(new Request(new URL(path, options.origin), init)),
  };
}
