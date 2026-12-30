import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import type { StatsBucket } from "../../shared/api";
import { Tooltip, type TooltipAnchor } from "../components/Tooltip";
import { niceCeiling, sliceTone } from "./format";
import { Ms } from "./Ms";
import { SliceTip } from "./SliceTip";

const HEIGHT = 236;
const LEFT = 50;
const RIGHT = 8;
const TOP = 10;
const PLOT = 168;
const LANE = 10;
const LANE_Y = TOP + PLOT + 10;

const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const WEEKDAY = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const SHORT_DATE = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

const LANE_FILL = {
  ok: "color-mix(in srgb, var(--state-operational) 38%, transparent)",
  warn: "var(--state-warning)",
  bad: "var(--state-outage)",
  none: "var(--border-strong)",
  maintenance: "url(#lane-maintenance)",
} as const;

/**
 * Response time over a window: the median as a line over a band up to the 95th percentile, with each
 * slice's checks as a lane of cells beneath. Hover or use the arrow keys for a slice's figures.
 */
export function ResponseChart({
  buckets,
  label,
}: {
  buckets: readonly StatsBucket[];
  label: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [selection, setSelection] = useState<{ index: number; anchor: TooltipAnchor } | null>(null);
  const active = selection?.index ?? null;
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

  const count = buckets.length;
  const plotWidth = Math.max(1, width - LEFT - RIGHT);
  const step = plotWidth / Math.max(1, count);
  const top = Math.max(50, ...buckets.map((bucket) => bucket.p95Ms ?? bucket.medianMs ?? 0));
  const max = niceCeiling(top * 1.08);
  const x = (index: number) => LEFT + (index + 0.5) * step;
  const y = (value: number) => TOP + (1 - value / max) * PLOT;

  // Runs of slices with data, so gaps break the line rather than bridging them.
  const runs: number[][] = [];
  let run: number[] = [];
  buckets.forEach((bucket, index) => {
    if (bucket.medianMs !== null) run.push(index);
    else if (run.length > 0) {
      runs.push(run);
      run = [];
    }
  });
  if (run.length > 0) runs.push(run);
  const point = (index: number, value: number | null) =>
    `${x(index).toFixed(1)} ${y(value ?? 0).toFixed(1)}`;
  const band = runs
    .map(
      (indexes) =>
        `M${indexes.map((i) => point(i, buckets[i]?.p95Ms ?? null)).join("L")}L${[...indexes]
          .reverse()
          .map((i) => point(i, buckets[i]?.medianMs ?? null))
          .join("L")}Z`,
    )
    .join("");
  const line = runs
    .map((indexes) => `M${indexes.map((i) => point(i, buckets[i]?.medianMs ?? null)).join("L")}`)
    .join("");
  const every = Math.max(1, Math.ceil(count / 6));
  const minutes = buckets[0]?.minutes ?? 1;
  // Hours for a day or less, weekdays for a week, dates beyond that.
  const axis = minutes >= 1440 ? SHORT_DATE : minutes >= 120 ? WEEKDAY : CLOCK;

  // Called from event handlers only, where reading the element's position is allowed.
  function show(index: number) {
    const clamped = Math.max(0, Math.min(count - 1, index));
    const rect = box.current?.getBoundingClientRect();
    setSelection(
      rect === undefined
        ? null
        : { index: clamped, anchor: { x: rect.left + x(clamped), top: rect.top + TOP } },
    );
  }
  function onPointerMove(event: PointerEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    show(Math.floor((event.clientX - rect.left - LEFT) / step));
  }
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    show((active ?? count - 1) + (event.key === "ArrowLeft" ? -1 : 1));
  }

  const activeBucket = active === null ? undefined : buckets[active];

  return (
    <div
      ref={box}
      className="response-chart"
      role="img"
      aria-label={label}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onFocus={() => {
        show(active ?? count - 1);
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
                  {tick.toLocaleString()}
                  {tick === max ? " ms" : ""}
                </text>
              </g>
            ))}
          </g>
          <path className="chart-band" d={band} />
          <path className="chart-line" d={line} />
          <text className="chart-axis" x={LEFT - 8} y={LANE_Y + 8.5} textAnchor="end">
            up
          </text>
          <defs>
            <pattern
              id="lane-maintenance"
              width="4"
              height="4"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <rect width="4" height="4" className="chart-maintenance-back" />
              <rect width="2" height="4" className="chart-maintenance-line" />
            </pattern>
          </defs>
          {buckets.map((bucket, index) => (
            <rect
              key={bucket.start}
              x={LEFT + index * step + 1}
              y={LANE_Y}
              width={Math.max(1, step - 2)}
              height={LANE}
              rx={2}
              fill={LANE_FILL[sliceTone(bucket)]}
            />
          ))}
          {buckets.map((bucket, index) =>
            index % every === 0 ? (
              <text
                key={bucket.start}
                className="chart-axis"
                x={x(index)}
                y={LANE_Y + LANE + 16}
                textAnchor="middle"
              >
                {axis.format(Date.parse(bucket.start))}
              </text>
            ) : null,
          )}
          {active === null ? null : (
            <>
              <line
                className="chart-hair"
                x1={x(active)}
                x2={x(active)}
                y1={TOP}
                y2={LANE_Y + LANE}
              />
              {activeBucket?.medianMs == null ? null : (
                <circle
                  className="chart-point"
                  cx={x(active)}
                  cy={y(activeBucket.medianMs)}
                  r={4}
                />
              )}
            </>
          )}
        </svg>
      )}
      <Tooltip anchor={selection?.anchor ?? null}>
        {activeBucket === undefined ? null : (
          <>
            {activeBucket.medianMs === null ? null : (
              <span className="tooltip-figures">
                <span>
                  <b>
                    <Ms value={activeBucket.medianMs} approximate={activeBucket.minutes > 1} />
                  </b>{" "}
                  median
                </span>
                {activeBucket.minutes === 1 || activeBucket.p95Ms === null ? null : (
                  <span>
                    <b>
                      <Ms value={activeBucket.p95Ms} approximate />
                    </b>{" "}
                    95th percentile
                  </span>
                )}
              </span>
            )}
            <SliceTip bucket={activeBucket} showMedian={false} />
          </>
        )}
      </Tooltip>
    </div>
  );
}
