import { useState } from "react";
import type { ReporterView, ReportRefusal } from "../../shared/api";
import { ageText } from "../topology/delivery-words";
import { clockOrDay } from "../topology/provider-words";

/** Why a report was refused, in a few words. */
const REFUSALS: Record<ReportRefusal, string> = {
  stale: "signed too long ago",
  invalid: "not a valid report",
  out_of_scope: "a node it doesn't write",
  rate: "over 60 a minute",
  cap: "over its daily cap",
};

const KIND_WORDS = { repository: "repository", delivery: "delivery", runtime: "runtime" } as const;

/** A first report for the reporter's first node, or its first heartbeat when it writes no nodes. */
function sampleBody(reporter: ReporterView): { shell: string; worker: string } {
  const node = reporter.writes[0];
  const heartbeat = reporter.heartbeats[0];
  if (node === undefined && heartbeat !== undefined) {
    return {
      shell: `{"type":"heartbeat","id":"'"$RUN_ID"'","heartbeat":"${heartbeat.id}","state":"passed"}`,
      worker: `{ type: "heartbeat", id: runId, heartbeat: "${heartbeat.id}", state: "passed" }`,
    };
  }
  const id = node?.node ?? "your-node";
  if (node?.kind === "runtime") {
    return {
      shell: `{"type":"version","id":"'"$DEPLOY_ID"'","node":"${id}","version":"'"$VERSION"'","commit":"'"$COMMIT_SHA"'"}`,
      worker: `{ type: "version", id: deployId, node: "${id}", version, commit }`,
    };
  }
  const [kind, name] = node?.kind === "repository" ? ["ci", "CI"] : ["deploy", "Deploy"];
  return {
    shell: `{"type":"run","id":"'"$RUN_ID"'","node":"${id}","kind":"${kind}","name":"${name}","state":"passed","commit":"'"$COMMIT_SHA"'"}`,
    worker: `{ type: "run", id: runId, node: "${id}", kind: "${kind}", name: "${name}", state: "passed", commit }`,
  };
}

/** The snippet a reporter runs, signing with the key it holds as INFRARED_REPORT_KEY. */
function snippet(reporter: ReporterView, form: "shell" | "worker"): string {
  const body = sampleBody(reporter);
  if (form === "shell") {
    return `body='${body.shell}'
t=$(date +%s)
sig=$(printf '%s.%s' "$t" "$body" | openssl dgst -sha256 -hmac "$INFRARED_REPORT_KEY" -r | cut -d' ' -f1)
curl -fsS --max-time 10 -H "Infrared-Signature: t=$t,v1=$sig" \\
  -H 'content-type: application/json' --data "$body" \\
  ${reporter.endpoint}`;
  }
  return `async function report(env, body) {
  const t = Math.floor(Date.now() / 1000);
  const text = JSON.stringify(body);
  const key = await crypto.subtle.importKey("raw",
    new TextEncoder().encode(env.INFRARED_REPORT_KEY),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key,
    new TextEncoder().encode(\`\${t}.\${text}\`));
  const v1 = [...new Uint8Array(mac)]
    .map((b) => b.toString(16).padStart(2, "0")).join("");
  await fetch("${reporter.endpoint}", {
    method: "POST", body: text,
    headers: { "content-type": "application/json",
      "Infrared-Signature": \`t=\${t},v1=\${v1}\` },
  });
}

await report(env, ${body.worker});`;
}

/** What a reporter's reports are kept as. */
function keeps(reporter: ReporterView): string {
  const records = reporter.writes.length > 0 ? "Runs and versions" : null;
  const heartbeats = reporter.heartbeats.length > 0 ? "heartbeat runs" : null;
  if (records !== null && heartbeats !== null) return `${records}, ${heartbeats}`;
  return records ?? (heartbeats === null ? "Runs and versions" : "Heartbeat runs");
}

