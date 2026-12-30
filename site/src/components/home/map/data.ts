// The hero map's made-up projects: three from repository to live address, in the app's own words
// (src/web/topology/parts.tsx, delivery-words.ts). compass-docs is on Vercel: infrared reads its
// deploys through GitHub, and its deploy hook reports the version it serves, as the demo's Sandbox
// project does. Inkwell is
// mid-release: CI is running on its new commit and its Release workflow is under way, so its listing
// still shows the last release. It's the project the phone version shows, so phones see it too.

export const WIRES = [
  "M206 56 L262 56",
  "M468 56 L524 56",
  "M730 56 L786 56",
  "M206 244 C234 244 234 188 262 188",
  "M468 188 L524 188",
  "M730 188 L786 188",
  "M206 244 C234 244 234 300 262 300",
  "M468 300 L786 300",
  "M206 420 L262 420",
  "M468 420 L524 420",
  "M730 420 L786 420",
];
// When each wire's check travels along it, in seconds into the 3.6-second sweep.
export const DELAYS = [0, 1.2, 2.4, 0.5, 1.7, 2.9, 0.5, 1.7, 1, 2.2, 3.4];
// The wire into Inkwell's address, which goes red while it's down: no check travels along it then.
export const FAILING_WIRE = 5;
// The wires of a line in progress, which carry the app's quicker wave instead (.cm.run): Inkwell's
// repository into its Release, and its Release into its listing, 0.6 seconds apart as in the app.
export const RUNNING_WIRES: ReadonlyMap<number, number> = new Map([
  [6, 0],
  [7, 0.6],
]);

export interface MapNode {
  left: number;
  top: number;
  mark: "github" | "cloudflare" | "workers" | "actions" | "vercel";
  kind: string;
  name: string;
  state: string;
  value: string;
  age?: string;
  /** A run in progress: CI running or a deploy under way. */
  running?: boolean;
  /** Its place in Inkwell, the project the phone version shows. */
  inkwell?: "repo" | "deploy" | "runtime" | "release";
}

export interface MapEndpointData {
  top: number;
  host: string;
  latency: string;
  fails?: boolean;
}

export const NODES: readonly MapNode[] = [
  {
    left: 0,
    top: 17,
    mark: "github",
    kind: "Repository",
    name: "atlas",
    state: "CI passing · main",
    value: "4f2c1e9",
  },
  {
    left: 262,
    top: 17,
    mark: "cloudflare",
    kind: "Workers Builds",
    name: "Deploy main",
    state: "Deployed",
    value: "4f2c1e9",
    age: "8 min ago",
  },
  {
    left: 524,
    top: 17,
    mark: "workers",
    kind: "Cloudflare Workers",
    name: "atlas",
    state: "Version",
    value: "4f2c1e9",
    age: "7 min",
  },
  {
    left: 0,
    top: 205,
    mark: "github",
    kind: "Repository",
    name: "inkwell",
    state: "CI running · main",
    value: "9e1d3b7",
    running: true,
    inkwell: "repo",
  },
  {
    left: 262,
    top: 149,
    mark: "cloudflare",
    kind: "Workers Builds",
    name: "Deploy main",
    state: "Deployed",
    value: "ac099fd",
    age: "31 min ago",
    inkwell: "deploy",
  },
  {
    left: 524,
    top: 149,
    mark: "workers",
    kind: "Cloudflare Workers",
    name: "inkwell",
    state: "Version",
    value: "ac099fd",
    age: "30 min",
    inkwell: "runtime",
  },
  {
    left: 262,
    top: 261,
    mark: "actions",
    kind: "GitHub Actions",
    name: "Release",
    state: "Deploying",
    value: "9e1d3b7",
    age: "41 s",
    running: true,
    inkwell: "release",
  },
  {
    left: 0,
    top: 381,
    mark: "github",
    kind: "Repository",
    name: "compass-docs",
    state: "CI passing · main",
    value: "7b3a90c",
  },
  {
    left: 262,
    top: 381,
    mark: "vercel",
    kind: "Vercel",
    name: "Vercel deploy",
    state: "Deployed",
    value: "7b3a90c",
    age: "2 h ago",
  },
  {
    left: 524,
    top: 381,
    mark: "vercel",
    kind: "Vercel · reported",
    name: "compass-docs",
    state: "Version",
    value: "7b3a90c",
    age: "2 h",
  },
];

export const ENDPOINTS: readonly MapEndpointData[] = [
  { top: 4, host: "www.example.com", latency: "142 ms" },
  { top: 136, host: "inkwell.example.com", latency: "98 ms", fails: true },
  { top: 368, host: "docs.example.com", latency: "211 ms" },
];

/** Inkwell's nodes by their place, and the address that goes down. */
export const inkwell = (role: NonNullable<MapNode["inkwell"]>): MapNode | undefined =>
  NODES.find((node) => node.inkwell === role);
export const FAILING = ENDPOINTS.find((endpoint) => endpoint.fails === true);
