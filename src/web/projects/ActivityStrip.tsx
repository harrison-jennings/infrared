import { type CSSProperties, useLayoutEffect, useRef, useState } from "react";
import { Tooltip, type TooltipAnchor } from "../components/Tooltip";
import { durationText } from "../incidents/format";
import { type StripDay, stripDayWords, stripMarks } from "./history";

const DAY_LABEL = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric" });
const DATE = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const MONTH = new Intl.DateTimeFormat(undefined, { month: "short" });
const WEEKDAY_DATE = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
});

/** The tallest downtime bar, in pixels. */
const BAR_MAX = 34;

/** "9m" or "2h": short enough to sit under a narrow bar. */
function shortMinutes(minutes: number): string {
  return minutes < 60 ? `${String(minutes)}m` : `${String(Math.round(minutes / 60))}h`;
}

/** Which days carry a date under them: every day over a week, weekly over a month, else months. */
function dayLabel(days: readonly StripDay[], index: number): string | null {
  const day = days[index];
  if (day === undefined) return null;
  if (index === days.length - 1) return "Today";
  if (days.length <= 7) return DAY_LABEL.format(day.start);
  // Weekly dates, leaving room for "Today" at the end.
  if (days.length <= 31) {
    return index % 7 === 0 && index < days.length - 4 ? DATE.format(day.start) : null;
  }
  return (index === 0 || new Date(day.start).getDate() === 1) && index < days.length - 6
    ? MONTH.format(day.start)
    : null;
}

/**
 * Deploys and downtime for each of the viewer's days, on one axis: a dot per deploy (a ring for a
 * failed one, or one no commit made), a diamond per release, and a bar for the minutes down. A busy
 * day shows its first few marks and a count of the rest. A day with something on it opens that day
 * in the history below. Timing only, never cause.
 */
export function ActivityStrip({
  days,
  now,
  onPick,
}: {
  days: readonly StripDay[];
  now: number;
  onPick: (start: number) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<{ index: number; anchor: TooltipAnchor } | null>(null);
  // Where the strip is wider than the screen it scrolls, starting at today.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element !== null) element.scrollLeft = element.scrollWidth;
  }, [days.length]);

  const tallest = days.reduce<StripDay | null>(
    (worst, day) => (day.downMinutes > (worst?.downMinutes ?? 0) ? day : worst),
    null,
  );
  const show = (index: number, target: HTMLElement) => {
    const rect = target.getBoundingClientRect();
    setTip({ index, anchor: { x: rect.left + rect.width / 2, top: rect.top + 4 } });
  };
  const hide = () => {
    setTip(null);
  };
  const first = days[0];
  const span = days.length > 31 ? "long" : days.length > 7 ? "month" : "week";
  const active = tip === null ? undefined : days[tip.index];

  return (
    <>
      <div className="strip-scroll" ref={scroller}>
        <ol className="strip" data-span={span} aria-label="Deploys and downtime by day">
          {days.map((day, index) => {
            const label = dayLabel(days, index);
            const busy = day.deploys.length > 0 || day.releases.length > 0 || day.downMinutes > 0;
            const style = { "--i": index } as CSSProperties;
            const { marks, more } = stripMarks(day);
            const content = (
              <>
                <span className="strip-up" aria-hidden="true">
                  {marks.map((mark, n) =>
                    mark.kind === "release" ? (
                      <i key={`release-${mark.tag}`} className="strip-release" />
                    ) : (
                      <i
                        // Deploys have no identity of their own here; their order is stable.
                        key={n}
                        className="strip-dot"
                        data-state={mark.state}
                        data-kind={mark.from}
                      />
                    ),
                  )}
                  {more > 0 ? (
                    <i className="strip-more">
                      +<span className="strip-more-count">{more}</span>
                    </i>
                  ) : null}
                </span>
                <span className="strip-down" aria-hidden="true">
                  {day.downMinutes > 0 && tallest !== null ? (
                    <>
                      <i
                        className="strip-bar"
                        style={{
                          height: `${String(Math.max(3, Math.round((day.downMinutes / tallest.downMinutes) * BAR_MAX)))}px`,
                        }}
                      />
                      <span className="strip-minutes">{shortMinutes(day.downMinutes)}</span>
                    </>
                  ) : null}
                </span>
                <span className="strip-label" aria-hidden="true">
                  {label}
                </span>
              </>
            );
            return (
              <li
                key={day.start}
                className="strip-day"
                data-today={index === days.length - 1 || undefined}
                style={style}
              >
                {busy ? (
                  <button
                    type="button"
                    className="strip-col"
                    aria-label={stripDayWords(day, now)}
                    onPointerEnter={(event) => {
                      show(index, event.currentTarget);
                    }}
                    onPointerLeave={hide}
                    onFocus={(event) => {
                      show(index, event.currentTarget);
                    }}
                    onBlur={hide}
                    onClick={() => {
                      hide();
                      onPick(day.start);
                    }}
                  >
                    {content}
                  </button>
                ) : (
                  <span className="strip-col">{content}</span>
                )}
              </li>
            );
          })}
        </ol>
      </div>
      <p className="strip-foot">
        <span>
          {tallest === null
            ? "No downtime in this range."
            : `Tallest bar: ${durationText(tallest.downMinutes)} down on ${WEEKDAY_DATE.format(tallest.start)}.`}
        </span>
        {first === undefined ? null : <span>{DATE.format(first.start)} to today</span>}
      </p>
      <Tooltip anchor={tip?.anchor ?? null}>
        {active === undefined ? null : (
          <span className="tooltip-meta">{stripDayWords(active, now)}</span>
        )}
      </Tooltip>
    </>
  );
}