function Snippet({ reporter }: { reporter: ReporterView }) {
  const [form, setForm] = useState<"shell" | "worker">("shell");
  const [copied, setCopied] = useState<"idle" | "copied" | "blocked">("idle");
  const text = snippet(reporter, form);
  return (
    <div className="rep-snippet">
      <div className="rep-tabs" role="group" aria-label={`Snippet for ${reporter.id}`}>
        {(["shell", "worker"] as const).map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={form === option}
            onClick={() => {
              setForm(option);
            }}
          >
            {option === "shell" ? "Shell" : "Worker"}
          </button>
        ))}
        <button
          type="button"
          className="button button-small rep-copy"
          aria-live="polite"
          onClick={() => {
            const settle = (state: "copied" | "blocked") => {
              setCopied(state);
              window.setTimeout(() => {
                setCopied("idle");
              }, 1600);
            };
            navigator.clipboard.writeText(text).then(
              () => {
                settle("copied");
              },
              () => {
                settle("blocked");
              },
            );
          }}
        >
          {copied === "idle" ? "Copy snippet" : copied === "copied" ? "Copied" : "Couldn't copy"}
        </button>
      </div>
      <pre className="rep-code">
        <code>{text}</code>
      </pre>
      <p className="rep-note">
        The key stays in <span className="mono">INFRARED_REPORT_KEY</span> on the reporter, and here
        as the Worker secret <span className="mono">{reporter.secret}</span>.
      </p>
    </div>
  );
}

function Reporter({ reporter, now }: { reporter: ReporterView; now: number }) {
  const counts = [
    `${String(reporter.today.accepted)} accepted`,
    ...(reporter.today.duplicate === 0 ? [] : [`${String(reporter.today.duplicate)} duplicate`]),
  ].join(" · ");
  return (
    <section className="connector-panel reporter-panel" aria-labelledby={`reporter-${reporter.id}`}>
      <div className="connector-head">
        <span className="connector-title">
          <span id={`reporter-${reporter.id}`} className="provider-name mono">
            {reporter.id}
          </span>
          <span className="provider-detail">{reporter.label}</span>
        </span>
        <span className="connector-credential">
          {reporter.keySet ? "Key set" : "No key: answers 404"}
        </span>
      </div>
      <dl className="connector-facts">
        <dt>Endpoint</dt>
        <dd>
          <span className="connector-host">POST {new URL(reporter.endpoint).pathname}</span>
        </dd>
        <dt>Writes</dt>
        <dd>
          {reporter.writes.length === 0 && reporter.heartbeats.length === 0
            ? "No nodes yet"
            : [
                ...reporter.writes.map((node) => `${node.label} (${KIND_WORDS[node.kind]})`),
                ...reporter.heartbeats.map((heartbeat) => `${heartbeat.label} (heartbeat)`),
              ].join(", ")}
        </dd>
        <dt>Last report</dt>
        <dd>
          {reporter.lastAcceptedAt === null
            ? "None yet"
            : `${ageText(reporter.lastAcceptedAt, now)} ago`}
        </dd>
        <dt>Today</dt>
        <dd>
          {counts}
          {reporter.today.refused === 0 ? null : (
            <>
              {" · "}
              <span className="rep-refused">
                {String(reporter.today.refused)} refused
                {/* Something was refused today, so the last refusal was today's. */}
                {reporter.lastRefusal !== null
                  ? `, last ${REFUSALS[reporter.lastRefusal.reason]} at ${clockOrDay(reporter.lastRefusal.at, now)}`
                  : ""}
              </span>
            </>
          )}
        </dd>
        <dt>Daily cap</dt>
        <dd>{reporter.dailyCap.toLocaleString()} reports</dd>
        {reporter.previousKey === null ? null : (
          <>
            <dt>Previous key</dt>
            <dd>
              Still accepted
              {reporter.previousKey.usedAt === null
                ? ", not used since it was set"
                : `, last used ${ageText(reporter.previousKey.usedAt, now)} ago`}
            </dd>
          </>
        )}
        <dt>Keeps</dt>
        <dd>{keeps(reporter)} · 90 days</dd>
      </dl>
      <Snippet reporter={reporter} />
    </section>
  );
}

/**
 * Report it yourself: each reporter the topology names, whether its key is set (never the key), the
 * nodes it writes, how its reports are going today, and a snippet to send one. Inbound only, with
 * no credentials of infrared's own.
 */
export function Reporters({ reporters, now }: { reporters: readonly ReporterView[]; now: number }) {
  return (
    <section className="card" aria-labelledby="reporters-heading">
      <div className="card-head">
        <h2 id="reporters-heading">Report it yourself</h2>
        <span className="card-note">Signed reports, inbound only</span>
      </div>
      {reporters.length === 0 ? (
        <p className="rep-empty">
          Anything a connector can’t read, such as a GitLab pipeline or a deploy script, can report
          its runs and versions with a signed request. Name a reporter in the topology to start: the
          reporting guide in infrared’s docs covers it.
        </p>
      ) : (
        <div className="connector-panels">
          {reporters.map((reporter) => (
            <Reporter key={reporter.id} reporter={reporter} now={now} />
          ))}
        </div>
      )}
    </section>
  );
}
