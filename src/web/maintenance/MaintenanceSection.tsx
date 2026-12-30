import { useEffect, useRef, useState } from "react";
import type { HeartbeatSummary, MaintenanceWindowView, MonitorSummary } from "../../shared/api";
import { HeartIcon } from "../components/HeartIcon";
import { sendJson, useNow } from "../api";
import { stopwatch } from "../controlroom/status";
import { useSummary } from "../summary";
import { MaintenanceIcon } from "./MaintenanceForm";
import { windowDay, windowLength, windowOutcome, windowTimes, clock } from "./format";
import { publicPath } from "../public-path";

/** A monitor a window covers, by its host and site icon. */
function MonitorChip({ monitor, id }: { monitor: MonitorSummary | undefined; id: string }) {
  const host = monitor === undefined ? id : new URL(monitor.url).host;
  return (
    <span className="maint-chip">
      {monitor?.icon == null ? (
        <svg viewBox="0 0 16 16" aria-hidden="true" className="maint-chip-globe">
          <circle cx="8" cy="8" r="6" />
          <path d="M2 8h12M8 2a9 9 0 0 1 0 12a9 9 0 0 1 0-12" />
        </svg>
      ) : (
        <img src={publicPath(monitor.icon)} alt="" />
      )}
      {host}
    </span>
  );
}

/** A heartbeat a window covers, by its name beside a heart. */
function HeartbeatChip({ heartbeat }: { heartbeat: HeartbeatSummary }) {
  return (
    <span className="maint-chip">
      <HeartIcon state="ran" className="heart maint-chip-heart" />
      {heartbeat.label}
    </span>
  );
}

function Chips({
  window,
  monitors,
  heartbeats,
}: {
  window: MaintenanceWindowView;
  monitors: ReadonlyMap<string, MonitorSummary>;
  heartbeats: ReadonlyMap<string, HeartbeatSummary>;
}) {
  return (
    <span className="maint-chips">
      {window.monitorIds.map((id) => {
        // Monitors and heartbeats share one namespace of IDs.
        const heartbeat = heartbeats.get(id);
        return heartbeat === undefined ? (
          <MonitorChip key={id} id={id} monitor={monitors.get(id)} />
        ) : (
          <HeartbeatChip key={id} heartbeat={heartbeat} />
        );
      })}
    </span>
  );
}

const NO_HEARTBEATS: ReadonlyMap<string, HeartbeatSummary> = new Map();

/**
 * A button that asks once more before it acts, for changes that can't be undone: the first press
 * arms it, the second within a few seconds acts.
 */
function ConfirmButton({
  label,
  confirm,
  onConfirm,
  className = "maint-button small",
}: {
  label: string;
  confirm: string;
  onConfirm: () => void;
  className?: string;
}) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = window.setTimeout(() => {
      setArmed(false);
    }, 4000);
    return () => {
      window.clearTimeout(timer);
    };
  }, [armed]);
  return (
    <button
      type="button"
      className={armed ? `${className} armed` : className}
      onClick={() => {
        if (armed) onConfirm();
        else setArmed(true);
      }}
    >
      {armed ? confirm : label}
    </button>
  );
}

/** Extends a window in progress by a chosen amount, from a small menu. */
function ExtendMenu({ onExtend }: { onExtend: (minutes: number) => void }) {
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function close(event: Event) {
      const element = menu.current;
      if (!element?.open) return;
      if (event instanceof KeyboardEvent) {
        if (event.key === "Escape") element.open = false;
        return;
      }
      if (!element.contains(event.target as Node)) element.open = false;
    }
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, []);
  return (
    <details ref={menu} className="maint-extend">
      <summary className="maint-button small">Extend</summary>
      <div className="maint-extend-panel">
        {[15, 30, 60].map((minutes) => (
          <button
            key={minutes}
            type="button"
            onClick={() => {
              if (menu.current !== null) menu.current.open = false;
              onExtend(minutes);
            }}
          >
            {minutes === 60 ? "1 hour" : `${String(minutes)} minutes`} more
          </button>
        ))}
      </div>
    </details>
  );
}

/**
 * A window in progress: what's happening and on which monitors, when it ends with a countdown, and
 * ways to extend it or end it now.
 */
