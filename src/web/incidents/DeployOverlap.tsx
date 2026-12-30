import { Fragment } from "react";
import { Link } from "react-router";
import type { IncidentDeployView, IncidentDeploysView, IncidentSummary } from "../../shared/api";
import { StateIcon } from "../components/StateIcon";
import { runTone, shortVersion } from "../topology/delivery-words";
import { brandStyle, LOGOS, type LogoKey } from "../topology/logos";
import { LogoSvg } from "../topology/parts";
import { changeLink } from "../topology/node-link";
import {
  deployRelation,
  deploySpan,
  deploySpanText,
  deployTitle,
  previousText,
  servingText,
} from "./deploy-overlap";
import { OffsiteLink } from "../components/OffsiteLink";

const pct = (value: number) => `${value.toFixed(2)}%`;

const PLATFORM_LOGOS: Record<string, LogoKey> = {
  "Workers Builds": "cloudflare",
  "GitHub Actions": "actions",
  Dataform: "googleCloud",
  Vercel: "vercel",
  Netlify: "netlify",
};

/** Where a deploy and the incident sit on one axis, as percentages. */
function bars(
  deploy: IncidentDeployView,
  incident: Pick<IncidentSummary, "openedAt" | "recoveredAt">,
  now: number,
) {
  const span = deploySpan(deploy, now);
  const start = Date.parse(span.start);
  const end = span.end === null ? now : Date.parse(span.end);
  const opened = Date.parse(incident.openedAt);
  const recovered = incident.recoveredAt === null ? now : Date.parse(incident.recoveredAt);
  const from = Math.min(start, opened);
  const total = Math.max(1, Math.max(end, recovered) - from);
  const bar = (a: number, b: number) => ({
    left: ((a - from) / total) * 100,
    width: Math.max(2, ((b - a) / total) * 100),
  });
  return { deploy: bar(start, end), incident: bar(opened, recovered) };
}

/** One deploy: what it was, its commit, its span and how it sits against the incident. */
function DeployCard({
  deploy,
  project,
  incident,
  now,
}: {
  deploy: IncidentDeployView;
  project: string;
  incident: Pick<IncidentSummary, "openedAt" | "recoveredAt">;
  now: number;
}) {
  const title = deployTitle(deploy);
  const run = deploy.kind === "run" ? deploy.run : null;
  const served = deploy.kind === "deployment" ? deploy.deployment.versions[0] : undefined;
  const sha = run?.sha ?? served?.sha ?? null;
  const message = run?.message ?? served?.message ?? null;
  const commitUrl = run?.commitUrl ?? served?.commitUrl ?? null;
  const version = run?.version ?? served?.version ?? null;
  const mark =
    LOGOS[
      deploy.kind === "run"
        ? (deploy.mark ?? PLATFORM_LOGOS[deploy.platform] ?? "actions")
        : "workers"
    ];
  const tone = run === null ? "operational" : runTone(run.state);
  const previous = previousText(deploy, now);
  const shape = bars(deploy, incident, now);
  return (
    <li className="overlap-event overlap-deploy" data-tone={tone} style={brandStyle(mark)}>
      <span className="overlap-logo" aria-hidden="true">
        <LogoSvg mark={mark} />
      </span>
      <span className="overlap-text">
        <strong>
          <StateIcon tone={tone} />
          {title.lead} {title.ref === "" ? null : <span className="sha">{title.ref}</span>}
        </strong>
        {message === null ? null : <q className="overlap-message">{message}</q>}
        <span className="overlap-meta">
          <span>
            {deploy.kind === "run"
              ? [deploy.platform, deploy.runtime].filter((part) => part !== null).join(" · ")
              : "Cloudflare Workers"}
          </span>
          <span className="mono">{deploySpanText(deploy, now)}</span>
          {version === null || deploy.kind === "deployment" ? null : (
            <span>
              Version <span className="sha">{shortVersion(version)}</span>
            </span>
          )}
          {previous === null ? null : <span>{previous}</span>}
        </span>
        <span className="overlap-actions">
          {sha === null ? null : (
            <Link className="nd-btn" to={changeLink(project, sha)} preventScrollReset>
              Commit details
            </Link>
          )}
          {commitUrl === null ? null : (
            <OffsiteLink className="nd-btn" href={commitUrl}>
              View commit
              <span className="visually-hidden"> (opens in a new tab)</span>
            </OffsiteLink>
          )}
          {run?.url == null ? null : (
            <OffsiteLink className="nd-btn" href={run.url}>
              Open {run.reference?.kind ?? "run"}
              <span className="visually-hidden"> (opens in a new tab)</span>
            </OffsiteLink>
          )}
        </span>
      </span>
      <span className="overlap-when">
        <span className="overlap-bars" aria-hidden="true">
          <i
            className="bar-deploy"
            style={{ left: pct(shape.deploy.left), width: pct(shape.deploy.width) }}
          />
          <i
            className="bar-incident"
            style={{ left: pct(shape.incident.left), width: pct(shape.incident.width) }}
          />
        </span>
        <span className="overlap-key" aria-hidden="true">
          <span>
            <i className="key-deploy" />
            {deploy.label}
          </span>
          <span>
            <i className="key-incident" />
            This incident
          </span>
        </span>
        <span className="overlap-relation">{deployRelation(deploy, incident.openedAt, now)}</span>
      </span>
    </li>
  );
}

/**
 * Deploys on the endpoint's path (or what a heartbeat runs on) while the incident was happening, from 30 minutes before it
 * opened, then what each runtime served when it opened. When each happened, never why.
 */
export function DeployOverlap({
  view,
  incident,
  where,
  now,
}: {
  view: IncidentDeploysView;
  incident: Pick<IncidentSummary, "openedAt" | "recoveredAt">;
  /** What was looked at: "this endpoint’s path", "what this heartbeat runs on". */
  where: string;
  now: number;
}) {
  return (
    <>
      {view.deploys.length === 0 ? (
        view.expired ? null : (
          <p className="overlap-none">
            <StateIcon tone="operational" />
            <span>No deploys on {where} at the time.</span>
          </p>
        )
      ) : (
        <ul className="overlap-list" aria-label="Deploys">
          {view.deploys.map((deploy) => (
            <DeployCard
              key={deploy.kind === "run" ? deploy.run.id : deploy.deployment.id}
              deploy={deploy}
              project={view.project}
              incident={incident}
              now={now}
            />
          ))}
        </ul>
      )}
      {view.serving.length === 0 ? null : (
        <p className="overlap-note overlap-serving">
          {view.serving.map((entry, index) => (
            <Fragment key={entry.node}>
              {index === 0 ? null : <br />}
              {servingText(entry, incident.openedAt)}.
            </Fragment>
          ))}
        </p>
      )}
      {view.expired ? (
        <p className="overlap-note">Deploys are kept for 90 days, so any from then are gone.</p>
      ) : null}
    </>
  );
}
