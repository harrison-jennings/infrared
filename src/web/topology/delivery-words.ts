import type {
  AttachedItemView,
  ChangeStages,
  DeliveryLineView,
  CertificateView,
  DomainSourceView,
  DomainView,
  FirstCheckView,
  HeartbeatLineView,
  HostDomainView,
  ProjectItemView,
  RunView,
  RuntimeDeploymentView,
  StageState,
} from "../../shared/api";
import type { CertificateWarning } from "../../shared/certificates";
import type { DomainWarning } from "../../shared/domains";
import type { ResourceType, RunState } from "../../shared/records";
import { clockOrDay } from "./provider-words";

/*
 * A node's own status line from the delivery records, built only from their fields and calculated
 * times through the fixed templates below. Nothing is written for a particular provider, project
 * or situation.
 */

/** The icon and colour a line takes (see StateIcon). */
export type DeliveryTone =
  | "operational"
  | "failed"
  | "running"
  | "queued"
  | "cancelled"
  | "commit"
  | "stale"
  | "attention"
  | "none";

/** A line in pieces, so a commit can be set in the monospaced face. */
export type LinePart = string | { sha: string };

export interface DeliveryWords {
  tone: DeliveryTone;
  parts: LinePart[];
  /** The same line as plain text, for labels and screen readers. */
  text: string;
}

/** A commit as the map shows it: its first seven characters. */
export function shortSha(sha: string): string {
  return sha.slice(0, 7);
}

/** The most of a reported version a line shows; the rest is cut with an ellipsis. */
const VERSION_SHOWN = 20;

/**
 * A version as a line shows it: a Worker version's ID (a UUID) by its first eight characters, as
 * Cloudflare shows it, so it can't be mistaken for a commit; a version a reporter named, such as
 * v2.4.1, whole up to 20 characters.
 */
export function shortVersion(version: string): string {
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(version)) return version.slice(0, 8);
  return version.length <= VERSION_SHOWN ? version : `${version.slice(0, VERSION_SHOWN - 1)}…`;
}

/** "41 s", "12 min", "3 h", "7 d": one unit, for a status line. */
export function ageText(iso: string, now: number): string {
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (seconds < 60) return `${String(seconds)} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${String(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${String(hours)} h`;
  return `${String(Math.floor(hours / 24))} d`;
}

/** Whether a piece follows the one before it after a space: not when it starts with "," or ".". */
export function spaced(part: LinePart): boolean {
  return typeof part !== "string" || !/^[,.]/.test(part);
}

function words(tone: DeliveryTone, parts: (LinePart | null)[]): DeliveryWords {
  const kept = parts.filter((part): part is LinePart => part !== null && part !== "");
  // A reported run may give no branch or commit, which would leave a separator at the end.
  if (kept.at(-1) === "·") kept.pop();
  const text = kept
    .map((part, index) => {
      const value = typeof part === "string" ? part : part.sha;
      return index > 0 && spaced(part) ? ` ${value}` : value;
    })
    .join("");
  return { tone, parts: kept, text };
}

const sha = (value: string | null): LinePart | null =>
  value === null || value === "" ? null : { sha: shortSha(value) };

const ago = (at: string | null, now: number): (LinePart | null)[] =>
  at === null ? [] : ["·", `${ageText(at, now)} ago`];

const CI_WORDS = { passed: "CI passing", failed: "CI failing", running: "CI running" } as const;
const CI_TONES = { passed: "operational", failed: "failed", running: "running" } as const;