export function MaintenanceBanner({
  window: active,
  monitors,
  heartbeats = NO_HEARTBEATS,
  onChanged,
  showMonitors = true,
}: {
  window: MaintenanceWindowView;
  monitors: ReadonlyMap<string, MonitorSummary>;
  heartbeats?: ReadonlyMap<string, HeartbeatSummary>;
  onChanged: () => void;
  showMonitors?: boolean;
}) {
  const now = useNow(1000);
  const [problem, setProblem] = useState<string | null>(null);
  const { reload: reloadSummary } = useSummary();
  const left = Math.max(0, Date.parse(active.endsAt) - now);

  async function act(path: string, body?: unknown) {
    setProblem(null);
    const result = await sendJson("POST", `/api/maintenance/${active.id}/${path}`, body);
    if (!result.ok)
      setProblem("Couldn’t change the window. It may have just ended: reload the page to see.");
    // The Control Room's counts and verdict come from the shared summary.
    reloadSummary();
    onChanged();
  }

  return (
    <section className="maint-banner" aria-labelledby={`maint-${active.id}`}>
      <span className="maint-banner-icon" aria-hidden="true">
        <MaintenanceIcon />
      </span>
      <span className="maint-banner-text">
        <strong id={`maint-${active.id}`}>
          <span className="maint-banner-kicker">Maintenance in progress: </span>
          {active.title}
        </strong>
        <span className="maint-banner-meta">
          {showMonitors ? (
            <Chips window={active} monitors={monitors} heartbeats={heartbeats} />
          ) : null}
          <span>
            {clock(active.startsAt)} to{" "}
            {active.openEnded ? "when it’s ended" : clock(active.endsAt)} · no incidents or alerts
            until it ends
          </span>
        </span>
        {active.note === null ? null : <span className="maint-note">{active.note}</span>}
        {problem === null ? null : (
          <span className="maint-problem" role="alert">
            {problem}
          </span>
        )}
      </span>
      <span className="maint-timer">
        <span className="maint-clock">{stopwatch(left)}</span>
        <span className="maint-timer-label">{active.openEnded ? "Limit in" : "Left"}</span>
      </span>
      <span className="maint-actions">
        <ExtendMenu
          onExtend={(minutes) => {
            void act("extend", { minutes });
          }}
        />
        <ConfirmButton
          label="End now"
          confirm="End it?"
          onConfirm={() => {
            void act("end");
          }}
        />
      </span>
    </section>
  );
}

/**
 * Upcoming windows, with edit and cancel, then the ones completed in the range and how each went.
 */
export function MaintenanceList({
  upcoming,
  completed,
  monitors,
  heartbeats = NO_HEARTBEATS,
  rangeLabel,
  onEdit,
  onChanged,
}: {
  upcoming: readonly MaintenanceWindowView[];
  completed: readonly MaintenanceWindowView[];
  monitors: ReadonlyMap<string, MonitorSummary>;
  heartbeats?: ReadonlyMap<string, HeartbeatSummary>;
  rangeLabel: string;
  onEdit: (window: MaintenanceWindowView) => void;
  onChanged: () => void;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const { reload: reloadSummary } = useSummary();

  async function cancel(id: string) {
    setProblem(null);
    const result = await sendJson("DELETE", `/api/maintenance/${id}`);
    if (!result.ok) setProblem("That window couldn’t be cancelled. It may have already started.");
    reloadSummary();
    onChanged();
  }

  return (
    <section className="card maint-card" aria-labelledby="maint-heading">
      <div className="card-head">
        <h2 id="maint-heading">Maintenance</h2>
        <span className="card-note">
          Checks keep running. Nothing opens an incident or alerts, and the time doesn’t count
          against availability.
        </span>
      </div>
      {problem === null ? null : (
        <p className="maint-problem maint-card-problem" role="alert">
          {problem}
        </p>
      )}
      <h3 className="maint-sub">Upcoming</h3>
      {upcoming.length === 0 ? (
        <p className="maint-empty">Nothing scheduled.</p>
      ) : (
        <ul className="maint-rows">
          {upcoming.map((window) => (
            <li key={window.id} className="maint-row-item">
              <span className="maint-when">
                <span className="maint-day upcoming">{windowDay(window)}</span>
                <span className="maint-times mono">{windowTimes(window)}</span>
              </span>
              <span className="maint-what">
                <span className="maint-title">{window.title}</span>
                <Chips window={window} monitors={monitors} heartbeats={heartbeats} />
              </span>
              <span className="maint-length mono">
                {window.openEnded ? "Until ended" : windowLength(window)}
              </span>
              <span className="maint-row-actions">
                <button
                  type="button"
                  className="maint-button small quiet"
                  onClick={() => {
                    onEdit(window);
                  }}
                >
                  Edit
                </button>
                <ConfirmButton
                  label="Cancel"
                  confirm="Cancel it?"
                  className="maint-button small quiet"
                  onConfirm={() => {
                    void cancel(window.id);
                  }}
                />
              </span>
            </li>
          ))}
        </ul>
      )}
      <h3 className="maint-sub">Completed in the last {rangeLabel}</h3>
      {completed.length === 0 ? (
        <p className="maint-empty">None.</p>
      ) : (
        <ul className="maint-rows">
          {completed.map((window) => (
            <li key={window.id} className="maint-row-item">
              <span className="maint-when">
                <span className="maint-day">{windowDay(window)}</span>
                <span className="maint-times mono">{windowTimes(window)}</span>
              </span>
              <span className="maint-what">
                <span className="maint-title done">{window.title}</span>
                <Chips window={window} monitors={monitors} heartbeats={heartbeats} />
              </span>
              <span className="maint-length mono">{windowLength(window)}</span>
              <span className="maint-outcome">{windowOutcome(window)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
