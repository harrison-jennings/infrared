import { useMemo, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { OpenIncidentSummary, SummaryResponse, TopologyProjectView } from "../../shared/api";
import { useNow } from "../api";
import { type IconTone, StateIcon } from "../components/StateIcon";
import { RelativeTime } from "../components/Time";
import { Tooltip, type TooltipAnchor } from "../components/Tooltip";
import { formatRelative } from "../format";
import type { StatusFilter } from "./filter";
import {
  type CycleCell,
  cycleHistory,
  CYCLE_HISTORY,
  greeting,
  headline,
  type Tone,
} from "./status";

const TONE_ICONS: Record<Tone, IconTone> = {
  operational: "operational",
  suspect: "suspect",
  outage: "outage",
  unknown: "none",
};

const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

function CycleTip({ cell, now }: { cell: CycleCell; now: number }) {
  const when = `${CLOCK.format(cell.at)} · ${formatRelative(new Date(cell.at).toISOString(), now)}`;
  if (cell.level === "none") {
    return (
      <>
        <span className="tooltip-line" data-tone="none">
          <StateIcon tone="none" />
          No cycle ran
        </span>
        <span className="tooltip-meta">{when}</span>
      </>
    );
  }
  const failed = cell.failed.length;
  return (
    <>
      {cell.maintenance.length > 0 ? (
        <span className="tooltip-line" data-tone="maintenance">
          <StateIcon tone="maintenance" />
          In maintenance
          <span className="tooltip-value">{cell.maintenance.join(", ")}</span>
        </span>
      ) : null}
      <span
        className="tooltip-line"
        data-tone={failed === 0 ? "operational" : cell.level === "bad" ? "outage" : "suspect"}
      >
        <StateIcon
          tone={failed === 0 ? "operational" : cell.level === "bad" ? "outage" : "suspect"}
        />
        {failed > 0
          ? `${String(failed)} of ${String(cell.checked)} failed`
          : cell.maintenance.length > 0
            ? `${String(cell.checked - cell.maintenance.length)} of ${String(cell.checked)} passed`
            : `All ${String(cell.checked)} passed`}
        {failed > 0 ? <span className="tooltip-value">{cell.failed.join(", ")}</span> : null}
      </span>
      <span className="tooltip-meta">{when}</span>
    </>
  );
}

/** The last hour of cycles, one cell a minute, with the detail of each on hover or arrow keys. */
function CycleStrip({ cells }: { cells: CycleCell[] }) {
  const now = useNow(30_000);
  const [active, setActive] = useState<{ index: number; anchor: TooltipAnchor } | null>(null);
  const withFailures = cells.filter((cell) => cell.failed.length > 0).length;
  const ran = cells.filter((cell) => cell.level !== "none").length;

  function anchorFor(strip: HTMLElement, index: number): TooltipAnchor {
    const box = strip.getBoundingClientRect();
    return { x: box.left + ((index + 0.5) / cells.length) * box.width, top: box.top };
  }
  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType === "touch") return;
    const box = event.currentTarget.getBoundingClientRect();
    const index = Math.min(
      cells.length - 1,
      Math.max(0, Math.floor(((event.clientX - box.left) / box.width) * cells.length)),
    );
    setActive({ index, anchor: anchorFor(event.currentTarget, index) });
  }
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const current = active?.index ?? cells.length - 1;
    const index = Math.min(
      cells.length - 1,
      Math.max(0, current + (event.key === "ArrowLeft" ? -1 : 1)),
    );
    setActive({ index, anchor: anchorFor(event.currentTarget, index) });
  }

  const label =
    ran === 0
      ? `No cycles in the last ${String(CYCLE_HISTORY)} minutes`
      : withFailures === 0
        ? `Last ${String(CYCLE_HISTORY)} cycles: no failures`
        : `Last ${String(CYCLE_HISTORY)} cycles: ${String(withFailures)} with failures`;
  const activeCell = active === null ? undefined : cells[active.index];

  return (
    <div className="cycles">
      <div className="cycles-head">
        <span>Last {CYCLE_HISTORY} cycles</span>
        <span>
          {ran === 0
            ? "None ran"
            : withFailures === 0
              ? "No failures"
              : `${String(withFailures)} with failures`}
        </span>
      </div>
      <div
        className="cycles-strip"
        role="img"
        aria-label={label}
        tabIndex={0}
        onPointerMove={onPointerMove}
        onPointerLeave={() => {
          setActive(null);
        }}
        onFocus={(event) => {
          setActive({
            index: cells.length - 1,
            anchor: anchorFor(event.currentTarget, cells.length - 1),
          });
        }}
        onBlur={() => {
          setActive(null);
        }}
        onKeyDown={onKeyDown}
      >
        {cells.map((cell, index) => (
          <i
            key={cell.runId}
            className={`cycle-cell ${cell.level}${active?.index === index ? " active" : ""}`}
          />
        ))}
      </div>
      <div className="cycles-axis" aria-hidden="true">
        <span>{CYCLE_HISTORY} min ago</span>
        <span>now</span>
      </div>
      <Tooltip anchor={active?.anchor ?? null}>
        {activeCell === undefined ? null : <CycleTip cell={activeCell} now={now} />}
      </Tooltip>
    </div>
  );
}