export function deliveryWords(view: DeliveryLineView, now: number): DeliveryWords {
  switch (view.line) {
    case "ci":
      return words(CI_TONES[view.state], [CI_WORDS[view.state], "·", view.branch, sha(view.sha)]);
    case "check":
      return words("failed", ["Check failing", "·", view.branch, sha(view.sha)]);
    case "commit":
      return words("commit", [view.branch, sha(view.sha), ...ago(view.at, now)]);
    case "deploy":
      switch (view.state) {
        case "passed":
          // A delivery that publishes listings says which release it made, where it's known.
          return view.tag === undefined
            ? words("operational", ["Deployed", sha(view.sha), ...ago(view.at, now)])
            : words("operational", ["Released", { sha: view.tag }, ...ago(view.at, now)]);
        case "failed":
          return words("failed", ["Failed", sha(view.sha), ...ago(view.at, now)]);
        case "cancelled":
          return words("cancelled", ["Cancelled", sha(view.sha), ...ago(view.at, now)]);
        case "running":
          return words("running", [
            "Deploying",
            sha(view.sha),
            ...(view.at === null ? [] : ["·", ageText(view.at, now)]),
          ]);
        case "queued":
          return words("queued", ["Queued", sha(view.sha)]);
      }
      break;
    case "version":
      // A commit where one is known; else the version, shortened as its provider shows it.
      return words("operational", [
        "Version",
        view.sha !== null
          ? sha(view.sha)
          : view.version === null
            ? null
            : shortVersion(view.version),
        ...(view.at === null ? [] : ["·", ageText(view.at, now)]),
      ]);
    case "listing":
      return listingWords(view);
    case "none":
      return words("none", [view.what === "runs" ? "No runs in 90 days" : "No deploys in 90 days"]);
    case "stale":
      return words("stale", [
        view.since === null
          ? `${view.connector} not read yet`
          : `${view.connector} not read since ${clockOrDay(view.since, now)}`,
      ]);
  }
  return words("none", []);
}

/**
 * "1.1.8 live · matches release", "1.1.7 live · release is v1.1.8", "1.1.7 live · v1.1.8
 * publishing", "1.1.7 live · v1.1.8 not listed yet", "1.1.8 live", or "Not listed".
 */
function listingWords(view: Extract<DeliveryLineView, { line: "listing" }>): DeliveryWords {
  if (view.version === null) return words("none", ["Not listed"]);
  const live: LinePart[] = [{ sha: view.version }, "live"];
  if (view.release === null || view.state === "unknown") return words("operational", live);
  switch (view.state) {
    case "matches":
      return words("operational", [...live, "·", "matches release"]);
    case "behind":
      return words("attention", [...live, "·", "release is", { sha: view.release }]);
    case "publishing":
      return words("queued", [...live, "·", { sha: view.release }, "publishing"]);
    case "pending":
      return words("none", [...live, "·", { sha: view.release }, "not listed yet"]);
  }
}

/** A deploy in progress, whose elapsed time counts up each second. */
export function isRunning(view: DeliveryLineView | null): boolean {
  return view?.line === "deploy" && view.state === "running";
}

/**
 * Whether a line asks for attention: failed or in progress. Phones show only these as text, with
 * the rest as the badge on the node's tile.
 */
export function isNotable(tone: DeliveryTone): boolean {
  return tone === "failed" || tone === "running" || tone === "queued" || tone === "attention";
}

// --- panels -----------------------------------------------------------------------------------

