import { Hono } from "hono";
import type { ErrorResponse, HealthResponse } from "../shared/api";
import { requireAccess } from "./access";
import { domainsApi } from "./api/domains";
import { incidentsApi } from "./api/incidents";
import { maintenanceApi } from "./api/maintenance";
import { monitorsApi } from "./api/monitors";
import { summaryApi } from "./api/summary";
import { systemApi } from "./api/system";
import { topologyApi } from "./api/topology";
import { nodeDetailApi } from "./api/node-detail";
import { heartbeatsApi } from "./api/heartbeats";
import { changeDetailApi } from "./api/change-detail";
import { projectHistoryApi } from "./api/project-history";
import { countingD1 } from "./db/counting";
import { recordApiUsage, recordReportUsage } from "./db/usage";
import { handleDrill } from "./hooks/drill";
import { handleReport, reporterInPath } from "./hooks/events";
import { reportKey } from "./reports/keys";
import { handleResendWebhook, webhookSecret } from "./hooks/resend";
import { githubAppConfig, githubWebhookSecret } from "./connectors/github/app";
import { handleGitHubWebhook } from "./connectors/github/webhook";
import { cloudflareToken } from "./connectors/cloudflare/token";
import { topology } from "./topology";

/** Where the API's own outbound requests go: "Check again now" requests a monitor's URL. */
export type Outbound = (input: URL, init: RequestInit) => Promise<Response>;

declare module "hono" {
  interface ContextVariableMap {
    outbound: Outbound;
  }
}

export interface HandlerOptions {
  /** Requires a Cloudflare Access session on /api. Only the in-browser demo, which has none, turns it off. */
  access: boolean;
  /**
   * Refuses API changes whose Origin isn't the dashboard's. Only the in-browser demo turns it off:
   * its requests never leave the page, and browsers don't let a page set Origin itself.
   */
  sameOrigin: boolean;
  /** Replaces the network for the API's outbound requests; the in-browser demo simulates it. */
  outbound?: Outbound;
}

function apiApp(options: HandlerOptions) {
  const app = new Hono<{ Bindings: Env }>().basePath("/api");
  const outbound: Outbound = options.outbound ?? ((input, init) => fetch(input, init));

  // API responses describe live operational state and must never be cached, or read as anything
  // but what they say they are.
  app.use(async (c, next) => {
    c.set("outbound", outbound);
    await next();
    c.header("Cache-Control", "no-store");
    c.header("X-Content-Type-Options", "nosniff");
  });

  if (options.access) app.use(requireAccess());

  // Requests that change anything must come from the dashboard itself. Browsers always send Origin
  // on such requests, so another site can't trigger them with the signed-in user's Access session.
  if (options.sameOrigin) {
    app.use(async (c, next) => {
      if (c.req.method === "GET" || c.req.method === "HEAD") return next();
      if (c.req.header("origin") !== new URL(c.req.url).origin) {
        return c.json<ErrorResponse>({ error: "forbidden" }, 403);
      }
      return next();
    });
  }

  app.get("/health", async (c) => {
    try {
      await c.env.DB.prepare("SELECT 1").first();
      return c.json<HealthResponse>({ status: "ok", database: "ok" });
    } catch {
      return c.json<HealthResponse>({ status: "degraded", database: "unavailable" }, 503);
    }
  });

  app.route("/summary", summaryApi);
  app.route("/topology", topologyApi);
  app.route("/nodes", nodeDetailApi);
  app.route("/heartbeats", heartbeatsApi);
  app.route("/changes", changeDetailApi);
  app.route("/projects", projectHistoryApi);
  app.route("/monitors", monitorsApi);
  app.route("/incidents", incidentsApi);
  app.route("/maintenance", maintenanceApi);
  app.route("/system", systemApi);
  app.route("/domains", domainsApi);

  app.notFound((c) => c.json<ErrorResponse>({ error: "not_found" }, 404));

  // Never echo exception details: they can contain URLs, headers or other sensitive context.
  app.onError((_error, c) => c.json<ErrorResponse>({ error: "internal_error" }, 500));
  return app;
}

/**
 * The Worker's fetch handler: API requests, Resend's and GitHub's webhooks, signed reports and the
 * failure drill's target, counting the database rows each one reads and writes towards the day's
 * usage. Requests that never touch the database, such as unauthenticated ones, aren't recorded.
 * Paths under /hooks are outside /api and Access: each webhook and report is verified by its
 * signature, and the drill target reveals only whether a drill is failing.
 */
export function createHandler(
  options: HandlerOptions,
): (request: Request, env: Env, ctx: ExecutionContext) => Promise<Response> {
  const app = apiApp(options);
  return async (request, env, ctx) => {
    const counted = countingD1(env.DB);
    const path = new URL(request.url).pathname;
    const reporter = reporterInPath(path);
    let response: Response;
    if (path === "/hooks/resend") {
      response = await handleResendWebhook(request, webhookSecret(env), counted.db, Date.now());
    } else if (path === "/hooks/github") {
      response = await handleGitHubWebhook(request, {
        db: counted.db,
        secret: githubWebhookSecret(env),
        app: githubAppConfig(env),
        topology,
        fetcher: (input, init) => fetch(input, init),
        now: Date.now(),
        waitUntil: (promise) => {
          ctx.waitUntil(promise);
        },
        reconcileNow: () => env.GITHUB_RECONCILE.create(),
        ...(cloudflareToken(env) === ""
          ? {}
          : {
              readWorkersNow: (workers: string[]) =>
                env.CLOUDFLARE_READ.create({ params: { workers } }),
            }),
      });
    } else if (path === "/hooks/drill") {
      response = await handleDrill(request, counted.db);
    } else if (reporter !== null) {
      response = await handleReport(request, reporter, {
        db: counted.db,
        topology,
        secret: (name) => reportKey(env, name),
        // Previews have no limiter binding (and no report keys, so they answer 404 before it).
        limiter: "REPORT_LIMITER" in env ? env.REPORT_LIMITER : null,
        now: Date.now(),
      });
    } else if (path.startsWith("/hooks/")) {
      response = new Response(null, { status: 404 });
    } else {
      response = await app.fetch(request, { ...env, DB: counted.db }, ctx);
    }
    if (counted.totals.queries > 0) {
      ctx.waitUntil(
        (reporter === null ? recordApiUsage : recordReportUsage)(env.DB, Date.now(), counted.totals)
          .run()
          .catch((error: unknown) => {
            console.error(
              JSON.stringify({
                event: "usage_record_failed",
                error: error instanceof Error ? error.message : String(error),
              }),
            );
          }),
      );
    }
    return response;
  };
}
