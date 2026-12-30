import type { ReactNode } from "react";

/**
 * What a build of the dashboard can change before it renders. The dashboard itself uses the
 * defaults; the in-browser demo answers the API in the page, keeps visitors inside the app, adds
 * its own bar above the header and leaves out the failure drill, which rehearses an install's own
 * alerts.
 */
export interface AppConfig {
  /** Sends an API request. */
  fetch: (path: string, init: RequestInit) => Promise<Response>;
  /** Whether links to other sites are links, or shown as plain text. */
  linksOut: boolean;
  /** Shown above the header and kept with it while scrolling. */
  topBar: ReactNode;
  /** Whether the System page offers the failure drill. */
  drill: boolean;
}

const config: AppConfig = {
  fetch: (path, init) => fetch(path, init),
  linksOut: true,
  topBar: null,
  drill: true,
};

export function configureApp(changes: Partial<AppConfig>): void {
  Object.assign(config, changes);
}

export function appConfig(): Readonly<AppConfig> {
  return config;
}
