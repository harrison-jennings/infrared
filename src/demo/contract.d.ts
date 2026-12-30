/**
 * What the demo's page and its in-page server share. The page is built for the browser and the
 * server from the Worker's code, so each is type-checked on its own side of this file.
 */
export interface DemoOptions {
  /** Where sql.js's WebAssembly binary is served. */
  wasmUrl: string;
  /** The migrations' SQL, in order. */
  migrations: readonly string[];
  /** The page's origin: the dashboard's, and the failure drill target's. */
  origin: string;
}

export interface DemoServer {
  /** Answers one request for the API, as the Worker would. */
  fetch(path: string, init: RequestInit): Promise<Response>;
}

/** Builds the sample database, starts the minute's monitoring cycle and answers the API. */
export declare function startDemo(options: DemoOptions): Promise<DemoServer>;
