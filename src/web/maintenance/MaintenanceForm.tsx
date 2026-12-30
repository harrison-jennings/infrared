import { type SyntheticEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  type HeartbeatSummary,
  MAINTENANCE_LIMITS,
  type MaintenanceRequest,
  type MaintenanceWindowView,
  type MonitorSummary,
} from "../../shared/api";
import { sendJson, useNow } from "../api";
import { HeartIcon } from "../components/HeartIcon";
import { SiteIcon } from "../components/SiteIcon";
import { useSummary } from "../summary";
import { durationText } from "../incidents/format";
import { chosenWords, clock, fromLocalInputs, localInputs, timeZoneLabel } from "./format";

const PRESETS: readonly { label: string; minutes: number | null }[] = [
  { label: "15 min", minutes: 15 },
  { label: "30 min", minutes: 30 },
  { label: "1 h", minutes: 60 },
  { label: "2 h", minutes: 120 },
  { label: "4 h", minutes: 240 },
  { label: "Until I end it", minutes: null },
];

const MINUTE_MS = 60_000;
const DAY = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
});

function MaintenanceIcon({ className = "ico" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="6.25" />
      <path d="M6.4 5.6v4.8M9.6 5.6v4.8" />
    </svg>
  );
}

export function CalendarIcon() {
  return (
    <svg className="ico" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="2.5" y="3.5" width="11" height="10" rx="2" />
      <path d="M2.5 6.5h11M5.5 2v3M10.5 2v3M8 8.5v3M6.5 10h3" />
    </svg>
  );
}

/**
 * Schedules a maintenance window, or edits an upcoming one: what's happening, when it starts, how
 * long it runs and which monitors it covers, with a sentence saying what that will mean. Opens as a
 * dialog, full screen on phones.
 */
const NO_HEARTBEATS: readonly HeartbeatSummary[] = [];

