import type { CompiledTopology } from "../../../shared/topology";

/** A Worker whose Workers Builds check runs a delivery node reads. */
export interface WorkerTarget {
  worker: string;
  /** The delivery node that reads its builds. */
  delivery: string;
  /** The runtime node it deploys, whose previews its preview builds are. */
  runtime: string | null;
}

/** A Vercel delivery, read from the commit statuses and deployments Vercel reports to GitHub. */
export interface VercelTarget {
  /** Its Vercel project; null for any Vercel project building from the repository. */
  project: string | null;
  delivery: string;
  /** The runtime node it deploys, whose previews its preview deployments are. */
  runtime: string | null;
}

/** What the topology reads from one GitHub repository. */
export interface RepositoryTarget {
  /** owner/name as the topology writes it. */
  repository: string;
  /** The repository node, when the topology reads one: CI, checks and pull requests. */
  node: string | null;
  /** Workers Builds deliveries, by Worker name. */
  workers: ReadonlyMap<string, WorkerTarget>;
  /** GitHub Actions deliveries, by workflow file name. */
  workflows: ReadonlyMap<string, string>;
  /** Vercel deliveries. */
  vercel: readonly VercelTarget[];
  /** Workflow files the repository node names as post-deploy checks, whatever starts them. */
  checks: ReadonlySet<string>;
  /** Workflow files the repository node never counts. */
  ignore: ReadonlySet<string>;
  /** Its project has listing nodes, so its GitHub releases are read to compare them with. */
  releases: boolean;
}

/** The key a repository is found by: GitHub compares owner and name without case. */
export const repositoryKey = (repository: string) => repository.toLowerCase();

/** Every repository the topology reads through the GitHub connector, by `repositoryKey`. */
export function githubTargets(topology: CompiledTopology): Map<string, RepositoryTarget> {
  const targets = new Map<
    string,
    {
      repository: string;
      node: string | null;
      workers: Map<string, WorkerTarget>;
      workflows: Map<string, string>;
      vercel: VercelTarget[];
      checks: Set<string>;
      ignore: Set<string>;
      releases: boolean;
    }
  >();
  for (const project of topology.projects) {
    const deployed = (delivery: string) =>
      project.edges.find((edge) => edge.from === delivery && edge.relationship === "deploys")?.to ??
      null;
    for (const node of project.nodes) {
      if (node.kind !== "repository" && node.kind !== "delivery") continue;
      const source = node.source;
      if (source === null) continue;
      const key = repositoryKey(source.repository);
      const target = targets.get(key) ?? {
        repository: source.repository,
        node: null,
        workers: new Map<string, WorkerTarget>(),
        workflows: new Map<string, string>(),
        vercel: [],
        checks: new Set<string>(),
        ignore: new Set<string>(),
        releases: false,
      };
      targets.set(key, target);
      if (node.kind === "repository") {
        target.node = node.id;
        for (const file of source.checks) target.checks.add(file);
        for (const file of source.ignore) target.ignore.add(file);
      } else if (node.pipeline === "vercel") {
        target.vercel.push({
          project: source.project,
          delivery: node.id,
          runtime: deployed(node.id),
        });
      } else if (source.worker !== null) {
        target.workers.set(source.worker, {
          worker: source.worker,
          delivery: node.id,
          runtime: deployed(node.id),
        });
      } else if (source.workflow !== null) {
        target.workflows.set(source.workflow, node.id);
      }
    }
    // A project with listings compares them with its repository's releases.
    const read = targets.get(repositoryKey(project.repository));
    if (read !== undefined && project.nodes.some((node) => node.kind === "listing")) {
      read.releases = true;
    }
  }
  return targets;
}
