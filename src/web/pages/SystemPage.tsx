import { type ReactNode, useState } from "react";
import { Link, useParams } from "react-router";
import type {
  AlertChannelView,
  DrillRequest,
  DrillView,
  SystemResponse,
  SystemUsage,
  UsageMeasure,
} from "../../shared/api";
import { postJson, useApi, useNow } from "../api";
import { BrandMark } from "../components/BrandMark";
import { Loadable } from "../components/Loadable";
import { type IconTone, StateIcon } from "../components/StateIcon";
import { RelativeTime } from "../components/Time";
import { durationText } from "../incidents/format";
import { MAIL_WORDS, MailIcon } from "../incidents/MailState";
import { dayLabel } from "../monitors/format";
import { SUMMARY_POLL_MS, useSummary } from "../summary";
import { CycleChart, cycleSlots, durationLabel, SLOW_CYCLE_MS } from "../system/CycleChart";
import { Providers } from "../system/Providers";
import { Reporters } from "../system/Reporters";
import { SectionTabs, SectionTiles, SourceGrid } from "../system/SystemSections";
import { type SectionId, sectionOf, sectionTones, USAGE_STATUS } from "../system/sections";
import type { LogoKey } from "../topology/logos";
import { workflowNames } from "../../shared/names";
import { PACKAGE_NAME } from "../../shared/version";
import { watchdogAnswered } from "../../shared/watchdog";
import { NotFound } from "./NotFound";
import { appConfig } from "../app-config";
import { OffsiteLink } from "../components/OffsiteLink";

const ENVIRONMENT_LABELS = {
  production: "Production",
  preview: "Preview",
  development: "Development",
} as const;

const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const UTC_CLOCK = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
});

const n = (value: number) => value.toLocaleString();

