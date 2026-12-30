/** How long the watchdog ping waits for an answer. */
export const WATCHDOG_TIMEOUT_MS = 5_000;

/** Hosts of heartbeat services, by the name the System page gives them. */
const SERVICES: readonly { host: string; name: string }[] = [
  { host: "uptime.betterstack.com", name: "Better Stack" },
  { host: "hc-ping.com", name: "Healthchecks.io" },
  { host: "cronitor.link", name: "Cronitor" },
];

/** The service a watchdog URL's host belongs to, or the host itself. */
export function watchdogService(host: string): string {
  return SERVICES.find((service) => service.host === host)?.name ?? host;
}

/** Whether a ping's answer counts as received: a 2xx status. */
export function watchdogAnswered(status: number): boolean {
  return status >= 200 && status < 300;
}