/** "45 s", "12 min", "3 h 5 min": how long a run took. */
export function durationOf(startedAt: string | null, endedAt: string | null): string | null {
  if (startedAt === null || endedAt === null) return null;
  const seconds = Math.max(0, Math.round((Date.parse(endedAt) - Date.parse(startedAt)) / 1000));
  if (seconds < 60) return `${String(seconds)} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return seconds % 60 === 0
      ? `${String(minutes)} min`
      : `${String(minutes)} min ${String(seconds % 60)} s`;
  }
  return minutes % 60 === 0
    ? `${String(Math.floor(minutes / 60))} h`
    : `${String(Math.floor(minutes / 60))} h ${String(minutes % 60)} min`;
}

/** The icon a run's own state takes. */
export function runTone(state: RunState): DeliveryTone {
  switch (state) {
    case "passed":
      return "operational";
    case "failed":
      return "failed";
    case "running":
      return "running";
    case "queued":
      return "queued";
    case "cancelled":
    case "skipped":
      return "cancelled";
  }
}

/** A run as a stage: "Passed · 49 s", "Failed · 3 min 12 s", "Running · 41 s", "Waiting". */
export function runStage(
  run: Pick<RunView, "state" | "startedAt" | "endedAt">,
  now: number,
): string {
  const took = durationOf(run.startedAt, run.endedAt);
  const after = (word: string) => (took === null ? word : `${word} · ${took}`);
  switch (run.state) {
    case "passed":
      return after("Passed");
    case "failed":
      return after("Failed");
    case "cancelled":
      return after("Cancelled");
    case "skipped":
      return "Skipped";
    case "queued":
      return "Waiting";
    case "running":
      return run.startedAt === null ? "Running" : `Running · ${ageText(run.startedAt, now)}`;
  }
}

/** A deploy's own line, as on its node: "Failed 4d7e2b9 · 6 min ago". */
export function runLine(run: RunView, now: number): DeliveryWords {
  return deliveryWords(
    {
      line: "deploy",
      state: run.state === "skipped" ? "cancelled" : run.state,
      sha: run.sha,
      at: run.state === "running" ? run.startedAt : run.endedAt,
    },
    now,
  );
}

/**
 * A run's reference as a term and its detail: "Build" with "9f1e2a3b on main · 49 s", "Run" with
 * "#182 on main · started 11:09 PM".
 */
export function runMeta(run: RunView, now: number): { term: string; detail: string } | null {
  if (run.reference === null) return null;
  const took = durationOf(run.startedAt, run.endedAt);
  const when =
    took ??
    (run.startedAt !== null && (run.state === "running" || run.state === "queued")
      ? `started ${clockOrDay(run.startedAt, now)}`
      : null);
  const head = run.branch === null ? run.reference.id : `${run.reference.id} on ${run.branch}`;
  return {
    term: run.reference.kind === "build" ? "Build" : "Run",
    detail: when === null ? head : `${head} · ${when}`,
  };
}

/** "atlas is still on ac39280, deployed 7 d ago." Null without a commit. */
export function stillOn(
  runtime: string,
  serving: { sha: string | null; at: string | null },
  now: number,
): DeliveryWords | null {
  if (serving.sha === null) return null;
  return words("operational", [
    `${runtime} is still on`,
    { sha: shortSha(serving.sha) },
    serving.at === null ? "." : `, deployed ${ageText(serving.at, now)} ago.`,
  ]);
}

/** "Version 8745f0c9 on atlas-design": a version, shortened. */
export function versionMeta(version: string, runtime: string | null): string {
  const short = shortVersion(version);
  return runtime === null ? short : `${short} on ${runtime}`;
}

/** Where a link leads, named for its site where infrared knows it: "GitHub", "Cloudflare". */
export function siteName(url: string): string {
  let host: string;
  try {
    host = new URL(url).host;
  } catch {
    return url;
  }
  if (host === "github.com") return "GitHub";
  if (host === "dash.cloudflare.com") return "Cloudflare";
  return host;
}

/** "Steps: 6 passed, Deploy Worker failed, 2 skipped", for screen readers. */
export function stepsLabel(steps: readonly { name: string; state: RunState }[]): string {
  const count = (state: RunState) => steps.filter((step) => step.state === state).length;
  const failed = steps
    .filter((step) => step.state === "failed")
    .map((step) => `${step.name} failed`);
  const parts = [
    count("passed") > 0 ? `${String(count("passed"))} passed` : null,
    ...failed,
    count("running") > 0 ? `${String(count("running"))} running` : null,
    count("skipped") + count("cancelled") > 0
      ? `${String(count("skipped") + count("cancelled"))} skipped`
      : null,
  ].filter((part): part is string => part !== null);
  return `Steps: ${parts.join(", ")}`;
}

/** How a provider event's start relates to the run's: before, after, or as it began. */
export function runRelation(eventStartedAt: string, runStartedAt: string | null): string | null {
  if (runStartedAt === null) return null;
  const minutes = Math.round((Date.parse(eventStartedAt) - Date.parse(runStartedAt)) / 60_000);
  if (minutes === 0) return "Began as this run started";
  const span = ageText(new Date(0).toISOString(), Math.abs(minutes) * 60_000);
  return minutes < 0
    ? `Began ${span} before this run started`
    : `Began ${span} after this run started`;
}

/** A pull request's CI, as on its row: "CI passing · b81c4e0". */
export function pullRequestCiWords(
  ci: "passing" | "failing" | "running" | "none",
  sha: string,
): DeliveryWords | null {
  if (ci === "none") return null;
  const state = ci === "passing" ? "passed" : ci === "failing" ? "failed" : "running";
  const tone = CI_TONES[state];
  return words(tone, [CI_WORDS[state], "·", { sha: shortSha(sha) }]);
}

// --- changes and project header items ---------------------------------------------------------

const DAY_MS = 86_400_000;

/** "Renews in 9 d", "Renews today" or "Lapsed 3 d ago". */
export function renewsText(at: string, now: number): string {
  const time = Date.parse(at);
  if (time <= now) {
    const ago = Math.floor((now - time) / DAY_MS);
    return ago === 0 ? "Lapsed today" : `Lapsed ${String(ago)} d ago`;
  }
  const days = Math.floor((time - now) / DAY_MS);
  return days === 0 ? "Renews today" : `Renews in ${String(days)} d`;
}

/** What needs attention about a domain: "Renews in 9 d", "Name servers changed · 2 d ago". */
export function domainWarningText(warning: DomainWarning, now: number): string {
  switch (warning.kind) {
    case "expiring":
      return renewsText(warning.at, now);
    case "name-servers":
      return `Name servers changed · ${ageText(warning.at, now)} ago`;
    case "dnssec":
      return "DNSSEC broken";
  }
}

/** A certificate whose renewal is overdue: "Expires in 9 d", "Expires today", "Expired 2 d ago". */
export function certificateExpiryText(warning: CertificateWarning, now: number): string {
  const time = Date.parse(warning.at);
  if (time <= now) {
    const ago = Math.floor((now - time) / DAY_MS);
    return ago === 0 ? "Expired today" : `Expired ${String(ago)} d ago`;
  }
  const days = Math.floor((time - now) / DAY_MS);
  return days === 0 ? "Expires today" : `Expires in ${String(days)} d`;
}

/** The same with its subject, for a page's header: "Certificate expires in 9 d". */
export function certificateWarningText(warning: CertificateWarning, now: number): string {
  const text = certificateExpiryText(warning, now);
  return `Certificate ${text.charAt(0).toLowerCase()}${text.slice(1)}`;
}

export const DNSSEC_WORDS: Record<NonNullable<DomainView["dnssec"]>, string> = {
  signed: "Signed and validating",
  unsigned: "Not signed",
  broken: "Broken: answers fail validation",
};

const READ_DAY = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

/** One of a domain's two reads, DNS or registration, or a host's certificate read, in words. */
export interface DomainReadWords {
  /** Attention once it's stale (two reads missed); none before its first try. */
  tone: "operational" | "attention" | "none";
  /** How its last answer stands: "Read 2 h ago", "Not read since 6 Dec" or "Not read yet". */
  state: string;
  /** Its last try's problem without the source's name, such as "read failed · HTTP 429". */
  reason: string | null;
  /** "Last try 50 min ago: read failed · HTTP 429. Trying again hourly." Null once it answers. */
  retry: string | null;
}

/**
 * A domain read's state and, while a failed try is being retried, why. A failed try alone
 * changes nothing: the last answer stands, and only a stale read needs attention.
 */
export function domainReadWords(
  label: "DNS" | "Registration" | "Certificate",
  source: DomainSourceView,
  now: number,
): DomainReadWords {
  const state =
    source.readAt === null
      ? "Not read yet"
      : source.stale
        ? `Not read since ${READ_DAY.format(new Date(source.readAt))}`
        : `Read ${ageText(source.readAt, now)} ago`;
  // A read that isn't stale has answered. One never tried yet has nothing to say.
  const tone = !source.stale
    ? "operational"
    : source.readAt === null && source.problem === null
      ? "none"
      : "attention";
  if (source.problem === null) return { tone, state, reason: null, retry: null };
  const bare = source.problem.startsWith(`${label} `)
    ? source.problem.slice(label.length + 1)
    : source.problem;
  // A source's own name keeps its capitals: "Cert Spotter limited reads · HTTP 429".
  const reason = bare.startsWith("Cert Spotter")
    ? bare
    : `${bare.charAt(0).toLowerCase()}${bare.slice(1)}`;
  const tried = source.attemptedAt === null ? "" : ` ${ageText(source.attemptedAt, now)} ago`;
  return { tone, state, reason, retry: `Last try${tried}: ${reason}. Trying again hourly.` };
}

/**
 * What DNS says about a failing endpoint's domain, for an open incident that failed without a
 * response: whether its host resolved at the last read, DNSSEC, and what needs attention.
 */
export function domainSawFacts(
  domain: HostDomainView,
  now: number,
): { label: string; text: string; tone?: "outage" }[] {
  const facts: { label: string; text: string; tone?: "outage" }[] = [];
  const read = domain.dns.readAt === null ? null : `read ${ageText(domain.dns.readAt, now)} ago`;
  if (domain.resolves !== null && read !== null) {
    facts.push(
      domain.resolves
        ? { label: "DNS", text: `${domain.host} resolves · ${read}` }
        : { label: "DNS", text: `${domain.host} has no address · ${read}`, tone: "outage" },
    );
  }
  if (domain.dnssec !== null) {
    facts.push(
      domain.dnssec === "broken"
        ? { label: "DNSSEC", text: DNSSEC_WORDS.broken, tone: "outage" }
        : { label: "DNSSEC", text: DNSSEC_WORDS[domain.dnssec] },
    );
  }
  const warnings = domain.warnings.filter((warning) => warning.kind !== "dnssec");
  if (warnings.length > 0) {
    facts.push({
      label: "Domain",
      text: `${domain.name} ${warnings
        .map((warning) => {
          const text = domainWarningText(warning, now);
          return `${text.charAt(0).toLowerCase()}${text.slice(1)}`;
        })
        .join("; ")}`,
    });
  }
  return facts;
}

const CERTIFICATE_DAY = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/**
 * What Certificate Transparency last showed for a failing endpoint's host, for an open incident
 * that failed without a response: its certificate's expiry and issuer, in outage once expired.
 */
export function certificateSawFact(
  view: CertificateView,
  now: number,
): { label: string; text: string; tone?: "outage" } | null {
  const certificate = view.certificate;
  if (certificate === null) return null;
  const expired = Date.parse(certificate.notAfter) <= now;
  const when =
    view.warning === null
      ? `Expires ${CERTIFICATE_DAY.format(new Date(certificate.notAfter))}`
      : certificateExpiryText(view.warning, now);
  return {
    label: "Certificate",
    text: `${when} · ${certificate.issuer}${view.warning === null ? "" : " · not renewed"}`,
    ...(expired ? { tone: "outage" as const } : {}),
  };
}

/** What a project's header says beside its state: "Deploy failed · 12 min ago". */
export function itemWords(item: ProjectItemView, now: number): string {
  if (item.kind === "domain-warning") {
    const text = domainWarningText(item.warning, now);
    return `${item.domain} ${text.charAt(0).toLowerCase()}${text.slice(1)}`;
  }
  if (item.kind === "certificate-warning") {
    return `${item.host} ${certificateWarningText(item.warning, now).toLowerCase()}`;
  }
  if (item.kind === "scheduled-missed" || item.kind === "heartbeat-missed") {
    return `${item.label} missed · due ${ageText(item.due, now)} ago`;
  }
  if (item.kind === "heartbeat-failed") {
    return `${item.label} failed · due ${ageText(item.due, now)} ago`;
  }
  if (item.kind === "listing-behind") return `${item.label} behind ${item.release}`;
  const age = item.at === null ? null : ageText(item.at, now);
  switch (item.kind) {
    case "deploy-failed":
      return age === null ? `${item.label} failed` : `${item.label} failed · ${age} ago`;
    case "ci-failing":
      return age === null
        ? `CI failing on ${item.branch}`
        : `CI failing on ${item.branch} · ${age}`;
    case "check-failing":
      return age === null
        ? `Check failing on ${item.branch}`
        : `Check failing on ${item.branch} · ${age}`;
    case "scheduled-failed":
      return age === null ? `${item.label} failed` : `${item.label} failed · ${age} ago`;
  }
}

export const STAGE_WORDS: Record<StageState, string> = {
  passed: "Passed",
  failed: "Failed",
  running: "Running",
  waiting: "Waiting",
  skipped: "Skipped",
  "not-run": "Not run",
};

/** CI's word for a change: "Not run on main" where nothing ran on the commit. */
export function ciStageWord(state: StageState, branch: string | null): string {
  return state === "not-run" && branch !== null ? `Not run on ${branch}` : STAGE_WORDS[state];
}

/** The change's stages in order, each named for its dot, leaving out those that don't apply. */
export function stageList(stages: ChangeStages): { name: string; state: StageState }[] {
  const all: { name: string; state: StageState | null }[] = [
    { name: "CI", state: stages.ci },
    { name: "Deploy", state: stages.deploy },
    { name: "Version", state: stages.version },
    { name: "First check", state: stages.check },
    { name: "Release", state: stages.release },
  ];
  return all.flatMap((stage) => (stage.state === null ? [] : [{ ...stage, state: stage.state }]));
}

/** "CI passed, Deploy failed, …", for the dots' label. */
export function stagesLabel(stages: ChangeStages): string {
  return stageList(stages)
    .map((stage) => `${stage.name} ${STAGE_WORDS[stage.state].toLowerCase()}`)
    .join(", ");
}

/** A stage's word for a change's version: "No new version" after a failed deploy. */
export function versionStageWord(stages: ChangeStages): string {
  return stages.deploy === "failed" || stages.version === null
    ? "No new version"
    : STAGE_WORDS[stages.version];
}

/** "Passed 38 s after deploy", "Failed 41 s after deploy", "Waiting" or "Skipped". */
export function firstCheckWords(check: FirstCheckView | null, waiting = false): string {
  if (check === null) return waiting ? "Waiting" : "Skipped";
  const word = check.outcome === "success" ? "Passed" : "Failed";
  return `${word} ${ageText(new Date(0).toISOString(), check.secondsAfter * 1000)} after deploy`;
}

/** "On 2 of 2 listings": listings that list the version a change released. */
export function publishedWords(published: { listed: number; of: number }): string {
  return `On ${String(published.listed)} of ${String(published.of)} ${published.of === 1 ? "listing" : "listings"}`;
}

/**
 * A listing's part in a change: "Live", "Published" (listed, though a newer version is now live),
 * "Waiting" for its release, "Not listed yet" while the release may still reach it, or "Not
 * published · still 1.1.7".
 */
export function listingPartWords(part: {
  version: string | null;
  listed: boolean;
  live: string | null;
  waiting: boolean;
}): string {
  if (part.listed) return part.live === part.version ? "Live" : "Published";
  if (part.waiting) return part.version === null ? "Waiting" : "Not listed yet";
  if (part.version === null) return "No release";
  return part.live === null ? "Not published" : `Not published · still ${part.live}`;
}

/** "Live on 2 of 2 runtimes". */
export function liveWords(live: { serving: number; of: number }): string {
  return `Live on ${String(live.serving)} of ${String(live.of)} ${live.of === 1 ? "runtime" : "runtimes"}`;
}

// --- runtimes ---------------------------------------------------------------------------------

/**
 * Who made a runtime's deployment: "Build 985284f5 · Deploy main · wrangler", "Rebuilt by Deploy
 * main · wrangler", "Rollback · dashboard", "Deployed outside the pipeline · dashboard", or "No
 * GitHub record · wrangler". Only what the records prove.
 */
export function deploymentWords(deployment: RuntimeDeploymentView): string {
  const served = deployment.versions[0];
  const source = deployment.source;
  let who: string;
  if (deployment.triggeredBy === "rollback") who = "Rollback";
  else if (served?.origin === "pipeline" && served.delivery !== null) {
    who =
      served.reference === null
        ? served.delivery.label
        : `${served.reference.kind === "build" ? "Build" : "Run"} ${served.reference.id} · ${served.delivery.label}`;
  } else if (served?.origin === "rebuild" && served.delivery !== null) {
    who = `Rebuilt by ${served.delivery.label}`;
  } else if (served?.origin === "reported") {
    who = served.delivery === null ? "Reported" : `${served.delivery.label} · reported`;
  } else if (served?.origin === "outside") who = "Deployed outside the pipeline";
  else who = "No GitHub record";
  return source === null ? who : `${who} · ${source}`;
}

/** "D1 · bound as SESSIONS_DB", "Cron Triggers · 17 1,14 * * *". */
export function resourceWords(resource: { type: ResourceType; name: string }): string {
  return resource.type === "schedule"
    ? `Cron Triggers · ${resource.name}`
    : `${RESOURCE_NAMES[resource.type]} · bound as ${resource.name}`;
}

const RESOURCE_NAMES: Record<Exclude<ResourceType, "schedule">, string> = {
  d1: "D1",
  kv: "KV",
  r2: "R2",
  queue: "Queue",
  workflow: "Workflow",
  "durable-object": "Durable Object",
};

const RUN_WORDS: Record<RunState, string> = {
  passed: "Passed",
  failed: "Failed",
  running: "Running",
  queued: "Waiting",
  cancelled: "Cancelled",
  skipped: "Skipped",
};

/** An attached item as the map shows it: its name, what it is, and its own status. */
export interface AttachedWords {
  name: string;
  detail: string;
  status: DeliveryWords;
}

/** The heartbeat an attached item reports, if any: its own row, or a cron trigger it joined. */
export function heartbeatOf(item: AttachedItemView): HeartbeatLineView | null {
  return item.kind === "heartbeat" || item.kind === "cron" ? item.heartbeat : null;
}

/** How long a run took: "1.4 s" under ten seconds, then "52 s", then "3 min". */
export function runDuration(ms: number): string {
  if (ms < 9_950) return `${(Math.max(ms, 0) / 1_000).toFixed(1)} s`;
  if (ms < 59_500) return `${String(Math.round(ms / 1_000))} s`;
  return `${String(Math.round(ms / 60_000))} min`;
}

/**
 * A heartbeat's latest state in words, from fixed templates: "Reported 03:17 · 1.4 s", "Missed 03:17".
 * infrared only sees reports, so it never says the work ran.
 */
export function heartbeatStatus(line: HeartbeatLineView, now: number): DeliveryWords {
  const due = line.due === null ? null : clockOrDay(line.due, now);
  switch (line.state) {
    case "ran":
      return words("operational", [
        `Reported ${due ?? ""}`,
        ...(line.durationMs === null ? [] : ["·", runDuration(line.durationMs)]),
      ]);
    case "late":
      return words("attention", [
        "Late",
        "·",
        `reported ${clockOrDay(line.at ?? line.due ?? "", now)}`,
      ]);
    case "missed":
      return words("failed", [`Missed ${due ?? ""}`]);
    case "failed":
      return words("failed", [`Failed ${due ?? ""}`]);
    case "running":
      return words("running", ["Started", `${ageText(line.at ?? line.due ?? "", now)} ago`]);
    case "waiting":
      return words("none", ["Not reported yet"]);
  }
}

/** A heartbeat's row: its name, its schedule as written, and its newest run. */
function heartbeatWords(line: HeartbeatLineView, schedule: string, now: number): AttachedWords {
  return { name: line.label, detail: schedule, status: heartbeatStatus(line, now) };
}

/**
 * "SESSIONS_DB", "D1 binding", "Not monitored"; "17 3 * * *", "Cron Trigger", "Not monitored";
 * "Weekly check", "Scheduled · GitHub Actions", "Passed · 3 h ago".
 */
export function attachedWords(item: AttachedItemView, now: number): AttachedWords {
  switch (item.kind) {
    case "domain":
      return {
        name: item.domain,
        detail: "Domain",
        status: words("attention", [domainWarningText(item.warning, now)]),
      };
    case "certificate":
      return {
        name: item.host,
        detail: "Certificate",
        status: words("attention", [certificateExpiryText(item.warning, now)]),
      };
    case "binding":
      return {
        name: item.name,
        detail: `${RESOURCE_NAMES[item.type]} binding`,
        status: words("none", ["Not monitored"]),
      };
    case "cron":
      if (item.heartbeat !== null) return heartbeatWords(item.heartbeat, item.schedule, now);
      return {
        name: item.schedule,
        detail: "Cron Trigger",
        status: words("none", ["Not monitored"]),
      };
    case "heartbeat":
      return heartbeatWords(item.heartbeat, item.schedule, now);
    case "schedule":
      return {
        name: item.name,
        detail: scheduleWords(item.cron, item.timezone),
        status: words("none", ["Not monitored"]),
      };
    case "workflow": {
      if (item.missedDue !== null) {
        return {
          name: item.name,
          detail: "Scheduled · GitHub Actions",
          status: words("attention", ["Missed", "·", `due ${ageText(item.missedDue, now)} ago`]),
        };
      }
      const tone = runTone(item.state);
      const age =
        item.at === null || item.state === "queued"
          ? []
          : [
              "·",
              item.state === "running" ? ageText(item.at, now) : `${ageText(item.at, now)} ago`,
            ];
      return {
        name: item.name,
        detail: "Scheduled · GitHub Actions",
        status: words(tone, [RUN_WORDS[item.state], ...age]),
      };
    }
  }
}

/**
 * A missed scheduled workflow's line in its panel, "Missed · due 6 d ago", with a run by hand
 * since, "· passed by hand 2 d ago", so the miss never hides that it was run.
 */
export function missedWords(
  due: string,
  latest: Pick<RunView, "state" | "startedAt" | "endedAt" | "byHand">,
  now: number,
): string {
  const missed = `Missed · due ${ageText(due, now)} ago`;
  const at = latest.endedAt ?? latest.startedAt;
  if (latest.byHand !== true || at === null) return missed;
  const result = latest.state === "failed" ? "failed" : "passed";
  return `${missed} · ${result} by hand ${ageText(at, now)} ago`;
}

/**
 * "Every 7 d, from its last 8 runs · last ran 13 d ago", for a scheduled workflow's panel; null
 * until it has run often enough to say how often.
 */
export function cadenceWords(
  workflow: { everyMs: number | null; recent: readonly unknown[] },
  lastRan: string | null,
  now: number,
): string | null {
  // Until it has run often enough to say how often, its newest run says when it last ran.
  if (workflow.everyMs === null) return null;
  const ran = lastRan === null ? null : `last ran ${ageText(lastRan, now)} ago`;
  const every = ageText(new Date(now - workflow.everyMs).toISOString(), now);
  const basis = `Every ${every}, from its last ${String(workflow.recent.length)} runs`;
  return ran === null ? basis : `${basis} · ${ran}`;
}

/** A time zone as people say it: its city, "Australia/Melbourne" as "Melbourne". */
function zoneCity(timezone: string): string {
  return (timezone.split("/").at(-1) ?? timezone).replaceAll("_", " ");
}

/**
 * A declared schedule as words where the cron is a plain daily time ("Daily 09:00 · Melbourne"),
 * else the cron as written ("0 9 * * 1 · Melbourne"). UTC when no time zone is given.
 */
export function scheduleWords(cron: string, timezone: string | null): string {
  const zone = timezone === null ? "UTC" : zoneCity(timezone);
  const [minute = "", hour = "", ...rest] = cron.split(" ");
  const daily = rest.length === 3 && rest.every((field) => field === "*");
  if (daily && /^\d{1,2}$/.test(minute) && /^\d{1,2}(,\d{1,2})*$/.test(hour)) {
    const times = hour
      .split(",")
      .map((each) => `${each.padStart(2, "0")}:${minute.padStart(2, "0")}`);
    const last = times.pop() ?? "";
    return `Daily ${times.length === 0 ? last : `${times.join(", ")} and ${last}`} · ${zone}`;
  }
  return `${cron} · ${zone}`;
}
