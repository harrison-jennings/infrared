/**
 * Step 3, optional: heartbeats, work infrared expects to hear from on a schedule, such as a nightly
 * job. Each hangs beneath a node on the map and is reported by one of the reporters.
 */
import { IssueList, looseIssues, PanelFrame, StepFooter, stepNumber, useField } from "./Frame.tsx";
import {
  checkIds,
  isObject,
  nodesOf,
  objects,
  projectsOf,
  text,
  type JsonObject,
  type Path,
} from "./draft.ts";
import { issuesFor } from "./issues.ts";
import { addHeartbeat, addReporter, followLabel } from "./ops.ts";
import { useBuilder } from "./store.tsx";
import { Disclosure, Icon, NumberField, Segmented, SelectField, TextField } from "./ui.tsx";

const UNITS = [
  { value: "m", label: "minutes" },
  { value: "h", label: "hours" },
  { value: "d", label: "days" },
] as const;

function split(value: string): { amount: number | undefined; unit: "m" | "h" | "d" } {
  const match = /^(\d+)([mhd])$/.exec(value);
  return {
    amount: match === null ? undefined : Number(match[1]),
    unit: (match?.[2] as "m" | "h" | "d" | undefined) ?? "h",
  };
}

function HeartbeatCard({
  heartbeat,
  index,
  open,
  onToggle,
}: {
  heartbeat: JsonObject;
  index: number;
  open: boolean;
  onToggle: () => void;
}) {
  const builder = useBuilder();
  const base = ["heartbeats", index] as const;
  const fields = {
    label: useField([...base, "label"]),
    project: useField([...base, "project"]),
    on: useField([...base, "on"]),
    reporter: useField([...base, "reporter"]),
    cron: useField([...base, "cron"]),
    timezone: useField([...base, "timezone"]),
    every: useField([...base, "every"]),
    grace: useField([...base, "grace"]),
    failures: useField([...base, "incidentPolicy", "failuresToOpen"]),
    passes: useField([...base, "incidentPolicy", "successesToRecover"]),
    id: useField([...base, "id"]),
  };
  const policy = isObject(heartbeat.incidentPolicy) ? heartbeat.incidentPolicy : null;
  // Both thresholds are written together, as the file needs; at the defaults, neither is.
  const setPolicy = (key: "failuresToOpen" | "successesToRecover", value: number | undefined) => {
    const next = { failuresToOpen: 1, successesToRecover: 1, ...(policy ?? {}), [key]: value ?? 1 };
    builder.set(
      [...base, "incidentPolicy"],
      next.failuresToOpen === 1 && next.successesToRecover === 1 ? undefined : next,
    );
  };
  const projects = projectsOf(builder.data);
  const project = projects.find((one) => text(one.id) === text(heartbeat.project));
  const nodes = nodesOf(project).filter((node) =>
    ["repository", "delivery", "runtime"].includes(text(node.kind)),
  );
  const reporters = objects(builder.data.reporters);
  const scheduled =
    text(heartbeat.cron) !== "" || (heartbeat.every === undefined && heartbeat.cron !== undefined);
  const every = split(text(heartbeat.every));
  const grace = split(text(heartbeat.grace));
  const own = issuesFor(builder.issues, { kind: "heartbeat", heartbeat: index });
  const loose = looseIssues(own, [
    ...["label", "project", "on", "reporter", "cron", "timezone", "every", "grace", "id"].map(
      (key): Path => [...base, key],
    ),
    [...base, "incidentPolicy", "failuresToOpen"],
    [...base, "incidentPolicy", "successesToRecover"],
  ]).filter((one) => !one.missing || builder.revealed.has("heartbeats"));
  const flagged = own.some((one) => !one.missing || builder.revealed.has("heartbeats"));
  const set = (key: string, value: string | number | undefined) => {
    builder.set([...base, key], value === "" ? undefined : value);
  };
  return (
    <article className="pcard" data-open={open || undefined}>
      <button type="button" className="pcard-head" aria-expanded={open} onClick={onToggle}>
        <span className="pinitial hb" aria-hidden="true">
          <Icon name="spark" />
        </span>
        <span className="pcard-text">
          <span className="pcard-name">{text(heartbeat.label) || "New heartbeat"}</span>
          <span className="pcard-repo">
            {text(project?.label) || "No project"}
            {text(heartbeat.on) === ""
              ? ""
              : ` · under ${text(nodesOf(project).find((node) => text(node.id) === text(heartbeat.on))?.label) || text(heartbeat.on)}`}
          </span>
        </span>
        {flagged ? <span className="badge todo">{own.length}</span> : null}
        <Icon name="chevron" />
      </button>
      {open ? (
        <div className="pcard-body">
          <TextField
            label="Name"
            yamlKey="label"
            value={text(heartbeat.label)}
            placeholder="Nightly import"
            maxLength={80}
            onChange={(value) => {
              const taken = new Set(
                [...checkIds(builder.data)].filter((id) => id !== text(heartbeat.id)),
              );
              builder.apply([
                { path: [...base, "label"], value: value === "" ? undefined : value },
                ...followLabel([...base], heartbeat, value, taken, /^heartbeat-\d+$/),
              ]);
            }}
            help="Its name in the dashboard and alert email."
            {...fields.label}
          />
          <div className="pair">
            <SelectField
              label="Project"
              yamlKey="project"
              value={text(heartbeat.project)}
              options={projects.map((one) => ({
                value: text(one.id),
                label: text(one.label) || text(one.id),
              }))}
              onChange={(value) => {
                const first = nodesOf(projects.find((one) => text(one.id) === value)).find((node) =>
                  ["repository", "delivery", "runtime"].includes(text(node.kind)),
                );
                builder.apply([
                  { path: [...base, "project"], value },
                  {
                    path: [...base, "on"],
                    value: first === undefined ? undefined : text(first.id),
                  },
                ]);
              }}
              {...fields.project}
            />
            <SelectField
              label="Shown under"
              yamlKey="on"
              value={text(heartbeat.on)}
              placeholder="Choose a node"
              options={nodes.map((node) => ({
                value: text(node.id),
                label: text(node.label) || text(node.id),
              }))}
              onChange={(value) => {
                set("on", value);
              }}
              {...fields.on}
            />
          </div>
          <SelectField
            label="Reported by"
            yamlKey="reporter"
            value={text(heartbeat.reporter)}
            placeholder={reporters.length === 0 ? "No reporters yet" : "Choose a reporter"}
            options={[
              ...reporters.map((one) => ({
                value: text(one.id),
                label: text(one.label) || text(one.id),
              })),
              { value: "__new", label: "New reporter…" },
            ]}
            onChange={(value) => {
              if (value === "__new") {
                const made = addReporter(
                  builder.data,
                  `${text(heartbeat.label) || "Heartbeat"} reporter`,
                );
                builder.apply([...made.edits, { path: [...base, "reporter"], value: made.id }]);
                return;
              }
              set("reporter", value);
            }}
            help="What sends infrared a signed report when it runs. Its key is set in Settings."
            {...fields.reporter}
          />
          <Segmented
            legend="When it's due"
            value={scheduled ? "cron" : "every"}
            options={[
              { value: "every", label: "At an interval" },
              { value: "cron", label: "On a schedule" },
            ]}
            onChange={(value) => {
              builder.apply(
                value === "cron"
                  ? [
                      { path: [...base, "every"], value: undefined },
                      { path: [...base, "cron"], value: "0 3 * * *" },
                    ]
                  : [
                      { path: [...base, "cron"], value: undefined },
                      { path: [...base, "timezone"], value: undefined },
                      { path: [...base, "every"], value: "1d" },
                    ],
              );
            }}
            help={
              scheduled
                ? "A cron schedule, from every 5 minutes to every 7 days."
                : "This long after its last pass, from 5 minutes to 7 days."
            }
          />
          {scheduled ? (
            <div className="pair">
              <TextField
                label="Schedule"
                yamlKey="cron"
                value={text(heartbeat.cron)}
                placeholder="0 3 * * *"
                mono
                maxLength={100}
                onChange={(value) => {
                  set("cron", value);
                }}
                {...fields.cron}
              />
              <TextField
                label="Time zone"
                yamlKey="timezone"
                optional
                value={text(heartbeat.timezone)}
                placeholder="UTC"
                maxLength={64}
                onChange={(value) => {
                  set("timezone", value);
                }}
                {...fields.timezone}
              />
            </div>
          ) : (
            <div className="pair">
              <NumberField
                label="Every"
                yamlKey="every"
                value={every.amount}
                min={1}
                onChange={(value) => {
                  set("every", value === undefined ? undefined : `${String(value)}${every.unit}`);
                }}
                {...fields.every}
              />
              <SelectField
                label="Unit"
                value={every.unit}
                options={UNITS}
                onChange={(value) => {
                  if (every.amount !== undefined) set("every", `${String(every.amount)}${value}`);
                }}
              />
            </div>
          )}
          <Disclosure title="More options">
            <div className="pair">
              <NumberField
                label="Can report late by"
                yamlKey="grace"
                optional
                value={grace.amount}
                placeholder="15"
                min={1}
                onChange={(value) => {
                  set(
                    "grace",
                    value === undefined
                      ? undefined
                      : `${String(value)}${grace.unit === "d" ? "h" : grace.unit}`,
                  );
                }}
                help="15 minutes when left empty."
                {...fields.grace}
              />
              <SelectField
                label="Unit"
                value={grace.unit === "d" ? "h" : grace.unit}
                options={UNITS.slice(0, 2)}
                onChange={(value) => {
                  if (grace.amount !== undefined) set("grace", `${String(grace.amount)}${value}`);
                }}
              />
            </div>
            <div className="pair">
              <NumberField
                label="Missed runs before an incident"
                yamlKey="failuresToOpen"
                placeholder="1"
                value={
                  typeof policy?.failuresToOpen === "number" ? policy.failuresToOpen : undefined
                }
                min={1}
                max={10}
                onChange={(value) => {
                  setPolicy("failuresToOpen", value);
                }}
                {...fields.failures}
              />
              <NumberField
                label="Passes before it recovers"
                yamlKey="successesToRecover"
                placeholder="1"
                value={
                  typeof policy?.successesToRecover === "number"
                    ? policy.successesToRecover
                    : undefined
                }
                min={1}
                max={10}
                onChange={(value) => {
                  setPolicy("successesToRecover", value);
                }}
                {...fields.passes}
              />
            </div>
            <TextField
              label="ID in the file"
              yamlKey="id"
              value={text(heartbeat.id)}
              mono
              maxLength={48}
              onChange={(value) => {
                set("id", value);
              }}
              help="Set from the name. Its reports refer to it."
              {...fields.id}
            />
          </Disclosure>
          <IssueList issues={loose} />
          <div className="cardfoot">
            <button
              type="button"
              className="tbtn danger"
              onClick={() => {
                builder.set([...base], undefined);
                builder.select(null);
              }}
            >
              <Icon name="trash" />
              Remove heartbeat
            </button>
          </div>
        </div>
      ) : null}
    </article>
  );
}

