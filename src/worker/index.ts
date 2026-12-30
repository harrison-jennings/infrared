import { createHandler } from "./handler";

export { MonitorCycle } from "./monitor/workflow";
export { ProviderStatus } from "./connectors/status/workflow";
export { GitHubReconcile } from "./connectors/github/workflow";
export { CloudflareRead } from "./connectors/cloudflare/workflow";

/** Answers the dashboard's API behind Access, plus webhooks, signed reports and the drill target. */
export default {
  fetch: createHandler({ access: true, sameOrigin: true }),
} satisfies ExportedHandler<Env>;
