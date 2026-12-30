import { Hono } from "hono";
import type { ChangeDetailResponse } from "../../shared/api";
import { commitUrl } from "../connectors/github/links";
import { readConnectorState, readDefaultBranches } from "../connectors/github/state";
import { readCommit, readDelivery, readFirstChecks, readRunsOn } from "../db/delivery";
import { liveTopology } from "../drill";
import { environmentOf } from "../environment";
import { changeNodes, changeStages, firstCheckTargets } from "./changes";
import { connectorFreshness } from "./delivery-status";
import { runView } from "./node-detail";
import { readServing, servingTargets } from "./runtime-status";
import { readCloudflareState } from "../connectors/cloudflare/state";
import { readListings, readReleases, RELEASES_KEPT } from "../db/listings";

const SHA = /^[0-9a-f]{40}$/;

export const changeDetailApi = new Hono<{ Bindings: Env }>();

/** One commit's journey across a project's systems, for its change panel. */
changeDetailApi.get("/:project/:sha", async (c) => {
  const { topology } = await liveTopology(c.env.DB, c.env.DASHBOARD_ORIGIN);
  const project = topology.projects.find((candidate) => candidate.id === c.req.param("project"));
  const sha = c.req.param("sha");
  const repositoryNode = project?.nodes.find(
    (node) => node.kind === "repository" && node.source !== null,
  );
  if (
    project === undefined ||
    repositoryNode?.kind !== "repository" ||
    repositoryNode.source === null ||
    !SHA.test(sha)
  ) {
    return c.json({ error: "not_found" }, 404);
  }
  const repository = repositoryNode.source.repository;
  const now = Date.now();
  const preview = environmentOf(c.env, c.req.url) === "preview";
  const [state, branches, commit] = await Promise.all([
    readConnectorState(c.env.DB),
    readDefaultBranches(c.env.DB),
    readCommit(c.env.DB, repository, sha),
  ]);
  const freshness = connectorFreshness("GitHub", state.read?.lastReadAt ?? null, now, preview);
  const connector = {
    name: freshness.name,
    lastReadAt: freshness.readAt,
    lastWebhookAt: state.lastWebhookAt,
    fresh: freshness.fresh,
    reported: false,
  };
  const deliveries = project.nodes.filter(
    (node) => node.kind === "delivery" && (node.source !== null || node.reportedBy !== null),
  );
  const base: ChangeDetailResponse = {
    project: { id: project.id, label: project.label },
    sha,
    message: commit === null || commit.message === "" ? null : commit.message,
    author: commit === null || commit.author === "" ? null : commit.author,
    committedAt: commit?.committedAt ?? null,
    branch: commit?.branch ?? null,
    url: commitUrl(repository, sha),
    stages: { ci: null, deploy: null, version: null, check: null, release: null },
    live: { serving: 0, of: 0 },
    published: { listed: 0, of: 0 },
    nodes: [],
    connector,
  };
  // While the connector is stale, nothing it read is shown, as on the map.
  if (!freshness.fresh) return c.json<ChangeDetailResponse>(base);

  const nodeIds = new Set(project.nodes.map((node) => node.id));
  const runs = (await readRunsOn(c.env.DB, [sha])).filter((run) => nodeIds.has(run.node));
  const monitors = new Set(
    topology.monitors.filter((monitor) => monitor.enabled).map((monitor) => monitor.id),
  );
  const listingNodes = project.nodes
    .filter((node) => node.kind === "listing")
    .map((node) => node.id);
  const listingData =
    listingNodes.length === 0
      ? undefined
      : await Promise.all([
          readListings(c.env.DB, listingNodes),
          readReleases(c.env.DB, [project.repository], RELEASES_KEPT),
        ]);
  const input = {
    project,
    sha,
    committedAt: commit?.committedAt ?? null,
    branch: commit?.branch ?? branches.get(repository) ?? null,
    runs,
    monitors,
    now,
    ...(listingData === undefined
      ? {}
      : {
          listings: listingData[0],
          releases: listingData[1].get(project.repository) ?? [],
        }),
  };
  const cloudflareState = await readCloudflareState(c.env.DB);
  const cloudflareFresh =
    (cloudflareState !== null || preview) &&
    connectorFreshness("Cloudflare", cloudflareState?.lastReadAt ?? null, now, preview).fresh;
  const [firstChecks, current, serving] = await Promise.all([
    readFirstChecks(c.env.DB, firstCheckTargets(input)),
    readDelivery(
      c.env.DB,
      [],
      deliveries.map((node) => node.id),
    ),
    cloudflareFresh
      ? readServing(c.env.DB, servingTargets([project]), branches, 1)
      : Promise.resolve(new Map<string, never[]>()),
  ]);
  // A runtime Cloudflare reads is live when its serving version's commit is this one; one it
  // doesn't read, when its delivery's newest passed deploy is.
  const liveOf = (runtime: string, delivery: string, commit: string): boolean | null => {
    const deployments = serving.get(runtime);
    if (deployments !== undefined) {
      const largest = deployments[0]?.versions[0];
      if (largest === undefined || largest.sha === null) return null;
      return largest.sha === commit;
    }
    return current.passed.get(delivery)?.sha === commit;
  };
  const messages = new Map(commit === null || commit.message === "" ? [] : [[sha, commit.message]]);
  const nodes = changeNodes({ ...input, firstChecks }, liveOf, (run) =>
    runView(run, repository, messages),
  );
  const runtimes = nodes.flatMap((node) => (node.kind === "runtime" ? [node] : []));
  const known = runtimes.filter((node) => node.live !== null);
  return c.json<ChangeDetailResponse>({
    ...base,
    stages: changeStages({ ...input, firstChecks }),
    live: { serving: known.filter((node) => node.live === true).length, of: known.length },
    published: {
      listed: nodes.filter((node) => node.kind === "listing" && node.listed).length,
      // Counted only once the change has made a release to compare with.
      of: nodes.filter((node) => node.kind === "listing" && node.version !== null).length,
    },
    nodes,
  });
});