const TILES = [
  { key: "operational", label: "Operational", tone: "operational" },
  { key: "suspect", label: "Suspect", tone: "suspect" },
  { key: "outage", label: "Outage", tone: "outage" },
  { key: "maintenance", label: "Maintenance", tone: "maintenance" },
  { key: "unknown", label: "Unknown", tone: "none" },
] as const;

/**
 * The top of the Control Room: a greeting, the overall verdict in a sentence, counts by state and
 * the last hour of cycles. It takes on the colour of the worst state.
 */
export function StatusStrip({
  summary,
  open,
  projects,
  status,
  onStatus,
}: {
  summary: SummaryResponse;
  open: readonly OpenIncidentSummary[];
  projects: readonly TopologyProjectView[] | null;
  /** The ecosystem's status filter, which the tiles set. */
  status: StatusFilter;
  onStatus: (status: StatusFilter) => void;
}) {
  const now = useNow(15_000);
  const verdict = headline(summary, open, projects ?? [], now);
  const cells = useMemo(
    () => (projects === null ? [] : cycleHistory(projects, summary.lastCycle?.runId ?? null)),
    [projects, summary.lastCycle?.runId],
  );
  const { byState } = summary.monitors;
  const counts = {
    operational: byState.operational,
    suspect: byState.suspect + byState.degraded,
    outage: byState.outage,
    maintenance: byState.maintenance,
    unknown: byState.unknown,
  };

  return (
    <section
      className="status-strip"
      data-tone={verdict.tone}
      data-tiles={counts.maintenance > 0 ? 5 : 4}
      aria-labelledby="status-heading"
    >
      <div className="status-main">
        <p className="greeting">
          <span className="live" aria-hidden="true" />
          {greeting(new Date(now).getHours(), summary.displayName)}
        </p>
        <h1 id="status-heading" className="status-title">
          <StateIcon tone={TONE_ICONS[verdict.tone]} />
          {verdict.title}
        </h1>
        <p className="status-lead">{verdict.lead}</p>
        {summary.lastCycle === null ? null : (
          <p className="status-meta">
            Last cycle <RelativeTime iso={summary.lastCycle.completedAt} /> ·{" "}
            {summary.lastCycle.checked} checked · {summary.lastCycle.failed} failed
          </p>
        )}
      </div>
      <ul className="status-tiles" aria-label="Monitors by state">
        {TILES.map((tile) => {
          const count = counts[tile.key];
          const pressed = status === tile.key;
          // The maintenance count appears only while something is in maintenance.
          if (tile.key === "maintenance" && count === 0 && !pressed) return null;
          return (
            <li key={tile.key}>
              <button
                type="button"
                className="status-tile"
                data-tone={tile.tone}
                data-empty={count === 0}
                aria-pressed={pressed}
                disabled={count === 0 && !pressed}
                title={
                  pressed
                    ? "Show every project"
                    : tile.key === "maintenance"
                      ? "Show projects with monitors in maintenance"
                      : `Show projects with ${tile.label.toLowerCase()} monitors`
                }
                onClick={() => {
                  onStatus(tile.key);
                }}
              >
                <span className="status-tile-label">
                  <StateIcon tone={tile.tone} />
                  {tile.label}
                </span>
                <span className="status-tile-count">{count}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {cells.length === 0 ? null : <CycleStrip cells={cells} />}
    </section>
  );
}
