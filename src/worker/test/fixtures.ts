import type { Monitor } from "../../shared/topology";
import type { CheckDependencies } from "../monitor/check";

export function htmlMonitor(overrides: Partial<Monitor> = {}): Monitor {
  return {
    id: "site",
    label: "Site",
    project: "site",
    url: "https://www.example.com/",
    public: null,
    enabled: true,
    method: "GET",
    intervalSeconds: 60,
    timeoutMs: 10_000,
    assertion: {
      type: "html",
      selector: 'link[rel="canonical"]',
      attribute: "href",
      comparison: "equals",
      value: "https://www.example.com/",
      maxBytes: 4096,
    },
    incidentPolicy: { failuresToOpen: 2, successesToRecover: 2 },
    ...overrides,
  };
}

export const CANONICAL_PAGE =
  '<!doctype html><html><head><link rel="canonical" href="https://www.example.com/"></head></html>';

export type FakeRoute = (request: { url: URL; init: RequestInit }) => Response | Promise<Response>;

/**
 * Check dependencies with a scripted fetch keyed by URL, a recorded request log and a controllable
 * clock. Unknown URLs fail like an unreachable host.
 */
export function fakeDependencies(
  routes: Record<string, FakeRoute>,
  start = Date.UTC(2026, 10, 21, 8, 15),
) {
  const requests: { url: string; init: RequestInit }[] = [];
  let clock = start;
  const deps: CheckDependencies = {
    now: () => clock,
    fetch: async (url, init) => {
      requests.push({ url: url.href, init });
      clock += 25;
      const route = routes[url.href];
      if (route === undefined) throw new TypeError("Network connection lost");
      return route({ url, init });
    },
  };
  return { deps, requests };
}
