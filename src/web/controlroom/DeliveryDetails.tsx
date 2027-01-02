import { Fragment, type ReactNode } from "react";
import { Link } from "react-router";
import type {
  DeliveryDetailView,
  IncidentProviderEvent,
  NodeDetailResponse,
  PullRequestView,
  RepositoryDetailView,
  RunView,
  RuntimeDeploymentView,
  ListingDetailView,
  RuntimeDetailView,
  ScheduledWorkflowView,
  TopologyProjectView,
} from "../../shared/api";
import { StateIcon } from "../components/StateIcon";
import { eventSpan, eventWhere } from "../incidents/provider-overlap";
import {
  ageText,
  cadenceWords,
  missedWords,
  deliveryWords,
  type DeliveryWords,
  deploymentWords,
  pullRequestCiWords,
  resourceWords,
  runLine,
  runMeta,
  runRelation,
  runStage,
  runTone,
  shortSha,
  siteName,
  shortVersion,
  stepsLabel,
  stillOn,
  versionMeta,
} from "../topology/delivery-words";
import { changeLink, nodeLink } from "../topology/node-link";
import { LineText } from "../topology/parts";
import { StageDots } from "../topology/ProjectExtras";
import { IMPACT_WORDS, providerLogo } from "../topology/provider-words";
import { OffsiteLink } from "../components/OffsiteLink";

/*
 * A repository's or delivery's own details in its panel, from what its connector stored. Every
 * sentence is a fixed template over the records' fields; a provider's words pass through as data.
 */

function OutLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <OffsiteLink className="nd-btn" href={href}>
      {children}
      <svg
        viewBox="0 0 12 12"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      >
        <path d="M4.5 2.5h5v5M9.5 2.5l-7 7" />
      </svg>
      <span className="visually-hidden"> (opens in a new tab)</span>
    </OffsiteLink>
  );
}

function Sha({ sha }: { sha: string }) {
  return <span className="sha">{shortSha(sha)}</span>;
}

/** The card at the top of a panel: the node's own line, then what's behind it. */
function OwnCard({ words, children }: { words: DeliveryWords; children: ReactNode }) {
  return (
    <section aria-labelledby="nd-own-h">
      <h3 id="nd-own-h" className="nd-h">
        This node
      </h3>
      <div className="nd-card" data-tone={words.tone}>
        <p className="nd-card-head">
          <StateIcon tone={words.tone} />
          <span>
            <LineText words={words} />
          </span>
        </p>
        {children}
      </div>
    </section>
  );
}

/**
 * A finished run's steps as a bar, with the first, failed and last named beneath. Hidden while it
 * runs: steps are read when a run starts and finishes, not as each step does, so a bar mid-run would
 * be out of date. GitHub's own view follows a run live.
 */
function Steps({ run }: { run: RunView }) {
  if (run.steps.length === 0 || run.state === "running" || run.state === "queued") return null;
  const failed = run.steps.find((step) => step.state === "failed");
  const named = [run.steps[0], failed, run.steps.at(-1)].filter(
    (step, index, all): step is NonNullable<typeof step> =>
      step !== undefined && all.indexOf(step) === index,
  );
  return (
    <div className="nd-steps">
      <div className="nd-steps-bar" role="img" aria-label={stepsLabel(run.steps)}>
        {run.steps.map((step, index) => (
          <i key={`${step.name}-${String(index)}`} data-tone={runTone(step.state)} />
        ))}
      </div>
      <div className="nd-steps-names" aria-hidden="true">
        {named.map((step) => (
          <span key={step.name} data-tone={runTone(step.state)}>
            {step.name}
          </span>
        ))}
      </div>
    </div>
  );
}

