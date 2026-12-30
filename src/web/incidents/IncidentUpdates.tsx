import {
  type ReactNode,
  type Ref,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import {
  INCIDENT_UPDATE_LIMITS,
  type IncidentUpdateKind,
  type IncidentUpdateRequest,
  type IncidentUpdateView,
  type UpdateStatus,
} from "../../shared/api";
import { type SendResult, sendJson } from "../api";
import { STATUS_WORDS, UPDATE_STATUSES, defaultStatus, linkify } from "./updates";
import { OffsiteLink } from "../components/OffsiteLink";

const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

/** An icon for each status, a note's lock, and the globe for public: shape, not only colour. */
export function UpdateIcon({
  of,
  className = "ico",
}: {
  of: UpdateStatus | "note" | "public";
  className?: string;
}) {
  return (
    <svg
      className={className}
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {of === "investigating" ? (
        <>
          <circle cx="7" cy="7" r="4.75" />
          <path d="M10.5 10.5l3.25 3.25" />
        </>
      ) : of === "identified" ? (
        <>
          <circle cx="8" cy="8" r="5.5" />
          <path d="M8 1v3.2M8 11.8V15M1 8h3.2M11.8 8H15M8 7.95v.1" />
        </>
      ) : of === "monitoring" ? (
        <path d="M1.5 8.5h2.8l1.6-4.2 3.2 8 1.7-3.8h3.7" />
      ) : of === "resolved" ? (
        <>
          <circle cx="8" cy="8" r="6.25" />
          <path d="M5.3 8.2l1.8 1.8 3.6-3.9" />
        </>
      ) : of === "note" ? (
        <>
          <rect x="3.5" y="7" width="9" height="6.5" rx="1.5" />
          <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
        </>
      ) : (
        <>
          <circle cx="8" cy="8" r="6.25" />
          <path d="M1.75 8h12.5M8 1.75c-2.2 2.4-2.2 10.1 0 12.5M8 1.75c2.2 2.4 2.2 10.1 0 12.5" />
        </>
      )}
    </svg>
  );
}

/** A message as written, with web and email addresses as links. */
export function UpdateText({ message }: { message: string }) {
  return (
    <>
      {linkify(message).map((part, index) =>
        part.kind === "text" ? (
          <span key={index}>{part.text}</span>
        ) : (
          <OffsiteLink key={index} href={part.href} rel="noopener noreferrer nofollow">
            {part.text}
          </OffsiteLink>
        ),
      )}
    </>
  );
}

function StatusPicker({
  value,
  onChange,
  hint,
}: {
  value: UpdateStatus;
  onChange: (status: UpdateStatus) => void;
  hint?: boolean;
}) {
  const name = useId();
  return (
    <fieldset className="update-choice">
      <legend>Status</legend>
      <div className="update-statuses">
        {UPDATE_STATUSES.map((status) => (
          <label key={status} className="update-status" data-tone={status}>
            <input
              type="radio"
              name={name}
              className="visually-hidden"
              checked={value === status}
              onChange={() => {
                onChange(status);
              }}
            />
            <UpdateIcon of={status} />
            {STATUS_WORDS[status].label}
          </label>
        ))}
      </div>
      {hint === true ? <p className="update-hint">{STATUS_WORDS[value].hint}</p> : null}
    </fieldset>
  );
}

function MessageField({
  id,
  label,
  value,
  onChange,
  placeholder,
  inputRef,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  inputRef?: Ref<HTMLTextAreaElement>;
}) {
  return (
    <div className="update-field">
      <label htmlFor={id}>{label}</label>
      <textarea
        id={id}
        ref={inputRef}
        value={value}
        maxLength={INCIDENT_UPDATE_LIMITS.messageLength}
        placeholder={placeholder}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      <span className="update-field-foot">
        <span>Plain text. Web and email addresses become links.</span>
        <span className="mono">
          {value.length.toLocaleString()} / {INCIDENT_UPDATE_LIMITS.messageLength.toLocaleString()}
        </span>
      </span>
    </div>
  );
}

/** Why a change didn't go through, in words, keeping what was typed. */
function problem(result: SendResult<unknown>, what: string): string | null {
  if (result.ok) return null;
  if (result.error === "invalid")
    return `Couldn’t save the ${what}: write between 1 and 1,000 characters.`;
  if (result.error === "not_found")
    return `Couldn’t save the ${what}: it no longer exists. Reload the page.`;
  if (result.error === "conflict")
    return `Couldn’t save the ${what}: this incident can’t take any more.`;
  return `Couldn’t save the ${what}: infrared didn’t answer. Your text is still here, so you can try again.`;
}

/** One update or note in the incident's timeline, with Edit and Delete. */
export function UpdateMoment({
  incidentId,
  update,
  onStatusPage,
  fresh,
  onChanged,
}: {
  incidentId: string;
  update: IncidentUpdateView;
  onStatusPage: boolean;
  fresh: boolean;
  onChanged: () => void;
}) {
  const [mode, setMode] = useState<"view" | "edit" | "delete">("view");
  const [status, setStatus] = useState<UpdateStatus>(update.status ?? "investigating");
  const [message, setMessage] = useState(update.message);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fieldId = useId();
  const note = update.kind === "note";
  const what = note ? "note" : "update";
  const label = note ? "Internal note" : STATUS_WORDS[update.status ?? "investigating"].label;
  const path = `/api/incidents/${encodeURIComponent(incidentId)}/updates/${encodeURIComponent(update.id)}`;

  async function save() {
    setBusy(true);
    const result = await sendJson<IncidentUpdateView>("PUT", path, {
      status: note ? null : status,
      message,
    });
    setBusy(false);
    setError(problem(result, what));
    if (result.ok) {
      setMode("view");
      onChanged();
    }
  }

  async function remove() {
    setBusy(true);
    const result = await sendJson("DELETE", path);
    setBusy(false);
    setError(problem(result, what));
    if (result.ok) onChanged();
  }

  const body: ReactNode =
    mode === "edit" ? (
      <div className="update-edit">
        {note ? null : <StatusPicker value={status} onChange={setStatus} />}
        <MessageField
          id={fieldId}
          label={note ? "Note" : "Message"}
          value={message}
          onChange={setMessage}
        />
        <div className="update-actions">
          <button
            type="button"
            className="button button-small"
            onClick={() => {
              setMode("view");
              setStatus(update.status ?? "investigating");
              setMessage(update.message);
              setError(null);
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            className="button button-small update-submit"
            data-tone={note ? "note" : status}
            disabled={busy || message.trim() === ""}
            onClick={() => void save()}
          >
            {busy ? "Saving…" : "Save changes"}
          </button>
        </div>
      </div>
    ) : (
      <>
        <p className={mode === "delete" ? "update-bubble fading" : "update-bubble"}>
          <UpdateText message={update.message} />
        </p>
        {mode === "delete" ? (
          <div className="update-confirm" role="group" aria-label={`Delete this ${what}?`}>
            <span>
              {note
                ? "Delete this note?"
                : onStatusPage
                  ? "Delete this update? It goes from the timeline and the status page."
                  : "Delete this update?"}
            </span>
            <button
              type="button"
              className="button button-small update-delete"
              disabled={busy}
              onClick={() => void remove()}
            >
              {busy ? "Deleting…" : "Delete"}
            </button>
            <button
              type="button"
              className="button button-small"
              onClick={() => {
                setMode("view");
                setError(null);
              }}
            >
              Keep
            </button>
          </div>
        ) : (
          <span className="update-meta">
            {update.editedAt === null ? null : (
              <span className="update-edited">
                Edited {CLOCK.format(Date.parse(update.editedAt))}
              </span>
            )}
            <button
              type="button"
              className="update-link"
              aria-label={`Edit the ${label.toLowerCase()} ${note ? "" : "update "}from ${CLOCK.format(Date.parse(update.createdAt))}`}
              onClick={() => {
                setMode("edit");
              }}
            >
              Edit
            </button>
            <button
              type="button"
              className="update-link"
              aria-label={`Delete the ${label.toLowerCase()} ${note ? "" : "update "}from ${CLOCK.format(Date.parse(update.createdAt))}`}
              onClick={() => {
                setMode("delete");
              }}
            >
              Delete
            </button>
          </span>
        )}
      </>
    );

  return (
    <li
      className={fresh ? "moment update-moment fresh" : "moment update-moment"}
      data-tone={note ? "note" : (update.status ?? undefined)}
    >
      <span className="moment-dot">
        <UpdateIcon
          of={note ? "note" : (update.status ?? "investigating")}
          className="state-icon"
        />
      </span>
      <span className="moment-text">
        <span className="update-head">
          <span className="update-label">{label}</span>
          <span className="update-tag">{note ? "Private" : "Update"}</span>
        </span>
        {body}
        {error === null ? null : (
          <span className="update-problem" role="alert">
            {error}
          </span>
        )}
      </span>
      <span className="moment-time mono">{CLOCK.format(Date.parse(update.createdAt))}</span>
    </li>
  );
}

/**
 * Writing an update or a note, under the timeline. Once an incident has recovered and has updates,
 * it folds away behind a button; a recovered incident with none gets a nudge instead.
 */
export function UpdateComposer({
  incidentId,
  open,
  updates,
  onStatusPage,
  monitorName,
  recoversWhen,
  expanded,
  onExpand,
  onPosted,
  messageRef,
}: {
  incidentId: string;
  open: boolean;
  updates: readonly IncidentUpdateView[];
  onStatusPage: boolean;
  monitorName: string;
  /** When infrared recovers it on its own: "after 2 passing checks in a row". */
  recoversWhen: string;
  expanded: boolean;
  onExpand: () => void;
  onPosted: (id: string) => void;
  messageRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const [kind, setKind] = useState<IncidentUpdateKind>("update");
  const [status, setStatus] = useState<UpdateStatus>(() => defaultStatus(updates, !open));
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const kindName = useId();
  const written = updates.filter((update) => update.kind === "update").length;
  const recovered = !open;

  // When the incident recovers while the page is open, start the next update on Resolved.
  const wasOpen = useRef(open);
  useEffect(() => {
    if (wasOpen.current && !open) setStatus("resolved");
    wasOpen.current = open;
  }, [open]);

  if (recovered && written > 0 && !expanded) {
    return (
      <div className="update-fold">
        <span>Add a follow-up, such as what will change.</span>
        <button type="button" className="button button-small" onClick={onExpand}>
          <UpdateIcon of="resolved" className="ico" />
          Write an update
        </button>
      </div>
    );
  }

  const note = kind === "note";
  const what = note ? "note" : "update";

  async function post() {
    setBusy(true);
    const body: IncidentUpdateRequest = { kind, status: note ? null : status, message };
    const result = await sendJson<IncidentUpdateView>(
      "POST",
      `/api/incidents/${encodeURIComponent(incidentId)}/updates`,
      body,
    );
    setBusy(false);
    setError(problem(result, what));
    if (result.ok && result.data !== null) {
      setMessage("");
      onPosted(result.data.id);
    }
  }

  return (
    <div className="update-composer" id="write-update" role="group" aria-labelledby="write-heading">
      <h3 id="write-heading">Add to the timeline</h3>
      {recovered && written === 0 ? (
        <p className="update-nudge" role="note">
          <svg className="ico" viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="8" cy="8" r="6.25" />
            <path d="M8 7.2v4M8 4.9v.05" />
          </svg>
          <span>
            {onStatusPage
              ? "No updates were written for this incident. The status page shows it resolved, with no explanation."
              : "No updates were written for this incident."}
          </span>
        </p>
      ) : null}
      <fieldset className="update-choice">
        <legend>Kind</legend>
        <div className="update-kinds">
          <label className="update-kind" data-tone="public">
            <input
              type="radio"
              name={kindName}
              className="visually-hidden"
              checked={!note}
              onChange={() => {
                setKind("update");
              }}
            />
            <UpdateIcon of="public" />
            <span>
              <strong>Update</strong>
              <span>For the status page</span>
            </span>
          </label>
          <label className="update-kind" data-tone="note">
            <input
              type="radio"
              name={kindName}
              className="visually-hidden"
              checked={note}
              onChange={() => {
                setKind("note");
              }}
            />
            <UpdateIcon of="note" />
            <span>
              <strong>Internal note</strong>
              <span>Only in infrared</span>
            </span>
          </label>
        </div>
      </fieldset>
      {note ? null : <StatusPicker value={status} onChange={setStatus} hint />}
      {!note && open && status === "resolved" ? (
        <p className="update-warn" role="note">
          <svg className="ico" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M8 2.1l6.3 11.2H1.7zM8 6.6v3.1M8 11.5v.05" />
          </svg>
          <span>
            infrared still sees failures. Resolved doesn’t close the incident: it recovers on its
            own {recoversWhen}
            {onStatusPage ? ", and until then it stays open here and on the status page." : "."}
          </span>
        </p>
      ) : null}
      <MessageField
        id="update-message"
        label={note ? "Note" : "Message"}
        value={message}
        onChange={setMessage}
        inputRef={messageRef}
        placeholder={
          note
            ? "What you found, tried or linked. Only you see this."
            : "What’s happening and what you’re doing about it. Write it for the people who use the site."
        }
      />
      {error === null ? null : (
        <p className="update-problem" role="alert">
          {error}
        </p>
      )}
      <div className="update-foot">
        <span className="update-audience">
          <UpdateIcon of={note || !onStatusPage ? "note" : "public"} className="ico" />
          <span>
            {note ? (
              <>
                <strong>Private.</strong> Notes stay in infrared. They never reach the status page,
                even for public monitors.
              </>
            ) : onStatusPage ? (
              <>
                <strong>Public.</strong> {monitorName} is on the status page, so this update shows
                there with the incident.
              </>
            ) : (
              <>
                <strong>Private.</strong> {monitorName} isn’t on the status page, so only you see
                this.
              </>
            )}
          </span>
        </span>
        <button
          type="button"
          className="button update-submit"
          data-tone={note ? "note" : status}
          disabled={busy || message.trim() === ""}
          onClick={() => void post()}
        >
          <UpdateIcon of={note ? "note" : status} />
          {busy ? "Saving…" : note ? "Add note" : "Post update"}
        </button>
      </div>
    </div>
  );
}
