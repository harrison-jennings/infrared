import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import { StateIcon } from "../components/StateIcon";
import { Tooltip, type TooltipAnchor } from "../components/Tooltip";
import { dayLabel, niceCeiling } from "../monitors/format";
import { type DayDowntime, durationText } from "./format";

const HEIGHT = 150;
const LEFT = 46;
const RIGHT = 6;
const TOP = 8;
const PLOT = HEIGHT - TOP - 24;
const DATE = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

/**
 * Minutes spent in incidents on each day, as bars rounded at the top, with any maintenance stacked
 * on top, hatched. Hover a day, or focus the chart and use the arrow keys, to see which incidents it
 * held.
 */
export function DowntimeChart({ days, label }: { days: readonly DayDowntime[]; label: string }) {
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

  const count = days.length;
  const step = Math.max(1, width - LEFT - RIGHT) / Math.max(1, count);
  const barWidth = Math.max(1.5, step - 2);
  const max = niceCeiling(
    Math.max(10, ...days.map((day) => day.minutes + (day.maintenance ?? 0))) * 1.05,
  );
  const y = (minutes: number) => TOP + (1 - minutes / max) * PLOT;
  const every = Math.max(1, Math.ceil(count / (count > 30 ? 9 : 7)));

  function show(index: number) {
    const clamped = Math.max(0, Math.min(count - 1, index));
    const rect = box.current?.getBoundingClientRect();
    const day = days[clamped];
    if (rect === undefined || day === undefined) return;
    setSelection({
      index: clamped,
      anchor: { x: rect.left + LEFT + (clamped + 0.5) * step, top: rect.top + y(day.minutes) - 2 },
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
  const active = selection === null ? undefined : days[selection.index];

  return (
    <div
      ref={box}
      className="downtime-chart"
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
                  {Math.round(tick)}
                  {tick === max ? " min" : ""}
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
          <defs>
            <pattern
              id="maintenance-hatch"
              width="4"
              height="4"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <rect width="4" height="4" className="chart-maintenance-back" />
              <rect width="2" height="4" className="chart-maintenance-line" />
            </pattern>
          </defs>
          {days.map((day, index) => {
            const minutes = day.maintenance ?? 0;
            if (minutes <= 0) return null;
            // Stacked on top of the day's downtime, hatched, so it's seen but never read as it.
            const top = y(day.minutes + minutes);
            const bottom = y(day.minutes);
            return (
              <rect
                key={`maintenance-${String(day.start)}`}
                className="chart-maintenance"
                x={LEFT + index * step + 1}
                y={top}
                width={barWidth}
                height={Math.max(1, bottom - top - (day.minutes > 0 ? 1 : 0))}
                rx={Math.min(2, barWidth / 2)}
                fill="url(#maintenance-hatch)"
              />
            );
          })}
          {days.map((day, index) => {
            const x0 = LEFT + index * step + 1;
            if (day.minutes <= 0) {
              return (
                <rect
                  key={day.start}
                  className="chart-zero"
                  x={x0}
                  y={TOP + PLOT - 1}
                  width={barWidth}
                  height={1}
                />
              );
            }
            const top = y(day.minutes);
            const height = TOP + PLOT - top;
            const radius = Math.min(3, barWidth / 2, height);
            return (
              <path
                key={day.start}
                className="chart-bar"
                d={`M${x0.toFixed(1)} ${String(TOP + PLOT)}V${(top + radius).toFixed(1)}q0 -${String(radius)} ${String(radius)} -${String(radius)}h${(barWidth - 2 * radius).toFixed(1)}q${String(radius)} 0 ${String(radius)} ${String(radius)}V${String(TOP + PLOT)}Z`}
              />
            );
          })}
          {days.map((day, index) =>
            index % every === 0 ? (
              <text
                key={day.start}
                className="chart-axis"
                x={LEFT + (index + 0.5) * step}
                y={HEIGHT - 6}
                textAnchor="middle"
              >
                {DATE.format(day.start)}
              </text>
            ) : null,
          )}
        </svg>
      )}
      <Tooltip anchor={selection?.anchor ?? null}>
        {active === undefined ? null : (
          <>
            {(active.maintenance ?? 0) > 0 ? (
              <span className="tooltip-line" data-tone="maintenance">
                <StateIcon tone="paused" />
                In maintenance
                <span className="tooltip-value">{durationText(active.maintenance ?? 0)}</span>
              </span>
            ) : null}
            {active.incidents.length === 0 ? (
              <span className="tooltip-line" data-tone="operational">
                <StateIcon tone="operational" />
                No downtime
              </span>
            ) : (
              <>
                <span className="tooltip-line" data-tone="outage">
                  <StateIcon tone="outage" />
                  {durationText(active.minutes)}
                  <span className="tooltip-value">
                    {active.incidents.length}{" "}
                    {active.incidents.length === 1 ? "incident" : "incidents"}
                  </span>
                </span>
                {active.incidents.map((incident) => (
                  <span key={incident.id} className="tooltip-meta">
                    {incident.host ?? incident.monitorLabel}
                  </span>
                ))}
              </>
            )}
            <span className="tooltip-meta">{dayLabel(active.start)}</span>
          </>
        )}
      </Tooltip>
    </div>
  );
}