export function HeartbeatsStep({ onHide }: { onHide?: (() => void) | undefined }) {
  const builder = useBuilder();
  const heartbeats = objects(builder.data.heartbeats);
  const open = builder.selection?.kind === "heartbeat" ? builder.selection.heartbeat : null;
  return (
    <PanelFrame
      eyebrow={`${stepNumber("heartbeats")} · optional`}
      title="Heartbeats"
      lead="Scheduled jobs infrared expects to hear from, such as a nightly import. A run that doesn't report in time is missed."
      onHide={onHide}
      footer={<StepFooter step="heartbeats" />}
    >
      {heartbeats.length === 0 ? (
        <p className="empty">No heartbeats. Skip this step if nothing runs on a schedule.</p>
      ) : null}
      <div className="pcards">
        {heartbeats.map((heartbeat, index) => (
          <HeartbeatCard
            key={index}
            heartbeat={heartbeat}
            index={index}
            open={open === index}
            onToggle={() => {
              builder.select(open === index ? null : { kind: "heartbeat", heartbeat: index });
            }}
          />
        ))}
      </div>
      <button
        type="button"
        className="addrow"
        onClick={() => {
          builder.apply(addHeartbeat(builder.data));
          builder.select({ kind: "heartbeat", heartbeat: heartbeats.length });
        }}
      >
        <Icon name="plus" />
        {heartbeats.length === 0 ? "Add a heartbeat" : "Add another heartbeat"}
      </button>
    </PanelFrame>
  );
}
