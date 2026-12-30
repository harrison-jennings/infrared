import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import type { CheckRecord } from "../../shared/api";
import { StateIcon } from "../components/StateIcon";
import { Tooltip, type TooltipAnchor } from "../components/Tooltip";
import { describeCheck } from "../format";
import { dayLabel, niceCeiling } from "../monitors/format";

const HEIGHT = 170;
const LEFT = 50;
const RIGHT = 6;
const TOP = 8;
const PLOT = HEIGHT - TOP - 24;
const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

/**
 * Every check around an incident, one bar each: passing checks by response time, failed checks at
 * full height in red. Hover, or focus and use the arrow keys, for a check's result and time.
 */
export function ChecksChart({ checks, label }: { checks: readonly CheckRecord[]; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [selection, setSelection] = useState<{ index: number; anchor: TooltipAnchor } | null>(null);
  useEffect(() => {
    const element = box.current;
    if (element === null) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined) setWidth(entry.contentRect.width);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);

  const count = checks.length;
  const step = Math.max(1, width - LEFT - RIGHT) / Math.max(1, count);
  const barWidth = Math.max(1, step - 2);
  const slowest = Math.max(
    100,
    ...checks.flatMap((check) =>
      check.outcome === "success" && check.latencyMs !== null ? [check.latencyMs] : [],
    ),
  );
  const max = niceCeiling(slowest * 1.15);
  const heightOf = (check: CheckRecord) =>
    check.outcome === "failure" || check.latencyMs === null
      ? PLOT
      : Math.max(2, (check.latencyMs / max) * PLOT);
  const y = (value: number) => TOP + (1 - value / max) * PLOT;
  // Room for a time label roughly every 72px, so they never collide on narrow screens.
  const every = Math.max(1, Math.ceil(count / Math.max(2, Math.floor((width - LEFT) / 72))));

  function show(index: number) {
    const clamped = Math.max(0, Math.min(count - 1, index));
    const rect = box.current?.getBoundingClientRect();
    const check = checks[clamped];
    if (rect === undefined || check === undefined) return;
    setSelection({
      index: clamped,
      anchor: {
        x: rect.left + LEFT + (clamped + 0.5) * step,
        top: rect.top + TOP + PLOT - heightOf(check) - 2,
      },
    });
  }
  function onPointerMove(event: PointerEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const index = Math.floor((event.clientX - rect.left - LEFT) / step);
    if (index < 0 || index >= count) setSelection(null);
    else show(index);
  }
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    show((selection?.index ?? count - 1) + (event.key === "ArrowLeft" ? -1 : 1));
  }
  const active = selection === null ? undefined : checks[selection.index];

  return (
    <div
      ref={box}
      className="checks-chart"
      role="img"
      aria-label={label}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onFocus={() => {
        show(selection?.index ?? count - 1);
      }}
      onBlur={() => {
        setSelection(null);
      }}
    >
      {width === 0 ? null : (
        <svg
          width={width}
          height={HEIGHT}
          aria-hidden="true"
          onPointerMove={onPointerMove}
          onPointerLeave={() => {
            setSelection(null);
          }}
        >
          <g className="chart-grid">
            {[0, max / 2, max].map((tick) => (
              <g key={tick}>
                <line x1={LEFT} x2={width - RIGHT} y1={y(tick)} y2={y(tick)} />
                <text x={LEFT - 8} y={y(tick) + 3.5} textAnchor="end">
                  {Math.round(tick).toLocaleString()}
                  {tick === max ? " ms" : ""}
                </text>
              </g>
            ))}
          </g>
          {selection === null ? null : (
            <rect
              className="chart-column"
              x={LEFT + selection.index * step}
              y={TOP}
              width={step}
              height={PLOT}
              rx={3}
            />
          )}
          {checks.map((check, index) => {
            const height = heightOf(check);
            const x0 = LEFT + index * step + 1;
            const top = TOP + PLOT - height;
            const radius = Math.min(2.5, barWidth / 2, height);
            return (
              <path
                key={check.runId}
                className={check.outcome === "failure" ? "check-bar failed" : "check-bar"}
                d={`M${x0.toFixed(1)} ${String(TOP + PLOT)}V${(top + radius).toFixed(1)}q0 -${String(radius)} ${String(radius)} -${String(radius)}h${(barWidth - 2 * radius).toFixed(1)}q${String(radius)} 0 ${String(radius)} ${String(radius)}V${String(TOP + PLOT)}Z`}
              />
            );
          })}
          {checks.map((check, index) =>
            index % every === 0 ? (
              <text
                key={check.runId}
                className="chart-axis"
                x={LEFT + (index + 0.5) * step}
                y={HEIGHT - 6}
                textAnchor="middle"
              >
                {CLOCK.format(Date.parse(check.checkedAt))}
              </text>
            ) : null,
          )}
        </svg>
      )}
      <Tooltip anchor={selection?.anchor ?? null}>
        {active === undefined ? null : (
          <>
            <span
              className="tooltip-line"
              data-tone={active.outcome === "failure" ? "outage" : "operational"}
            >
              <StateIcon tone={active.outcome === "failure" ? "outage" : "operational"} />
              {active.outcome === "failure" ? "Failed" : "Passed"}
              <span className="tooltip-value">
                {active.outcome === "failure"
                  ? describeCheck(active)
                  : active.latencyMs === null
                    ? ""
                    : `${String(active.latencyMs)} ms`}
              </span>
            </span>
            <span className="tooltip-meta">
              {CLOCK.format(Date.parse(active.checkedAt))} ·{" "}
              {dayLabel(Date.parse(active.checkedAt))}
            </span>
          </>
        )}
      </Tooltip>
    </div>
  );
}
