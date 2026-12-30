import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import type { CycleView } from "../../shared/api";
import { StateIcon } from "../components/StateIcon";
import { Tooltip, type TooltipAnchor } from "../components/Tooltip";
import { niceCeiling } from "../monitors/format";

const HEIGHT = 150;
const LEFT = 46;
const RIGHT = 6;
const TOP = 8;
const PLOT = HEIGHT - TOP - 24;
const MINUTE = 60_000;
const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

/** Cycles slower than this are drawn as a warning: usually a check waiting out its timeout. */
export const SLOW_CYCLE_MS = 5_000;

interface Slot {
  time: number;
  cycle: CycleView | undefined;
}

export function durationLabel(ms: number, unit = true): string {
  if (ms >= 1_000) return `${(ms / 1_000).toFixed(ms % 1_000 === 0 ? 0 : 1)}${unit ? " s" : ""}`;
  return `${String(Math.round(ms))}${unit ? " ms" : ""}`;
}

/** The last `minutes` scheduled minutes before `now`, each with its cycle if one ran. */
export function cycleSlots(cycles: readonly CycleView[], now: number, minutes = 60): Slot[] {
  const byRun = new Map(cycles.map((cycle) => [cycle.runId, cycle]));
  const last = Math.floor(now / MINUTE) * MINUTE - MINUTE;
  return Array.from({ length: minutes }, (_, index) => {
    const time = last - (minutes - 1 - index) * MINUTE;
    return { time, cycle: byRun.get(`${new Date(time).toISOString().slice(0, 16)}Z`) };
  });
}

/**
 * How long each of the last hour's cycles took, one bar per minute. Hover a bar, or focus the
 * chart and use the arrow keys, for its duration and how many monitors it checked.
 */
export function CycleChart({ slots, label }: { slots: readonly Slot[]; label: string }) {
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

  const count = slots.length;
  const step = Math.max(1, width - LEFT - RIGHT) / Math.max(1, count);
  const barWidth = Math.max(1, step - 2);
  const slowest = Math.max(1_000, ...slots.map((slot) => slot.cycle?.durationMs ?? 0));
  const max = niceCeiling(slowest * 1.1);
  const y = (ms: number) => TOP + (1 - ms / max) * PLOT;
  const every = Math.max(1, Math.ceil(count / Math.max(2, Math.floor((width - LEFT) / 72))));

  function show(index: number) {
    const clamped = Math.max(0, Math.min(count - 1, index));
    const rect = box.current?.getBoundingClientRect();
    const slot = slots[clamped];
    if (rect === undefined || slot === undefined) return;
    setSelection({
      index: clamped,
      anchor: {
        x: rect.left + LEFT + (clamped + 0.5) * step,
        top: rect.top + y(slot.cycle?.durationMs ?? 0) - 2,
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
  const active = selection === null ? undefined : slots[selection.index];

  return (
    <div
      ref={box}
      className="cycle-chart"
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
                  {tick === 0 ? "0" : durationLabel(tick, tick === max)}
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
          {slots.map((slot, index) => {
            const x0 = LEFT + index * step + 1;
            if (slot.cycle === undefined) {
              return (
                <rect
                  key={slot.time}
                  className="chart-zero"
                  x={x0}
                  y={TOP + PLOT - 1}
                  width={barWidth}
                  height={1}
                />
              );
            }
            const top = y(slot.cycle.durationMs);
            const height = Math.max(2, TOP + PLOT - top);
            const radius = Math.min(2.5, barWidth / 2, height);
            const start = TOP + PLOT - height;
            return (
              <path
                key={slot.time}
                className={slot.cycle.durationMs > SLOW_CYCLE_MS ? "cycle-bar slow" : "cycle-bar"}
                d={`M${x0.toFixed(1)} ${String(TOP + PLOT)}V${(start + radius).toFixed(1)}q0 -${String(radius)} ${String(radius)} -${String(radius)}h${(barWidth - 2 * radius).toFixed(1)}q${String(radius)} 0 ${String(radius)} ${String(radius)}V${String(TOP + PLOT)}Z`}
              />
            );
          })}
          {slots.map((slot, index) =>
            index % every === 0 ? (
              <text
                key={slot.time}
                className="chart-axis"
                x={LEFT + (index + 0.5) * step}
                y={HEIGHT - 6}
                textAnchor="middle"
              >
                {CLOCK.format(slot.time)}
              </text>
            ) : null,
          )}
        </svg>
      )}
      <Tooltip anchor={selection?.anchor ?? null}>
        {active === undefined ? null : (
          <>
            {active.cycle === undefined ? (
              <span className="tooltip-line" data-tone="none">
                <StateIcon tone="none" />
                No cycle ran
              </span>
            ) : (
              <span
                className="tooltip-line"
                data-tone={active.cycle.durationMs > SLOW_CYCLE_MS ? "suspect" : "operational"}
              >
                <StateIcon
                  tone={active.cycle.durationMs > SLOW_CYCLE_MS ? "suspect" : "operational"}
                />
                {durationLabel(active.cycle.durationMs)}
                <span className="tooltip-value">
                  {active.cycle.checked} checked
                  {active.cycle.failed > 0 ? `, ${String(active.cycle.failed)} failed` : ""}
                </span>
              </span>
            )}
            <span className="tooltip-meta">{CLOCK.format(active.time)}</span>
          </>
        )}
      </Tooltip>
    </div>
  );
}