function KeyValue({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="kv-row">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function StateWord({ tone, children }: { tone: IconTone; children: ReactNode }) {
  return (
    <span className="state-word" data-tone={tone}>
      <StateIcon tone={tone} />
      {children}
    </span>
  );
}

/** Whether cycles are running on schedule, as a tone, a title and a sentence or two. */
function healthState(data: SystemResponse): { tone: IconTone; title: string; detail: ReactNode } {
  const last = data.scheduler.lastCycle;
  const ago = last === null ? null : <RelativeTime iso={last.completedAt} />;
  let tone: IconTone = "operational";
  let title = "Monitoring is healthy.";
  let detail: ReactNode = <>Cycles are completing on schedule. Last cycle {ago}.</>;
  if (data.environment === "preview") {
    tone = "paused";
    title = "This Preview never runs checks.";
    detail = "Its figures are sample data. Production runs a cycle every minute.";
  } else if (data.scheduler.status === "disabled") {
    tone = "paused";
    title = "Monitoring is paused.";
    detail = (
      <>
        No cycles run until <code>MONITORING_ENABLED</code> is set to <code>true</code>.
        {last === null ? null : <> Last cycle {ago}.</>}
      </>
    );
  } else if (data.scheduler.status === "never_run") {
    tone = "none";
    title = "Waiting for the first cycle.";
    detail = "Cycles start on the next minute after monitoring is turned on.";
  } else if (data.scheduler.status === "stale") {
    tone = "outage";
    title = "Monitoring has stalled.";
    detail = (
      <>
        One is due every minute, but the last completed {ago}. Check the Workflow's instances in
        Cloudflare.
      </>
    );
  }
  return { tone, title, detail };
}

/** The watchdog's tile: whether the last cycle's ping to the outside heartbeat was answered. */
function WatchdogTile({ watchdog }: { watchdog: SystemResponse["watchdog"] }) {
  const { setup, service, last } = watchdog;
  let word: ReactNode = "Off";
  let note: ReactNode = "Not set";
  if (setup === "invalid") {
    word = <StateWord tone="attention">Check setting</StateWord>;
    note = "Not an https URL";
  } else if (setup === "on" && last === null) {
    word = "—";
    note = "No ping this hour";
  } else if (setup === "on" && last !== null) {
    word = watchdogAnswered(last.status) ? (
      <StateWord tone="operational">Pinging</StateWord>
    ) : (
      <StateWord tone="outage">
        {last.status === 0 ? "No answer" : `Got ${String(last.status)}`}
      </StateWord>
    );
    note = (
      <>
        {service} · <RelativeTime iso={last.at} />
      </>
    );
  }
  return (
    <div className="stat-tile">
      <span className="stat-label">Watchdog</span>
      <span className="stat-value stat-word">{word}</span>
      <span className="stat-note">{note}</span>
    </div>
  );
}

/** The headline: whether cycles are running on schedule, with today's counts. */
function Health({ data }: { data: SystemResponse }) {
  const { tone, title, detail } = healthState(data);
  const last = data.scheduler.lastCycle;
  const since = Date.parse(data.usage.since);
  const midnight = Date.parse(`${data.usage.day}T00:00:00Z`);
  const observer = last?.observerSuspect === true;
  return (
    <section className="card section-gap" aria-label="Monitoring health">
      <div className="card-body sys-top">
        <div>
          <p className="sys-status" data-tone={tone}>
            <StateIcon tone={tone} />
            {title}
          </p>
          <p className="sys-detail">{detail}</p>
        </div>
        <div className="stat-tiles sys-tiles">
          <div className="stat-tile">
            <span className="stat-label">Cycles today</span>
            <span className="stat-value">
              {n(data.usage.cycles)}
              <small> of {n(data.usage.expectedCycles)}</small>
            </span>
            <span className="stat-note">
              {since > midnight
                ? `Since ${UTC_CLOCK.format(since)} UTC, when counting began`
                : "Since 00:00 UTC"}
            </span>
          </div>
          <div className="stat-tile">
            <span className="stat-label">Checks today</span>
            <span className="stat-value">{n(data.usage.checks)}</span>
            <span className="stat-note">{data.topology.enabledMonitors} monitors a cycle</span>
          </div>
          <div className="stat-tile">
            <span className="stat-label">Self-check</span>
            <span className="stat-value stat-word">
              {last === null ? (
                "—"
              ) : observer ? (
                <StateWord tone="suspect">Check infrared</StateWord>
              ) : (
                <StateWord tone="operational">Passing</StateWord>
              )}
            </span>
            <span className="stat-note">
              {last === null
                ? "No cycle yet"
                : observer
                  ? "Every monitor failed the same way"
                  : last.failed > 0
                    ? "Failures differ by monitor"
                    : "No failures in the last cycle"}
            </span>
          </div>
          <WatchdogTile watchdog={data.watchdog} />
        </div>
      </div>
    </section>
  );
}

function projectedText(measure: UsageMeasure): string {
  switch (measure.basis) {
    case "topology":
      return `${n(measure.projected)} by midnight`;
    case "pace":
      return `${n(measure.projected)} at this pace`;
    case "cap":
      return `of ${n(measure.projected)} cap`;
  }
}

/** The projected share of the line's limit, as a whole percentage, or "under 1%". */
function shareText(measure: UsageMeasure): string {
  const share = (measure.projected / measure.limit) * 100;
  return share < 1 ? "under 1% of included" : `${String(Math.round(share))}% of included`;
}

function UsageRow({
  logo,
  name,
  note,
  measure,
}: {
  logo: LogoKey;
  name: string;
  note: string;
  measure: UsageMeasure;
}) {
  const status = USAGE_STATUS[measure.status];
  const share = (value: number) => Math.min(100, (value / measure.limit) * 100);
  const isEmail = measure.basis === "cap";
  return (
    <li className="u-row">
      <span className="u-name">
        <BrandMark logo={logo} />
        <span>
          {name}
          <small>
            {logo === "resend" ? "Resend" : "Cloudflare"} · {note}
          </small>
        </span>
      </span>
      <span className="u-meter" aria-hidden="true">
        <span className="u-bar">
          {isEmail ? null : (
            <span className="u-proj" style={{ width: `${String(share(measure.projected))}%` }} />
          )}
          <span
            className={measure.status === "on_track" ? "u-used" : "u-used warn"}
            style={{ width: `${String(Math.max(0.6, share(measure.used)))}%` }}
          />
        </span>
        <span className="u-scale">
          <span>0</span>
          <span>
            {isEmail ? "Resend Free" : "Included"} {n(measure.limit)} a day
          </span>
        </span>
      </span>
      <span className="u-num">
        <b>{n(measure.used)}</b>
        <small>{projectedText(measure)}</small>
        {isEmail ? null : <small>{shareText(measure)}</small>}
        <StateWord tone={status.tone}>{status.word}</StateWord>
      </span>
    </li>
  );
}

function Usage({ usage }: { usage: SystemUsage }) {
  return (
    <section className="card" aria-labelledby="usage-heading">
      <div className="card-head">
        <h2 id="usage-heading">Usage today</h2>
        <span className="card-note">Counted by infrared. Resets at 00:00 UTC.</span>
        <ul className="chart-key" aria-label="Bar key">
          <li>
            <i className="key-used" />
            Used so far
          </li>
          <li>
            <i className="key-hatch" />
            Projected by midnight
          </li>
        </ul>
      </div>
      <div className="card-body">
        <ul className="usage" aria-label="Measures">
          <UsageRow
            logo="cloudflare"
            name="Workflow steps"
            note="One a cycle and one per provider read, retried at most once"
            measure={usage.workflowSteps}
          />
          <UsageRow
            logo="cloudflare"
            name="Requests"
            note="A Workflow instance a minute and one every 5 minutes, plus this dashboard"
            measure={usage.requests}
          />
          <UsageRow
            logo="cloudflare"
            name="D1 rows written"
            note="One result per check, plus state and cleanup"
            measure={usage.d1RowsWritten}
          />
          <UsageRow
            logo="cloudflare"
            name="D1 rows read"
            note="Mostly this dashboard, while it's open"
            measure={usage.d1RowsRead}
          />
          <UsageRow
            logo="resend"
            name="Alert emails"
            note={`Capped at ${String(usage.alertEmails.projected)} a day`}
            measure={usage.alertEmails}
          />
        </ul>
        <p className="card-foot-note">
          Bars compare infrared’s own usage with a day’s share of what Workers Paid includes each
          month. Your account’s other Workers share the same allowance.
        </p>
      </div>
    </section>
  );
}

const PROBLEMS: Record<NonNullable<AlertChannelView["problem"]>, string> = {
  missing_api_key: "The Resend API key isn't set.",
  invalid_recipients: "ALERT_RECIPIENTS_JSON isn't a valid list of addresses.",
  invalid_sender: "ALERT_FROM isn't a valid sender.",
  invalid_dashboard_origin: "DASHBOARD_ORIGIN isn't a valid HTTPS origin.",
};

function Alerts({ alerts, preview }: { alerts: AlertChannelView; preview: boolean }) {
  const state =
    alerts.status === "ready"
      ? { tone: "operational" as const, word: "Ready" }
      : alerts.status === "off"
        ? { tone: "none" as const, word: "Off" }
        : { tone: "outage" as const, word: "Needs attention" };
  const last = alerts.lastEmail;
  return (
    <section className="card" aria-labelledby="alerts-heading">
      <div className="card-head">
        <h2 id="alerts-heading">Alerts</h2>
        <span className="card-note">One email when an incident opens, one when it recovers</span>
      </div>
      <div className="card-body channel">
        <div className="channel-head">
          <span className="channel-icon">
            <MailIcon state="sent" />
          </span>
          <span className="channel-text">
            <span className="channel-name">Email</span>
            <span className="channel-detail">Through Resend</span>
          </span>
          <StateWord tone={state.tone}>{state.word}</StateWord>
        </div>
        {alerts.problem === null ? null : (
          <p className="channel-problem">{PROBLEMS[alerts.problem]}</p>
        )}
        <dl className="kv">
          <KeyValue label="From">
            {alerts.from === null ? "—" : <code>{alerts.from}</code>}
          </KeyValue>
          <KeyValue label="To">
            {preview
              ? "Previews never send email. The counts below are sample data."
              : alerts.recipients === 0
                ? "No recipients set up"
                : alerts.recipientLabels.join(", ")}
          </KeyValue>
          <KeyValue label="Delivery events">
            {alerts.deliveryEvents === "on" ? (
              <>
                <StateWord tone="operational">On</StateWord>
                <span className="kv-detail">
                  Delivered, opened and bounced, from Resend&apos;s webhook
                </span>
              </>
            ) : (
              <StateWord tone="none">Not set up</StateWord>
            )}
          </KeyValue>
          <KeyValue label="Sent today">
            {alerts.sentToday} of {alerts.dailyCap} allowed
          </KeyValue>
          <KeyValue label="Last email">
            {last === null ? (
              "None yet"
            ) : (
              <span className="mail-state" data-state={last.status}>
                <MailIcon state={last.status} />
                {last.event === "opened"
                  ? "Incident alert"
                  : last.event === "recovered"
                    ? "Recovery"
                    : "Notice"}
                , {MAIL_WORDS[last.status].toLowerCase()} <RelativeTime iso={last.at} />
              </span>
            )}
          </KeyValue>
        </dl>
      </div>
    </section>
  );
}

/**
 * The failure drill, in its own test zone at the bottom of the page. Simulating an incident starts
 * a drill: its monitor appears everywhere, opens a real incident after its usual failed checks and
 * emails every recipient. Ending the simulation lets it recover, and the drill ends itself once its
 * incident has, leaving no trace in the rest of infrared. Starting one takes a confirming click.
 */
function Drill({
  drill,
  recipients,
  onChange,
}: {
  drill: DrillView;
  recipients: string[];
  onChange: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function act(action: DrillRequest["action"]) {
    setBusy(true);
    setProblem(null);
    const result = await postJson<DrillView>("/api/system/drill", { action });
    setBusy(false);
    setConfirming(false);
    if (result.ok) onChange();
    else setProblem("Couldn't change the drill. Try again in a moment.");
  }

  const who =
    recipients.length === 0
      ? "no one (no recipients are set up)"
      : recipients.length === 1
        ? (recipients[0] ?? "")
        : `${recipients.slice(0, -1).join(", ")} and ${recipients.at(-1) ?? ""}`;

  let status: ReactNode;
  if (!drill.active) {
    status = (
      <>
        <StateWord tone="none">Not running</StateWord>
        <span className="kv-detail">
          A drill adds a temporary monitor that fails on purpose, so you can watch an incident from
          start to finish.
        </span>
      </>
    );
  } else if (drill.failing) {
    status = (
      <>
        <StateWord tone="outage">Simulating an incident</StateWord>
        <span className="kv-detail">
          Its target is failing. An incident opens after two failed checks.
        </span>
      </>
    );
  } else {
    status = (
      <>
        <StateWord tone="suspect">Recovering</StateWord>
        <span className="kv-detail">
          Its target passes again. The drill ends itself once its incident recovers.
        </span>
      </>
    );
  }

  // While a drill runs, only its own incident; between drills, the last one's.
  const incident =
    drill.incident !== null &&
    (!drill.active || (drill.startedAt !== null && drill.incident.openedAt >= drill.startedAt))
      ? drill.incident
      : null;
  return (
    <section className="card testing-area" id="test-zone" aria-labelledby="drill-heading">
      <div className="card-head">
        <span className="testing-tag">Test zone</span>
        <h2 id="drill-heading">Failure drill</h2>
        <span className="card-note">Rehearse an incident without touching your sites</span>
      </div>
      <div className="card-body drill">
        <dl className="kv">
          <KeyValue label="Drill">{status}</KeyValue>
          <KeyValue label={drill.active ? "Its incident" : "Last drill"}>
            {incident === null ? (
              drill.active ? (
                "Not open yet"
              ) : (
                "None yet"
              )
            ) : (
              <>
                <Link to={`/incidents/${incident.id}`}>
                  {dayLabel(Date.parse(incident.openedAt))},{" "}
                  {CLOCK.format(Date.parse(incident.openedAt))}
                </Link>
                <span className="kv-detail">
                  {incident.recoveredAt === null ? (
                    "Still open"
                  ) : (
                    <>
                      Recovered after{" "}
                      {durationText(
                        (Date.parse(incident.recoveredAt) - Date.parse(incident.openedAt)) / 60_000,
                      )}
                    </>
                  )}
                </span>
              </>
            )}
          </KeyValue>
        </dl>
        <div className="drill-controls">
          {confirming ? (
            <div className="drill-confirm" role="alertdialog" aria-labelledby="drill-confirm-text">
              <p id="drill-confirm-text">
                This adds the drill to every view, opens a real incident after two failed checks,
                and emails {who}. Nothing touches your sites, and the drill leaves no trace once it
                ends.
              </p>
              <div className="drill-actions">
                <button
                  type="button"
                  className="button button-small drill-danger"
                  disabled={busy}
                  onClick={() => {
                    void act("simulate");
                  }}
                >
                  Simulate incident
                </button>
                <button
                  type="button"
                  className="button button-small"
                  disabled={busy}
                  onClick={() => {
                    setConfirming(false);
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : drill.active ? (
            drill.failing ? (
              <button
                type="button"
                className="button button-small"
                disabled={busy}
                onClick={() => {
                  void act("end");
                }}
              >
                End simulation
              </button>
            ) : null
          ) : (
            <button
              type="button"
              className="button button-small"
              disabled={busy || !drill.available}
              onClick={() => {
                setConfirming(true);
              }}
            >
              Simulate incident
            </button>
          )}
          {drill.available || drill.active ? null : (
            <p className="muted-note">
              A drill needs room for one more monitor, and this topology is at the monitor limit.
            </p>
          )}
          {problem === null ? null : <p className="channel-problem">{problem}</p>}
        </div>
      </div>
    </section>
  );
}

function shortHash(hash: string): string {
  return hash.replace(/^sha256-/, "").slice(0, 8);
}

function Deployment({ data }: { data: SystemResponse }) {
  return (
    <section className="card deployment-strip" aria-labelledby="deployment-heading">
      <div className="card-head">
        <h2 id="deployment-heading">This deployment</h2>
      </div>
      <dl className="card-body kv">
        <KeyValue label="Environment">{ENVIRONMENT_LABELS[data.environment]}</KeyValue>
        <KeyValue label="Version">
          <code title={data.version.id}>{data.version.tag ?? data.version.id.slice(0, 8)}</code>
          {data.version.uploadedAt === null ? null : (
            <>
              {" "}
              · deployed <RelativeTime iso={data.version.uploadedAt} />
            </>
          )}
        </KeyValue>
        <KeyValue label="Release">
          {data.release.check === "development" ? (
            "Development build"
          ) : (
            <code>{data.release.version}</code>
          )}
          {data.release.newer === null ? null : (
            <>
              {" "}
              ·{" "}
              <OffsiteLink
                className="look-link"
                href={`https://www.npmjs.com/package/${PACKAGE_NAME}/v/${data.release.newer}`}
              >
                {data.release.newer} available
              </OffsiteLink>
            </>
          )}
        </KeyValue>
        <KeyValue label="Monitoring">
          {data.monitoring === "enabled" ? (
            <StateWord tone="operational">On</StateWord>
          ) : (
            <StateWord tone="paused">Paused</StateWord>
          )}
        </KeyValue>
        <KeyValue label="Topology">
          {data.topology.projects} projects · {data.topology.enabledMonitors} monitors{" "}
          <span title="The most monitors a cycle can check and still finish inside its minute, even if every check times out">
            (limit {data.topology.maxEnabledMonitors})
          </span>{" "}
          · <code title={data.topology.hash}>{shortHash(data.topology.hash)}</code>
        </KeyValue>
      </dl>
    </section>
  );
}

const days = (count: number) => (count === 1 ? "1 day" : `${String(count)} days`);

function Retention({ data }: { data: SystemResponse }) {
  const { retention, lastCleanup } = data;
  return (
    <section className="card" aria-labelledby="retention-heading">
      <div className="card-head">
        <h2 id="retention-heading">Data retention</h2>
      </div>
      <dl className="card-body kv">
        <KeyValue label="Check results">{days(retention.checkResultDays)}</KeyValue>
        <KeyValue label="15-minute summaries">{days(retention.checkRollupDays)}</KeyValue>
        <KeyValue label="Email records">{days(retention.notificationDays)}</KeyValue>
        <KeyValue label="Cycle history">
          {days(retention.cycleRecordDays)}; Workflow instances{" "}
          {days(retention.workflowInstanceSuccessDays)}, or{" "}
          {days(retention.workflowInstanceErrorDays)} after an error
        </KeyValue>
        <KeyValue label="Usage counts">{days(retention.usageDays)}</KeyValue>
        <KeyValue label="Incidents">Kept indefinitely</KeyValue>
        <KeyValue label="Last cleanup">
          {lastCleanup === null
            ? "None yet"
            : `${dayLabel(Date.parse(lastCleanup.completedAt))} ${CLOCK.format(
                Date.parse(lastCleanup.completedAt),
              )} · ${n(lastCleanup.checkResultsDeleted)} check results deleted`}
        </KeyValue>
      </dl>
    </section>
  );
}

const dash = (path: string) => `https://dash.cloudflare.com/?to=/:account/${path}`;

/** Where this install lives in each console, by its Worker's name. */
function consoles(worker: string): { logo: LogoKey; name: string; detail: string; url: string }[] {
  const workflows = workflowNames(worker);
  return [
    {
      logo: "workers",
      name: "infrared Worker",
      detail: `Cloudflare · Workers › ${worker}`,
      url: dash(`workers/services/view/${worker}/production`),
    },
    {
      logo: "cloudflare",
      name: "Monitoring cycle",
      detail: `Cloudflare · Workflows › ${workflows.monitorCycle}`,
      url: dash(`workers/workflows/${workflows.monitorCycle}`),
    },
    {
      logo: "cloudflare",
      name: "Provider status",
      detail: `Cloudflare · Workflows › ${workflows.providerStatus}`,
      url: dash(`workers/workflows/${workflows.providerStatus}`),
    },
    {
      logo: "cloudflare",
      name: "Database",
      detail: "Cloudflare · D1",
      url: dash("workers/d1"),
    },
    {
      logo: "cloudflare",
      name: "Builds",
      detail: `Cloudflare · Workers › ${worker} › Builds`,
      url: dash(`workers/services/view/${worker}/production/builds`),
    },
    {
      logo: "resend",
      name: "Alert emails",
      detail: "Resend · Emails",
      url: "https://resend.com/emails",
    },
    // infrared's own repository, not the install's, which the Worker doesn't know.
    {
      logo: "github",
      name: "infrared releases and issues",
      detail: "GitHub · harrison-jennings/infrared",
      url: "https://github.com/harrison-jennings/infrared",
    },
  ];
}

function Consoles({ worker }: { worker: string }) {
  return (
    <section className="card" aria-labelledby="consoles-heading">
      <div className="card-head">
        <h2 id="consoles-heading">Consoles</h2>
      </div>
      <div className="card-body">
        <ul className="look-links">
          {consoles(worker).map((item) => (
            <li key={item.name}>
              <OffsiteLink className="look-link" href={item.url}>
                <BrandMark logo={item.logo} />
                <span className="look-text">
                  <span className="look-label">{item.name}</span>
                  <span className="look-detail">{item.detail}</span>
                </span>
                <svg
                  className="look-out"
                  viewBox="0 0 12 12"
                  aria-hidden="true"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                >
                  <path d="M4.5 2.5h5v5M9.5 2.5l-7 7" />
                </svg>
                <span className="visually-hidden"> (opens in a new tab)</span>
              </OffsiteLink>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Cycles({ data, now }: { data: SystemResponse; now: number }) {
  const slots = cycleSlots(data.cycles, now);
  const ran = slots.filter((slot) => slot.cycle !== undefined);
  const slow = ran.filter((slot) => (slot.cycle?.durationMs ?? 0) > SLOW_CYCLE_MS).length;
  const slowest = Math.max(0, ...ran.map((slot) => slot.cycle?.durationMs ?? 0));
  return (
    <section className="card" aria-labelledby="cycles-heading">
      <div className="card-head">
        <h2 id="cycles-heading">Cycle duration</h2>
        <span className="card-note">Last 60 minutes</span>
        <ul className="chart-key" aria-label="Chart key">
          <li>
            <i className="key-cycle" />
            Cycle
          </li>
          <li>
            <i className="key-slow" />
            Over {durationLabel(SLOW_CYCLE_MS)}
          </li>
        </ul>
      </div>
      <div className="card-body">
        <CycleChart
          slots={slots}
          label={`Cycle duration over the last 60 minutes: ${String(ran.length)} cycles ran${
            ran.length === 0 ? "" : `, the slowest took ${durationLabel(slowest)}`
          }${slow > 0 ? `, ${String(slow)} over ${durationLabel(SLOW_CYCLE_MS)}` : ""}. Use the arrow keys to step through them.`}
        />
      </div>
    </section>
  );
}

/** Beside the title on every section but the Overview: how monitoring is doing, in a line. */
function HeadState({ data }: { data: SystemResponse }) {
  const { tone, title } = healthState(data);
  const last = data.scheduler.lastCycle;
  return (
    <span className="head-state" data-tone={tone}>
      <span className="head-state-pulse" aria-hidden="true" />
      {title.replace(/\.$/, "")}
      {last === null ? null : (
        <span className="head-state-when">
          {" · last cycle "}
          <RelativeTime iso={last.completedAt} />
        </span>
      )}
    </span>
  );
}

/**
 * How infrared itself is doing, in four sections, each a tab with its own address: the Overview
 * (health, a tile per other section, providers and cycles), Sources (connectors and reporters),
 * Alerts (the email channel and the failure drill) and Usage (usage, retention, consoles and this
 * deployment).
 */
export function SystemPage() {
  const now = useNow(1000);
  const section = sectionOf(useParams().section);
  const system = useApi<SystemResponse>("/api/system", { pollMs: SUMMARY_POLL_MS });
  // The drill banner comes from the shared summary, so a drill change refreshes it too.
  const summary = useSummary();
  if (section === null) return <NotFound />;
  return (
    <div className="page-wide system-page">
      <header className="page-head system-head">
        <div>
          <h1>System</h1>
          <p className="page-sub">
            How infrared itself is doing: its schedule, what it reads, how it alerts and what it
            uses.
          </p>
        </div>
        {system.data !== undefined && section !== "overview" ? (
          <HeadState data={system.data} />
        ) : null}
      </header>
      <Loadable state={system}>
        {(data) => (
          <>
            <SectionTabs active={section} tones={sectionTones(data, now)} />
            <div className="system-stack" key={section}>
              <Section
                section={section}
                data={data}
                now={now}
                onDrillChange={() => {
                  system.reload();
                  summary.reload();
                }}
              />
            </div>
          </>
        )}
      </Loadable>
    </div>
  );
}

function Section({
  section,
  data,
  now,
  onDrillChange,
}: {
  section: SectionId;
  data: SystemResponse;
  now: number;
  onDrillChange: () => void;
}) {
  switch (section) {
    case "overview":
      return (
        <>
          <Health data={data} />
          <SectionTiles data={data} now={now} tones={sectionTones(data, now)} />
          <div className="system-pair">
            <Providers providers={data.providers} />
            <Cycles data={data} now={now} />
          </div>
        </>
      );
    case "sources":
      return (
        <>
          <SourceGrid data={data} now={now} />
          <Reporters reporters={data.reporters} now={now} />
        </>
      );
    case "alerts":
      if (!appConfig().drill) {
        return <Alerts alerts={data.alerts} preview={data.environment === "preview"} />;
      }
      return (
        <div className="system-pair system-pair-alerts">
          <Alerts alerts={data.alerts} preview={data.environment === "preview"} />
          <Drill
            drill={data.drill}
            recipients={data.alerts.recipientLabels}
            onChange={onDrillChange}
          />
        </div>
      );
    case "usage":
      return (
        <>
          <Usage usage={data.usage} />
          <div className="system-pair">
            <Retention data={data} />
            <Consoles worker={data.worker} />
          </div>
          <Deployment data={data} />
        </>
      );
  }
}
