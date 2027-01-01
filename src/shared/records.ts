/**
 * The records connectors write and everything infrared shows reads. A connector turns its
 * provider's data into these and nothing else; nodes, panels, changes, incidents and messages are
 * built from them through fixed templates, so they never depend on which provider a record came
 * from. Provider text is kept as written and length-capped, and passes through only as data.
 *
 * Optional fields are a short fixed list here, never a free-form bag. Records are kept 90 days and
 * never reach the public status page.
 *
 * Provider status (component states and provider events) predates these and keeps its own shape
 * (providers.ts). Delivery records are first written by the GitHub connector.
 */

/** One commit, which joins the work of several systems into a change. */
export interface ChangeRecord {
  repository: string;
  sha: string;
  /** The first line of the commit message, at most 200 characters. */
  message: string;
  author: string;
  committedAt: string;
  branch: string;
}

export type RunKind = "ci" | "build" | "deploy" | "check" | "scheduled";

export type RunState = "queued" | "running" | "passed" | "failed" | "cancelled" | "skipped";

/** A step of a run, by the provider's own name. */
export interface RunStep {
  name: string;
  state: RunState;
}

/** One run of CI, a build, a deploy, a post-deploy check or scheduled work, on one node. */
export interface RunRecord {
  /** The connector's own ID for it, unique per connector. */
  id: string;
  node: string;
  kind: RunKind;
  /** The provider's name for what ran: a workflow, job or check name. */
  name: string;
  /** The provider's own run number, such as a workflow run's #42. */
  number: number | null;
  state: RunState;
  /** The branch it ran on, when the provider says. */
  branch: string | null;
  startedAt: string | null;
  endedAt: string | null;
  /** The change it ran for, when there is one. */
  sha: string | null;
  steps: RunStep[];
  /** For a failed run, the step it failed at. */
  failedStep: string | null;
  /** Up to three error lines as the provider wrote them, at most 300 characters each. */
  errors: string[];
  /** Where it can be seen at its source. */
  url: string | null;
  /** A version it produced, such as a Workers version ID. */
  version: string | null;
  /**
   * A scheduled workflow's run that someone started rather than its schedule: run by hand on the
   * default branch, or a re-run. It counts as the workflow's latest result, never as its schedule.
   */
  byHand?: true;
}

/** What a runtime is serving, and where it came from. */
export interface VersionRecord {
  node: string;
  version: string;
  sha: string | null;
  deployedAt: string;
  /** Share of traffic, 0 to 100. */
  percent: number;
  /** False when it was deployed from outside the delivery the topology names. */
  fromPipeline: boolean;
}

/** One deployment of a runtime: the versions it serves and each one's share of traffic. */
export interface DeploymentRecord {
  /** The provider's own ID for it. */
  id: string;
  node: string;
  createdAt: string;
  /** How it was made, as the provider names it, such as wrangler, dashboard or api. */
  source: string | null;
  /** What made it, as the provider names it, such as deployment or rollback. */
  triggeredBy: string | null;
  versions: { version: string; percent: number }[];
}

export type ResourceType =
  "d1" | "kv" | "r2" | "queue" | "workflow" | "durable-object" | "schedule";

/** A binding or schedule on a runtime, by type and name only. */
export interface ResourceRecord {
  node: string;
  type: ResourceType;
  /** The binding name, or the schedule as written (a cron expression). */
  name: string;
}

/** A listing node's live version on its marketplace. */
export interface ListingRecord {
  node: string;
  /** The live version, as the marketplace names it ("1.1.8"), or null when nothing is listed. */
  version: string | null;
  /** When the marketplace says the live version was published, where it says. */
  publishedAt: string | null;
  /** The versions it lists, newest first, at most 20. */
  versions: string[];
  /** The listing's public page. */
  url: string;
}

/** A published GitHub release (not a draft or pre-release). */
export interface ReleaseRecord {
  repository: string;
  tag: string;
  name: string | null;
  publishedAt: string;
  url: string | null;
}

/** An open pull request, with its CI and previews. */
export interface PullRequestRecord {
  repository: string;
  number: number;
  /** As written, at most 200 characters. */
  title: string;
  author: string;
  draft: boolean;
  branch: string;
  sha: string;
  openedAt: string;
  ci: "passing" | "failing" | "running" | "none";
  previews: { node: string; url: string; at: string }[];
}

/**
 * The latest preview of a branch on a runtime node. The address a repository recorded wins over one
 * worked out from the build.
 */
export interface PreviewRecord {
  repository: string;
  branch: string;
  node: string;
  url: string;
  sha: string | null;
  origin: "deployment" | "build";
  at: string;
}