export function MaintenanceForm({
  monitors,
  heartbeats = NO_HEARTBEATS,
  editing,
  monitorId,
  onClose,
  onSaved,
}: {
  /** Every monitor; only enabled ones can be chosen. */
  monitors: readonly MonitorSummary[];
  /** Every heartbeat, listed under its project after the monitors. */
  heartbeats?: readonly HeartbeatSummary[];
  /** The upcoming window being edited, if any. */
  editing?: MaintenanceWindowView;
  /** A monitor to choose to begin with, when scheduling from its page. */
  monitorId?: string;
  onClose: () => void;
  onSaved: (window: MaintenanceWindowView) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const now = useNow(10_000);
  // The Control Room's counts and verdict come from the shared summary, so refresh it after a change.
  const { reload: reloadSummary } = useSummary();
  // The time the form opened, for a new window's suggested start an hour later.
  const [openedAt] = useState(now);
  const initial = useMemo(() => {
    if (editing === undefined) {
      const soon = localInputs(new Date(openedAt + 60 * MINUTE_MS).toISOString());
      return {
        title: "",
        note: "",
        later: false,
        date: soon.date,
        time: soon.time,
        minutes: 60,
        chosen: new Set(monitorId === undefined ? [] : [monitorId]),
      };
    }
    const start = localInputs(editing.startsAt);
    return {
      title: editing.title,
      note: editing.note ?? "",
      later: true,
      date: start.date,
      time: start.time,
      minutes: editing.openEnded
        ? null
        : Math.round((Date.parse(editing.endsAt) - Date.parse(editing.startsAt)) / MINUTE_MS),
      chosen: new Set(editing.monitorIds),
    };
  }, [editing, monitorId, openedAt]);

  const [title, setTitle] = useState(initial.title);
  const [note, setNote] = useState(initial.note);
  const [later, setLater] = useState(initial.later);
  const [date, setDate] = useState(initial.date);
  const [time, setTime] = useState(initial.time);
  const [minutes, setMinutes] = useState<number | null>(initial.minutes);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(initial.chosen);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    const element = dialog.current;
    if (element === null) return;
    if (!element.open) element.showModal();
    return () => {
      element.close();
    };
  }, []);

  // A length that isn't one of the presets, such as an edited 45-minute window, gets its own chip.
  const presets =
    minutes === null || PRESETS.some((preset) => preset.minutes === minutes)
      ? PRESETS
      : [...PRESETS.slice(0, -1), { label: durationText(minutes), minutes }, ...PRESETS.slice(-1)];

  // Each project's enabled monitors, then its heartbeats, under the project's name.
  const groups = useMemo(() => {
    const byProject = new Map<
      string,
      { label: string; monitors: MonitorSummary[]; heartbeats: HeartbeatSummary[] }
    >();
    const group = (id: string, label: string) => {
      const found = byProject.get(id) ?? { label, monitors: [], heartbeats: [] };
      byProject.set(id, found);
      return found;
    };
    for (const monitor of monitors.filter((candidate) => candidate.enabled)) {
      group(monitor.project, monitor.projectLabel).monitors.push(monitor);
    }
    for (const heartbeat of heartbeats) {
      group(heartbeat.project, heartbeat.projectLabel).heartbeats.push(heartbeat);
    }
    return [...byProject];
  }, [monitors, heartbeats]);
  const choosable = monitors.filter((monitor) => monitor.enabled).length + heartbeats.length;
  const anyHeartbeats = heartbeats.length > 0;
  const chooseOne = anyHeartbeats
    ? "Choose at least one monitor or heartbeat."
    : "Choose at least one monitor.";

  const startsAt = later ? fromLocalInputs(date, time) : null;
  const startMs = startsAt === null ? now : Date.parse(startsAt);
  const length = minutes ?? MAINTENANCE_LIMITS.maxMinutes;
  const endIso = new Date(startMs + length * MINUTE_MS).toISOString();
  const sameDay = DAY.format(new Date(startMs)) === DAY.format(new Date(endIso));
  const endsText =
    minutes === null
      ? "when you end it, at the latest after 24 h"
      : `${sameDay && !later ? "today, " : `${DAY.format(new Date(endIso))}, `}${clock(endIso)}`;
  const from = later
    ? `From ${DAY.format(new Date(startMs))}, ${clock(new Date(startMs).toISOString())}`
    : "From now";
  const until = minutes === null ? " until you end it" : ` until ${endsText}`;
  const count = chosen.size;
  const beats = heartbeats.filter((heartbeat) => chosen.has(heartbeat.id)).length;
  const summary =
    count === 0
      ? chooseOne
      : `${from}${until}, ${chosenWords(count - beats, beats)} in maintenance. ${
          beats === 0
            ? "Their checks still run and are recorded"
            : count === beats
              ? "What they report is still recorded"
              : "Checks still run, and checks and reports are still recorded"
        }, but no incident opens and no alert goes out. If one is already in an incident, that incident stays open and its recovery email still goes out.`;

  function toggle(id: string) {
    const next = new Set(chosen);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setChosen(next);
  }

  async function submit(event: SyntheticEvent) {
    event.preventDefault();
    const invalid =
      title.trim() === ""
        ? "Say what’s happening."
        : count === 0
          ? chooseOne
          : later && (startsAt === null || Date.parse(startsAt) < Date.now() - 5 * MINUTE_MS)
            ? "Choose a start in the future, or start it now."
            : null;
    if (invalid !== null) {
      setProblem(invalid);
      return;
    }
    setSaving(true);
    setProblem(null);
    const body: MaintenanceRequest = {
      title: title.trim(),
      note: note.trim() === "" ? null : note.trim(),
      startsAt,
      minutes,
      monitorIds: [...chosen],
    };
    const result = await sendJson<MaintenanceWindowView>(
      editing === undefined ? "POST" : "PUT",
      editing === undefined ? "/api/maintenance" : `/api/maintenance/${editing.id}`,
      body,
    );
    setSaving(false);
    if (result.ok && result.data !== null) {
      reloadSummary();
      onSaved(result.data);
      return;
    }
    setProblem(
      !result.ok && result.error === "conflict"
        ? editing === undefined
          ? `There are already ${String(MAINTENANCE_LIMITS.maxOpenWindows)} windows in progress or upcoming.`
          : "This window has already started, so it can only be extended or ended now."
        : !result.ok && result.error === "invalid"
          ? "Something in the form isn’t valid. Check the start, the length and the monitors."
          : "The window couldn’t be saved. Try again.",
    );
  }

  return (
    <dialog
      ref={dialog}
      className="maint-dialog"
      aria-labelledby="maint-form-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <form className="maint-form" onSubmit={(event) => void submit(event)}>
        <div className="maint-form-head">
          <span className="maint-form-icon" aria-hidden="true">
            <CalendarIcon />
          </span>
          <div className="maint-form-heading">
            <h2 id="maint-form-title">
              {editing === undefined ? "Schedule maintenance" : "Edit maintenance"}
            </h2>
            <p>
              For planned work. Checks keep running, but nothing opens an incident or sends an
              alert, and the time doesn’t count against availability.
            </p>
          </div>
          <button type="button" className="maint-close" aria-label="Close" onClick={onClose}>
            <svg className="ico" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </button>
        </div>

        <div className="maint-form-body">
          <label className="maint-field">
            <span className="maint-label">What’s happening</span>
            <input
              type="text"
              value={title}
              maxLength={MAINTENANCE_LIMITS.titleLength}
              placeholder="For example, DNS provider change"
              required
              autoFocus
              onChange={(event) => {
                setTitle(event.target.value);
              }}
            />
          </label>
          <label className="maint-field">
            <span className="maint-label">
              Note <span className="maint-optional">· optional</span>
            </span>
            <textarea
              value={note}
              maxLength={MAINTENANCE_LIMITS.noteLength}
              rows={3}
              onChange={(event) => {
                setNote(event.target.value);
              }}
            />
          </label>

          <div className="maint-field">
            <span className="maint-label" id="maint-starts">
              Starts
            </span>
            <div className="maint-row">
              <div className="segmented" role="group" aria-labelledby="maint-starts">
                {editing === undefined ? (
                  <button
                    type="button"
                    aria-pressed={!later}
                    onClick={() => {
                      setLater(false);
                    }}
                  >
                    Now
                  </button>
                ) : null}
                <button
                  type="button"
                  aria-pressed={later}
                  onClick={() => {
                    setLater(true);
                  }}
                >
                  Later
                </button>
              </div>
              {later ? (
                <>
                  <input
                    type="date"
                    aria-label="Start date"
                    value={date}
                    onChange={(event) => {
                      setDate(event.target.value);
                    }}
                  />
                  <input
                    type="time"
                    aria-label="Start time"
                    value={time}
                    onChange={(event) => {
                      setTime(event.target.value);
                    }}
                  />
                </>
              ) : (
                <span className="maint-hint">
                  As soon as you save, at about{" "}
                  <span className="mono">{clock(new Date(now).toISOString())}</span>
                </span>
              )}
            </div>
          </div>

          <div className="maint-field">
            <span className="maint-label" id="maint-length">
              How long
            </span>
            <div className="maint-pills" role="group" aria-labelledby="maint-length">
              {presets.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  className="maint-pill"
                  aria-pressed={minutes === preset.minutes}
                  onClick={() => {
                    setMinutes(preset.minutes);
                  }}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <span className="maint-hint">
              Ends <span className="mono">{endsText}</span> · times in your time zone,{" "}
              {timeZoneLabel()}
            </span>
          </div>

          <fieldset className="maint-field maint-monitors">
            <legend className="maint-label">
              <span>{anyHeartbeats ? "Monitors and heartbeats" : "Monitors"}</span>
              <span className="maint-hint">
                {count} of {choosable} selected
              </span>
            </legend>
            <div className="maint-groups">
              {groups.map(([project, items]) => (
                <div key={project} className="maint-group">
                  <span className="maint-group-name">{items.label}</span>
                  {items.monitors.map((monitor) => (
                    <label key={monitor.id} className="maint-monitor">
                      <input
                        type="checkbox"
                        checked={chosen.has(monitor.id)}
                        onChange={() => {
                          toggle(monitor.id);
                        }}
                      />
                      <SiteIcon icon={monitor.icon} />
                      <span className="maint-host">{new URL(monitor.url).host}</span>
                    </label>
                  ))}
                  {items.heartbeats.map((heartbeat) => (
                    <label key={heartbeat.id} className="maint-monitor">
                      <input
                        type="checkbox"
                        checked={chosen.has(heartbeat.id)}
                        onChange={() => {
                          toggle(heartbeat.id);
                        }}
                      />
                      <span className="site-icon hb-tile maint-heart" data-heart="waiting">
                        <HeartIcon state="ran" />
                      </span>
                      <span className="maint-host maint-heartbeat">
                        {heartbeat.label}
                        <span className="visually-hidden"> (heartbeat)</span>
                      </span>
                    </label>
                  ))}
                </div>
              ))}
            </div>
          </fieldset>

          <p className="maint-summary">
            <MaintenanceIcon />
            <span>{summary}</span>
          </p>
          {problem === null ? null : (
            <p className="maint-problem" role="alert">
              {problem}
            </p>
          )}
        </div>

        <div className="maint-form-foot">
          <button type="button" className="maint-button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="maint-button primary" disabled={saving || count === 0}>
            {saving ? "Saving…" : editing === undefined ? "Schedule maintenance" : "Save changes"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

export { MaintenanceIcon };
