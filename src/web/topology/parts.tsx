import { Fragment, type PointerEvent, useState } from "react";
import type { RecentCheck } from "../../shared/api";
import {
  type DeliveryPipeline,
  PIPELINE_NAMES,
  PLATFORM_NAMES,
  type RuntimePlatform,
  type TopologyNode,
} from "../../shared/topology";
import { StateIcon } from "../components/StateIcon";
import { Tooltip, type TooltipAnchor } from "../components/Tooltip";
import { REASON_LABELS } from "../format";
import { type DeliveryWords, spaced } from "./delivery-words";
import { brandStyle, type Logo, LOGOS, type LogoKey } from "./logos";
import { publicPath } from "../public-path";

/*
 * Pieces of a node shared by the canvas and the phone layout. Kept apart from the canvas so phones
 * don't load its library.
 */

export const KIND_LABELS: Record<TopologyNode["kind"], string> = {
  repository: "Repository",
  delivery: "Delivery",
  runtime: "Runtime",
  endpoint: "Endpoint",
  listing: "Listing",
};

/** A delivery line's words, with each commit in the monospaced face. */
export function LineText({ words }: { words: DeliveryWords }) {
  return (
    <>
      {words.parts.map((part, index) => (
        <Fragment key={index}>
          {index === 0 || !spaced(part) ? null : " "}
          {typeof part === "string" ? part : <span className="sha">{part.sha}</span>}
        </Fragment>
      ))}
    </>
  );
}

const PIPELINE_LOGOS: Record<DeliveryPipeline, LogoKey> = {
  "workers-builds": "cloudflare",
  "github-actions": "actions",
  dataform: "googleCloud",
  vercel: "vercel",
  netlify: "netlify",
  other: "server",
};

const PLATFORM_LOGOS: Record<RuntimePlatform, LogoKey> = {
  "cloudflare-workers": "workers",
  "google-cloud-run": "googleCloud",
  bigquery: "googleCloud",
  vercel: "vercel",
  netlify: "netlify",
  other: "server",
};

export function logoFor(node: TopologyNode): LogoKey {
  if (node.kind !== "endpoint" && node.kind !== "listing" && node.tool !== null) {
    return node.tool.mark;
  }
  if (node.kind === "repository") return "github";
  if (node.kind === "delivery") {
    return PIPELINE_LOGOS[node.pipeline];
  }
  if (node.kind === "runtime") return PLATFORM_LOGOS[node.platform];
  if (node.kind === "listing") return node.marketplace === "open-vsx" ? "openVsx" : "vscode";
  return "cloudflare";
}

/** What a node is on, as the map names it: "GitHub Actions", or "GitLab CI · reported". */
export function platformOf(node: TopologyNode): string {
  if (node.kind === "repository" || node.kind === "delivery" || node.kind === "runtime") {
    const name =
      node.tool !== null
        ? node.tool.name
        : node.kind === "repository"
          ? "GitHub"
          : node.kind === "delivery"
            ? PIPELINE_NAMES[node.pipeline]
            : PLATFORM_NAMES[node.platform];
    return node.reportedBy === null ? name : `${name} · reported`;
  }
  if (node.kind === "listing")
    return node.marketplace === "open-vsx" ? "Open VSX" : "VS Code Marketplace";
  return "Endpoint";
}

/** A mark's shape: its path in the brand colour, or its own coloured parts (Open VSX). */
export function LogoSvg({ mark }: { mark: Logo }) {
  return (
    <svg viewBox={mark.viewBox ?? "0 0 24 24"} aria-hidden="true">
      {mark.parts === undefined ? (
        <path d={mark.path} />
      ) : (
        mark.parts.map((part) => <path key={part.d} d={part.d} fill={part.fill} />)
      )}
    </svg>
  );
}

export function PlatformMark({ logo }: { logo: LogoKey }) {
  const mark = LOGOS[logo];
  return (
    <span className="tn-logo" style={brandStyle(mark)} title={mark.title}>
      <LogoSvg mark={mark} />
    </span>
  );
}

