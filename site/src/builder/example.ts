import DEMO from "../../../config/topology.demo.yml?raw";

/**
 * The demo's topology, read from its file when the site is built: every kind of node, heartbeat,
 * domain and the status page, in the same projects as the demo.
 */
export const DEMO_YAML: string = DEMO;

/**
 * The builder's first example: Inkwell, the topology How it works shows beside its map
 * (src/components/home/TopologySample.astro), with both its paths and its monitor.
 */
export const EXAMPLE_YAML = `version: 1
projects:
  - id: inkwell
    label: Inkwell
    repository: example-org/inkwell
    nodes:
      - { id: repo, kind: repository, label: inkwell, source: { connector: github } }
      - { id: build, kind: delivery, label: Deploy main, pipeline: workers-builds }
      - { id: worker, kind: runtime, label: inkwell, platform: cloudflare-workers }
      - { id: site, kind: endpoint, label: inkwell.example.com, monitor: inkwell }
      - { id: release, kind: delivery, label: Release, pipeline: github-actions }
      - { id: vscode, kind: listing, label: atlas.inkwell, marketplace: vscode-marketplace, extension: atlas.inkwell }
    edges:
      - { from: repo, to: build, relationship: deploys-through }
      - { from: build, to: worker, relationship: deploys }
      - { from: worker, to: site, relationship: serves }
      - { from: repo, to: release, relationship: deploys-through }
      - { from: release, to: vscode, relationship: publishes }
monitors:
  - id: inkwell
    label: Inkwell
    project: inkwell
    url: https://inkwell.example.com/
`;
