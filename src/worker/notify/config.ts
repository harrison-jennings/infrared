/** Alert email configuration, read from Worker secrets and variables. */

export const MAX_RECIPIENTS = 5;

export interface AlertConfig {
  apiKey: string;
  from: string;
  dashboardOrigin: string;
  recipients: readonly Recipient[];
}

export type AlertConfigProblem =
  "missing_api_key" | "invalid_recipients" | "invalid_sender" | "invalid_dashboard_origin";

export type AlertConfigResult =
  { ok: true; config: AlertConfig } | { ok: false; problem: AlertConfigProblem };

export interface AlertEnv {
  RESEND_API_KEY: string;
  ALERT_RECIPIENTS_JSON: string;
  ALERT_FROM: string;
  DASHBOARD_ORIGIN: string;
}

const ADDRESS = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;
const SENDER =
  /^[^<>]*<[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+>$|^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;

/** One alert recipient. The label is a name for the inbox, shown in the dashboard; never an address. */
export interface Recipient {
  address: string;
  label: string | null;
}

const LABEL_MAX_LENGTH = 60;

function parseLabel(value: unknown): string | null | undefined {
  if (value === undefined) return null;
  if (typeof value !== "string") return undefined;
  const label = value.trim();
  // Labels are shown and stored, so they must never carry an address or control characters.
  if (label === "" || label.length > LABEL_MAX_LENGTH || label.includes("@")) return undefined;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(label)) return undefined;
  return label;
}

function parseRecipient(item: unknown): Recipient | null {
  if (typeof item === "string") return ADDRESS.test(item) ? { address: item, label: null } : null;
  if (typeof item !== "object" || item === null || Array.isArray(item)) return null;
  const entry = item as Record<string, unknown>;
  if (Object.keys(entry).some((key) => key !== "email" && key !== "label")) return null;
  const address = entry.email;
  const label = parseLabel(entry.label);
  if (typeof address !== "string" || !ADDRESS.test(address) || label === undefined) return null;
  return { address, label };
}

/**
 * Parses ALERT_RECIPIENTS_JSON: a JSON array of up to five distinct recipients, each an email
 * address or `{ "email": "...", "label": "Personal inbox" }`. An empty array is valid and turns
 * alert email off. Returns null when the value is malformed.
 */
export function parseRecipients(value: string): Recipient[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length > MAX_RECIPIENTS) return null;
  const recipients = parsed.map(parseRecipient);
  if (recipients.some((recipient) => recipient === null)) return null;
  const valid = recipients as Recipient[];
  const normalised = valid.map((recipient) => recipient.address.toLowerCase());
  return new Set(normalised).size === normalised.length ? valid : null;
}

export function readAlertConfig(env: AlertEnv): AlertConfigResult {
  if (env.RESEND_API_KEY.trim() === "") return { ok: false, problem: "missing_api_key" };
  const recipients = parseRecipients(env.ALERT_RECIPIENTS_JSON);
  if (recipients === null) return { ok: false, problem: "invalid_recipients" };
  if (!SENDER.test(env.ALERT_FROM)) return { ok: false, problem: "invalid_sender" };

  let origin: URL;
  try {
    origin = new URL(env.DASHBOARD_ORIGIN);
  } catch {
    return { ok: false, problem: "invalid_dashboard_origin" };
  }
  if (origin.protocol !== "https:" || origin.origin !== env.DASHBOARD_ORIGIN) {
    return { ok: false, problem: "invalid_dashboard_origin" };
  }

  return {
    ok: true,
    config: {
      apiKey: env.RESEND_API_KEY,
      from: env.ALERT_FROM,
      dashboardOrigin: env.DASHBOARD_ORIGIN,
      recipients,
    },
  };
}