/** The project's own site icon, or a globe when there isn't one or it fails to load. */
export function SiteMark({ icon, small = false }: { icon: string | null; small?: boolean }) {
  const [failed, setFailed] = useState(false);
  if (icon !== null && !failed) {
    return (
      <span className={small ? "tn-favicon small" : "tn-logo tn-favicon"}>
        <img
          src={publicPath(icon)}
          alt=""
          referrerPolicy="no-referrer"
          decoding="async"
          onError={() => {
            setFailed(true);
          }}
        />
      </span>
    );
  }
  if (small) return null;
  return (
    <span className="tn-logo tn-globe">
      <GlobeSvg />
    </span>
  );
}

/** The globe's lines, shared by the site mark and a domain's row. */
export function GlobeSvg() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18" />
    </svg>
  );
}

/** A domain's mark on a row that needs attention: the globe, outlined in amber. */
export function DomainMark() {
  return (
    <span className="tn-logo tn-domain" title="Domain">
      <GlobeSvg />
    </span>
  );
}

/** A padlock, for a certificate. */
export function LockSvg() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

/** A certificate's mark on a row that needs attention: the padlock, outlined in amber. */
export function CertificateMark() {
  return (
    <span className="tn-logo tn-domain" title="Certificate">
      <LockSvg />
    </span>
  );
}

/** How many of an endpoint's recent checks its card draws; the rest feed the cycle history. */
const BARS_SHOWN = 32;

const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

/** What one bar stands for, for its tooltip. */
function CheckTip({ check }: { check: RecentCheck }) {
  const failed = check.outcome === "failure";
  const reason =
    check.failureReason === null
      ? "Failed"
      : check.failureReason === "unexpected_status" && check.statusCode !== null
        ? `${REASON_LABELS.unexpected_status} (${String(check.statusCode)})`
        : REASON_LABELS[check.failureReason];
  return (
    <>
      <span className="tooltip-line" data-tone={failed ? "outage" : "operational"}>
        <StateIcon tone={failed ? "outage" : "operational"} />
        {failed ? "Failed" : "Passed"}
        <span className="tooltip-value">
          {failed ? reason : check.latencyMs === null ? "" : `${String(check.latencyMs)} ms`}
        </span>
      </span>
      <span className="tooltip-meta">{CLOCK.format(Date.parse(check.runId))}</span>
    </>
  );
}

export function HistoryBars({
  recent: all,
  className = "tn-bars",
}: {
  recent: readonly RecentCheck[];
  className?: string;
}) {
  const recent = all.slice(-BARS_SHOWN);
  const [active, setActive] = useState<{ index: number; anchor: TooltipAnchor } | null>(null);
  const slowest = Math.max(
    1,
    ...recent.flatMap((check) =>
      check.outcome === "success" && check.latencyMs !== null ? [check.latencyMs] : [],
    ),
  );
  function onPointerMove(event: PointerEvent<HTMLSpanElement>) {
    if (event.pointerType === "touch" || recent.length === 0) return;
    const box = event.currentTarget.getBoundingClientRect();
    const index = Math.min(
      recent.length - 1,
      Math.max(0, Math.floor(((event.clientX - box.left) / box.width) * recent.length)),
    );
    setActive({
      index,
      anchor: { x: box.left + ((index + 0.5) / recent.length) * box.width, top: box.top },
    });
  }
  const activeCheck = active === null ? undefined : recent[active.index];
  return (
    <span
      className={className}
      aria-hidden="true"
      onPointerMove={onPointerMove}
      onPointerLeave={() => {
        setActive(null);
      }}
    >
      {recent.map((check, index) => (
        <i
          key={check.runId}
          className={
            [check.outcome === "failure" ? "fail" : "", active?.index === index ? "active" : ""]
              .join(" ")
              .trim() || undefined
          }
          style={{
            height:
              check.outcome === "failure" || check.latencyMs === null
                ? "100%"
                : `${String(Math.max(12, Math.round((check.latencyMs / (slowest * 1.08)) * 100)))}%`,
          }}
        />
      ))}
      <Tooltip anchor={active?.anchor ?? null}>
        {activeCheck === undefined ? null : <CheckTip check={activeCheck} />}
      </Tooltip>
    </span>
  );
}