function DeliveryCard({ detail, now }: { detail: DeliveryDetailView; now: number }) {
  const run = detail.runs[0];
  if (run === undefined) return null;
  const meta = runMeta(run, now);
  const settled = run.state === "passed";
  const serving =
    !settled && detail.runtime !== null && detail.serving !== null
      ? stillOn(detail.runtime.label, detail.serving, now)
      : null;
  return (
    <OwnCard words={runLine(run, now)}>
      {run.message === null ? null : <p className="nd-msg">{run.message}</p>}
      <dl className="nd-kv">
        {meta === null ? null : (
          <>
            <dt>{meta.term}</dt>
            <dd>{meta.detail}</dd>
          </>
        )}
        {run.version === null ? null : (
          <>
            <dt>Version</dt>
            <dd>{versionMeta(run.version, detail.runtime?.label ?? null)}</dd>
          </>
        )}
        {run.failedStep === null ? null : (
          <>
            <dt>Failed at</dt>
            <dd>{run.failedStep}</dd>
          </>
        )}
        {run.state !== "running" && run.state !== "queued" ? null : detail.runtime ===
          null ? null : (
          <>
            <dt>Deploys to</dt>
            <dd>{detail.runtime.label}</dd>
          </>
        )}
      </dl>
      <Steps run={run} />
      {run.errors.length === 0 ? null : <pre className="nd-log">{run.errors.join("\n")}</pre>}
      {serving === null ? null : (
        <p className="nd-still">
          <StateIcon tone="operational" />
          <span>
            <LineText words={serving} />
          </span>
        </p>
      )}
      <div className="nd-acts">
        {run.url === null ? null : (
          <OutLink href={run.url}>
            Open {run.reference?.kind ?? "run"} on {siteName(run.url)}
          </OutLink>
        )}
        {run.commitUrl === null ? null : <OutLink href={run.commitUrl}>View commit</OutLink>}
      </div>
    </OwnCard>
  );
}

/** Provider events on what the delivery runs on that overlapped its failed run. */
function RunEvents({
  events,
  run,
  now,
}: {
  events: IncidentProviderEvent[];
  run: RunView;
  now: number;
}) {
  if (events.length === 0) return null;
  return (
    <section aria-labelledby="nd-same-h">
      <h3 id="nd-same-h" className="nd-h">
        Happening at the same time
      </h3>
      <div className="nd-stack">
        {events.map((event) => {
          const mark = providerLogo(event.mark);
          const impact = IMPACT_WORDS[event.impact];
          const relation = runRelation(event.startedAt, run.startedAt);
          return (
            <article
              key={`${event.provider}-${event.startedAt}-${event.title}`}
              className="nd-same"
            >
              <span className="nd-same-top">
                <svg viewBox="0 0 24 24" aria-hidden="true" style={{ fill: mark.color }}>
                  <path d={mark.path} />
                </svg>
                {eventWhere(event)}
              </span>
              <span className="nd-event-title">{event.title}</span>
              <span className="nd-when">
                {[impact, eventSpan(event, now), relation]
                  .filter((part) => part !== null)
                  .join(" · ")}
              </span>
            </article>
          );
        })}
      </div>
    </section>
  );
}

