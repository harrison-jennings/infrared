import type { AlertDelivery } from "../../shared/api";

export const MAIL_WORDS: Record<AlertDelivery, string> = {
  opened: "Opened",
  delivered: "Delivered",
  sent: "Sent",
  bounced: "Bounced",
  pending: "Sending",
  failed: "Failed",
  suppressed: "Held back",
  none: "Not sent",
};

/**
 * An envelope showing how an email went, as in the prototype: sent and delivered share the closed
 * envelope (delivered in the operational colour), opened is an open envelope, and bounced or
 * failed carries a red dot. The word goes alongside or in the label.
 */
export function MailIcon({ state }: { state: AlertDelivery }) {
  return (
    <svg
      className="mail-icon"
      data-state={state}
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {state === "opened" ? (
        <>
          <path d="M2 7v5.5A1.5 1.5 0 0 0 3.5 14h9a1.5 1.5 0 0 0 1.5-1.5V7" />
          <path d="M2 7l6-4.5L14 7" />
          <path d="M2.5 7.5L8 11l5.5-3.5" />
        </>
      ) : (
        <>
          <rect
            x="2"
            y="3.5"
            width="12"
            height="9"
            rx="1.5"
            strokeDasharray={state === "pending" || state === "none" ? "2 2" : undefined}
          />
          <path d="M2.5 4.5L8 9l5.5-4.5" />
        </>
      )}
      {state === "failed" || state === "bounced" ? (
        <circle
          cx="13"
          cy="12"
          r="3"
          fill="var(--state-outage)"
          stroke="var(--surface-1)"
          strokeWidth="1.2"
        />
      ) : null}
      {state === "suppressed" ? <path d="M3 14L13 2" /> : null}
    </svg>
  );
}

/** One email's state as an icon and a short name, such as "Alert" or "Recovery". */
export function MailState({ state, name }: { state: AlertDelivery; name: string }) {
  return (
    <span
      className="mail-state"
      data-state={state}
      title={`${name} email: ${MAIL_WORDS[state].toLowerCase()}`}
    >
      <MailIcon state={state} />
      {name}
      <span className="visually-hidden"> email {MAIL_WORDS[state].toLowerCase()}</span>
    </span>
  );
}