/** A list of runs: each one's icon, commit and message, and when and how long. */
function RecentDeploys({ runs, now }: { runs: RunView[]; now: number }) {
  if (runs.length === 0) return null;
  return (
    <section aria-labelledby="nd-recent-h">
      <h3 id="nd-recent-h" className="nd-h">
        Recent deploys
      </h3>
      <ul className="nd-list">
        {runs.map((run) => {
          const took = run.endedAt === null ? null : runStage(run, now).split(" · ")[1];
          const when = run.endedAt ?? run.startedAt;
          return (
            <li key={run.id} className="nd-li nd-run" data-tone={runTone(run.state)}>
              <StateIcon tone={runTone(run.state)} />
              <span className="nd-run-text">
                {run.sha === null ? null : <Sha sha={run.sha} />} {run.message ?? ""}
              </span>
              <span className="nd-run-meta">
                {[when === null ? null : `${ageText(when, now)} ago`, took ?? null]
                  .filter((part) => part !== null)
                  .join(" · ")}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** A run as a row in the repository's card: its icon, name and stage. */
function RunRow({ run, now, label }: { run: RunView; now: number; label?: ReactNode }) {
  const tone = runTone(run.state);
  return (
    <li className="nd-row" data-tone={tone}>
      <StateIcon tone={tone} />
      <span className="nd-row-name">{label ?? run.name}</span>
      <span className="nd-row-stage">{runStage(run, now)}</span>
    </li>
  );
}

function RepositoryCard({
  detail,
  line,
  now,
}: {
  detail: RepositoryDetailView;
  line: DeliveryWords;
  now: number;
}) {
  const runs = [...detail.ci, ...detail.checks];
  const focus =
    runs.find((run) => run.state === "failed") ??
    runs.find((run) => run.state === "running" || run.state === "queued") ??
    detail.ci[0];
  const last = detail.lastFinished;
  // Where CI failed on the head, read only for failures: the workflow, then its job and step.
  const failed = detail.ci.find((run) => run.state === "failed");
  const failedAt =
    failed?.failedStep == null
      ? null
      : detail.ci.length > 1
        ? `${failed.name} · ${failed.failedStep}`
        : failed.failedStep;
  return (
    <OwnCard words={line}>
      {detail.head?.message == null ? null : <p className="nd-msg">{detail.head.message}</p>}
      {runs.length === 0 && last === null ? null : (
        <ul className="nd-rows">
          {detail.ci.map((run) => (
            <RunRow key={run.id} run={run} now={now} />
          ))}
          {detail.checks.map((run) => (
            <RunRow
              key={run.id}
              run={run}
              now={now}
              label={
                <>
                  {run.name}
                  {run.sha === null ? null : (
                    <>
                      {" · "}
                      <Sha sha={run.sha} />
                    </>
                  )}
                </>
              }
            />
          ))}
          {last?.sha == null || detail.branch === null ? null : (
            <li className="nd-row nd-row-last" data-tone={runTone(last.state)}>
              <StateIcon tone={runTone(last.state)} />
              <span className="nd-row-name">
                Last finished on {detail.branch}: <Sha sha={last.sha} />
              </span>
              <span className="nd-row-stage">
                {last.state === "passed" ? "Passed" : "Failed"}
                {last.endedAt === null ? "" : ` · ${ageText(last.endedAt, now)} ago`}
              </span>
            </li>
          )}
        </ul>
      )}
      {failedAt === null ? null : (
        <dl className="nd-kv">
          <dt>Failed at</dt>
          <dd>{failedAt}</dd>
        </dl>
      )}
      {failed === undefined || failed.errors.length === 0 ? null : (
        <pre className="nd-log">{failed.errors.join("\n")}</pre>
      )}
      <div className="nd-acts">
        {focus?.url == null ? null : (
          <OutLink href={focus.url}>Open run on {siteName(focus.url)}</OutLink>
        )}
        {detail.head === null ? null : <OutLink href={detail.head.url}>View commit</OutLink>}
      </div>
    </OwnCard>
  );
}

const DAY = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

/**
 * A repository's scheduled workflows: each one's latest result, a newer run by hand included, or
 * "Missed" once its next run is well overdue, how often it runs, and a strip of its schedule's
 * recent runs with the one that's due.
 */
function Scheduled({ workflows, now }: { workflows: ScheduledWorkflowView[]; now: number }) {
  if (workflows.length === 0) return null;
  return (
    <section aria-labelledby="nd-scheduled-h">
      <h3 id="nd-scheduled-h" className="nd-h">
        Scheduled workflows
      </h3>
      <ul className="nd-list">
        {workflows.map((workflow) => {
          const run = workflow.latest;
          const when = run.endedAt ?? run.startedAt;
          const missed = workflow.missedDue;
          const tone = missed === null ? runTone(run.state) : "attention";
          const cadence = cadenceWords(
            workflow,
            workflow.recent.at(-1)?.startedAt ?? run.startedAt,
            now,
          );
          return (
            <li key={workflow.name} className="nd-li nd-sched" data-tone={tone}>
              <span className="nd-run" data-tone={tone}>
                <StateIcon tone={tone} />
                <span className="nd-run-text">
                  {run.url === null ? (
                    workflow.name
                  ) : (
                    <OffsiteLink href={run.url}>
                      {workflow.name}
                      <span className="visually-hidden"> (opens in a new tab)</span>
                    </OffsiteLink>
                  )}
                </span>
                <span className="nd-run-meta">
                  {missed === null
                    ? `${runStage(run, now)}${run.byHand === true ? " · by hand" : ""}${when === null ? "" : ` · ${ageText(when, now)} ago`}`
                    : missedWords(missed, run, now)}
                </span>
              </span>
              {cadence === null ? null : <span className="nd-sched-cadence">{cadence}</span>}
              {workflow.recent.length < 2 ? null : (
                <ol className="nd-sched-strip" aria-label={`${workflow.name}: recent runs`}>
                  {workflow.recent.map((entry) => (
                    <li key={entry.startedAt} data-tone={runTone(entry.state)}>
                      <i />
                      <span>{DAY.format(new Date(entry.startedAt))}</span>
                      <span className="visually-hidden">
                        , {runStage({ state: entry.state, startedAt: null, endedAt: null }, now)}
                      </span>
                    </li>
                  ))}
                  {missed === null ? null : (
                    <li data-tone="due">
                      <i />
                      <span>{DAY.format(new Date(missed))}</span>
                      <span className="visually-hidden">, due and not run</span>
                    </li>
                  )}
                </ol>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function PullRequestIcon({ draft }: { draft: boolean }) {
  return (
    <svg
      className="nd-pr-icon"
      data-draft={draft || undefined}
      viewBox="0 0 16 16"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
    >
      <circle cx="4.5" cy="3.5" r="1.6" />
      <circle cx="4.5" cy="12.5" r="1.6" />
      <path d="M4.5 5.1v5.8" strokeDasharray={draft ? "1.6 1.6" : undefined} />
      <circle cx="11.5" cy="12.5" r="1.6" />
      {draft ? (
        <path d="M11.5 10.9V7M11.5 4.4v.1" />
      ) : (
        <path d="M11.5 10.9V6.5a2 2 0 0 0-2-2H7.4M8.6 3.2 7.3 4.5l1.3 1.3" />
      )}
    </svg>
  );
}

function PullRequests({ pulls, now }: { pulls: PullRequestView[]; now: number }) {
  if (pulls.length === 0) return null;
  return (
    <section aria-labelledby="nd-prs-h">
      <h3 id="nd-prs-h" className="nd-h nd-h-count">
        Open pull requests <span>{pulls.length}</span>
      </h3>
      <div className="nd-stack">
        {pulls.map((pull) => {
          const ci = pullRequestCiWords(pull.ci, pull.sha);
          return (
            <article key={pull.number} className="nd-pr">
              <div className="nd-pr-top">
                <PullRequestIcon draft={pull.draft} />
                <div>
                  <OffsiteLink className="nd-pr-title" href={pull.url}>
                    {pull.title} <span>#{pull.number}</span>
                    <span className="visually-hidden"> (opens in a new tab)</span>
                  </OffsiteLink>
                  {pull.draft ? <span className="nd-tag">Draft</span> : null}
                  <div className="nd-pr-meta">
                    {pull.author} · {pull.branch} · opened {ageText(pull.openedAt, now)} ago
                  </div>
                </div>
              </div>
              {ci === null ? null : (
                <span className="state-word nd-pr-ci" data-tone={ci.tone}>
                  <StateIcon tone={ci.tone} />
                  <span>
                    <LineText words={ci} />
                  </span>
                </span>
              )}
              {pull.previews.length === 0 ? null : (
                <ul className="nd-previews" aria-label={`Previews of #${String(pull.number)}`}>
                  {pull.previews.map((preview) => (
                    <li key={preview.node}>
                      <OffsiteLink href={preview.url} className="nd-preview">
                        <span className="nd-preview-node">{preview.label}</span>
                        <span className="nd-preview-url">
                          {preview.url.replace(/^https?:\/\//, "")}
                        </span>
                        <span className="nd-preview-at">{ageText(preview.at, now)} ago</span>
                        <span className="visually-hidden"> (opens in a new tab)</span>
                      </OffsiteLink>
                    </li>
                  ))}
                </ul>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}

/**
 * The change a run belongs to, opening its panel: the commit, its message, and its stages as dots
 * when it's the project's latest change.
 */
function PartOfChange({
  project,
  sha,
  message,
}: {
  project: TopologyProjectView | undefined;
  sha: string | null;
  message: string | null;
}) {
  if (project === undefined || sha === null) return null;
  const latest = project.latestChange?.sha === sha ? project.latestChange : null;
  return (
    <section aria-labelledby="nd-change-h">
      <h3 id="nd-change-h" className="nd-h nd-h-count">
        Commit <span className="sha">{shortSha(sha)}</span>
      </h3>
      <Link to={changeLink(project.id, sha)} className="nd-change">
        <span className="nd-change-text">{message ?? shortSha(sha)}</span>
        {latest === null ? null : <StageDots stages={latest.stages} />}
        <span className="nd-change-open">Details</span>
      </Link>
    </section>
  );
}

/**
 * A runtime's own card, from Cloudflare: what it serves now (each version and its share of
 * traffic, with its commit where known) and who made that deployment.
 */
function RuntimeCard({
  detail,
  line,
  now,
}: {
  detail: RuntimeDetailView;
  line: DeliveryWords;
  now: number;
}) {
  const current = detail.deployments[0];
  if (current === undefined) return null;
  const commit = current.versions.find((version) => version.commitUrl !== null);
  return (
    <OwnCard words={line}>
      {current.versions[0]?.message == null ? null : (
        <p className="nd-msg">{current.versions[0].message}</p>
      )}
      <dl className="nd-kv">
        {current.versions.map((version) => (
          <Fragment key={version.version}>
            <dt>Serving</dt>
            <dd>
              Version <span className="sha">{shortVersion(version.version)}</span>
              {/* A reporter says what serves, not how traffic is split. */}
              {version.origin === "reported" ? null : ` · ${String(version.percent)}% of traffic`}
              {version.sha === null ? null : (
                <>
                  {" · "}
                  <Sha sha={version.sha} />
                </>
              )}
            </dd>
          </Fragment>
        ))}
        <dt>Deployed by</dt>
        <dd>
          {deploymentWords(current)} · {ageText(current.createdAt, now)} ago
        </dd>
      </dl>
      {commit?.commitUrl == null ? null : (
        <div className="nd-acts">
          <OutLink href={commit.commitUrl}>View commit</OutLink>
        </div>
      )}
    </OwnCard>
  );
}

/** A runtime's recent deployments: each one's commit or version, who made it, when and its share. */
function Deployments({ deployments, now }: { deployments: RuntimeDeploymentView[]; now: number }) {
  if (deployments.length === 0) return null;
  return (
    <section aria-labelledby="nd-deployments-h">
      <h3 id="nd-deployments-h" className="nd-h">
        Deployments
      </h3>
      <ul className="nd-list">
        {deployments.map((deployment) => {
          const served = deployment.versions[0];
          return (
            <li key={deployment.id} className="nd-li nd-deployment">
              <span className="nd-deployment-main">
                <span className="nd-run-text">
                  {served?.sha == null ? (
                    <span className="sha">
                      {served === undefined ? "" : shortVersion(served.version)}
                    </span>
                  ) : (
                    <Sha sha={served.sha} />
                  )}{" "}
                  {served?.message ?? ""}
                </span>
                <span className="nd-deployment-who">{deploymentWords(deployment)}</span>
              </span>
              <span className="nd-run-meta">
                {ageText(deployment.createdAt, now)} ago
                {served === undefined || served.origin === "reported"
                  ? ""
                  : ` · ${String(served.percent)}%`}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** A runtime's resource bindings and cron schedules. */
function Resources({ resources }: { resources: RuntimeDetailView["resources"] }) {
  if (resources.length === 0) return null;
  return (
    <section aria-labelledby="nd-resources-h">
      <h3 id="nd-resources-h" className="nd-h">
        Bindings and schedules
      </h3>
      <ul className="nd-list">
        {resources.map((resource) => (
          <li key={`${resource.type}-${resource.name}`} className="nd-li">
            <span className="nd-resource">{resourceWords(resource)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

const DATE = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

/**
 * A listing's own card: its live version and the newest release, and where the release stopped
 * when its delivery's newest run failed.
 */
function ListingCard({
  detail,
  line,
  now,
}: {
  detail: ListingDetailView;
  line: DeliveryWords;
  now: number;
}) {
  const stopped = detail.stopped;
  return (
    <OwnCard words={line}>
      <dl className="nd-kv">
        {detail.version === null ? null : (
          <>
            <dt>Live</dt>
            <dd>
              <span className="sha">{detail.version}</span>
              {detail.publishedAt === null
                ? ""
                : ` · published ${DATE.format(new Date(detail.publishedAt))}`}
            </dd>
          </>
        )}
        {detail.release === null ? null : (
          <>
            <dt>Release</dt>
            <dd>
              <span className="sha">{detail.release.tag}</span> · published{" "}
              {ageText(detail.release.publishedAt, now)} ago
            </dd>
          </>
        )}
        {stopped === null ? null : (
          <>
            <dt>Stopped at</dt>
            <dd className="nd-stopped">
              <StateIcon tone="failed" />
              {[
                stopped.reference === null
                  ? stopped.name
                  : `${stopped.name} ${stopped.reference.id}`,
                stopped.failedStep,
              ]
                .filter((part) => part !== null)
                .join(" · ")}
            </dd>
          </>
        )}
      </dl>
      {stopped === null || stopped.errors.length === 0 ? null : (
        <pre className="nd-log">{stopped.errors.join("\n")}</pre>
      )}
      <div className="nd-acts">
        <OutLink href={detail.url}>Open listing</OutLink>
        {detail.release?.url == null ? null : (
          <OutLink href={detail.release.url}>Open release {detail.release.tag}</OutLink>
        )}
        {stopped?.url == null ? null : <OutLink href={stopped.url}>Open run on GitHub</OutLink>}
      </div>
    </OwnCard>
  );
}

/**
 * The project's recent releases, and whether this listing has each. The newest isn't called missing
 * while it may still arrive.
 */
function ListingReleases({
  releases,
  line,
  now,
}: {
  releases: ListingDetailView["releases"];
  line: ListingDetailView["line"];
  now: number;
}) {
  const arriving =
    line.line === "listing" && (line.state === "publishing" || line.state === "pending")
      ? line.release
      : null;
  if (releases.length === 0) return null;
  return (
    <section aria-labelledby="nd-releases-h">
      <h3 id="nd-releases-h" className="nd-h">
        Recent releases
      </h3>
      <ul className="nd-list">
        {releases.map((release) => {
          const waits = !release.listed && release.tag === arriving;
          const tone = release.listed ? "operational" : waits ? "none" : "attention";
          return (
            <li key={release.tag} className="nd-li nd-run" data-tone={tone}>
              <StateIcon tone={tone} />
              <span className="nd-run-text">
                <span className="sha">{release.tag}</span>{" "}
                {release.listed
                  ? "Published here"
                  : waits
                    ? "Not listed here yet"
                    : "Not published here"}
              </span>
              <span className="nd-run-meta">{ageText(release.publishedAt, now)} ago</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The other listings the same delivery publishes, each with its own line. */
function ListingSiblings({
  siblings,
  now,
}: {
  siblings: ListingDetailView["siblings"];
  now: number;
}) {
  if (siblings.length === 0) return null;
  return (
    <section aria-labelledby="nd-siblings-h">
      <h3 id="nd-siblings-h" className="nd-h">
        Also published
      </h3>
      <ul className="nd-list">
        {siblings.map((sibling) => {
          const words = deliveryWords(sibling.line, now);
          return (
            <li key={sibling.node} className="nd-li nd-run" data-tone={words.tone}>
              <StateIcon tone={words.tone} />
              <span className="nd-run-text">
                <Link to={nodeLink(sibling.node)}>{sibling.marketplace}</Link>
              </span>
              <span className="nd-run-meta">
                <LineText words={words} />
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * "From GitHub · webhook 3 s ago · checked 1 min ago", or for a node a reporter writes "Reported by
 * GitLab CI · last report 3 min ago".
 */
export function connectorFoot(
  connector: NodeDetailResponse["connector"],
  now: number,
): string | null {
  if (connector === null) return null;
  if (connector.reported) {
    return connector.lastReadAt === null
      ? `Reported by ${connector.name} · no reports yet`
      : `Reported by ${connector.name} · last report ${ageText(connector.lastReadAt, now)} ago`;
  }
  const parts = [`From ${connector.name}`];
  if (connector.lastWebhookAt !== null) {
    parts.push(`webhook ${ageText(connector.lastWebhookAt, now)} ago`);
  }
  parts.push(
    connector.lastReadAt === null
      ? "not read yet"
      : `checked ${ageText(connector.lastReadAt, now)} ago`,
  );
  return parts.join(" · ");
}

/**
 * A delivery's or repository's details, in place of the panel's one-line "This node" row: its own
 * card, then for a delivery the events that overlapped a failed run and its recent deploys, and
 * for a repository its open pull requests.
 */
export function DeliveryDetails({
  detail,
  line,
  project,
  now,
}: {
  detail: NodeDetailResponse;
  /** The node's line from the map, which a repository's card leads with. */
  line: DeliveryWords | null;
  project?: TopologyProjectView | undefined;
  now: number;
}) {
  const { delivery, repository, runtime, listing } = detail;
  if (listing !== null && line !== null) {
    return (
      <>
        <ListingCard detail={listing} line={line} now={now} />
        <ListingReleases releases={listing.releases} line={listing.line} now={now} />
        <ListingSiblings siblings={listing.siblings} now={now} />
      </>
    );
  }
  if (runtime !== null && line !== null && runtime.deployments.length > 0) {
    return (
      <>
        <RuntimeCard detail={runtime} line={line} now={now} />
        <Deployments deployments={runtime.deployments} now={now} />
        <Resources resources={runtime.resources} />
      </>
    );
  }
  if (delivery?.runs[0] !== undefined) {
    return (
      <>
        <DeliveryCard detail={delivery} now={now} />
        <PartOfChange
          project={project}
          sha={delivery.runs[0].sha}
          message={delivery.runs[0].message}
        />
        <RunEvents events={delivery.events} run={delivery.runs[0]} now={now} />
        <RecentDeploys runs={delivery.runs} now={now} />
      </>
    );
  }
  if (repository !== null && line !== null) {
    return (
      <>
        <RepositoryCard detail={repository} line={line} now={now} />
        <PartOfChange
          project={project}
          sha={repository.head?.sha ?? null}
          message={repository.head?.message ?? null}
        />
        <Scheduled workflows={repository.scheduled} now={now} />
        <PullRequests pulls={repository.pullRequests} now={now} />
      </>
    );
  }
  return null;
}
