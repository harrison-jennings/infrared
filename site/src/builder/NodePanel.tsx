/**
 * A node's panel on the Map step: what it is, its name on the map, and only the fields its kind
 * and choices need, each written to topology.yml as it's typed. Remove is always at the foot.
 */
import type { ReactNode } from "react";
import {
  PIPELINE_NAMES,
  PLATFORM_NAMES,
  TOOL_MARKS,
  type DeliveryPipeline,
  type Marketplace,
  type RuntimePlatform,
} from "../../../src/shared/topology.ts";
import { DEFAULT_PROVIDER_MAPPINGS } from "../../../src/shared/providers.ts";
import { KIND_LABELS } from "../../../src/web/topology/parts.tsx";
import type { LogoKey } from "../../../src/web/topology/logos.ts";
import { IssueList, looseIssues, PanelFrame, useField } from "./Frame.tsx";
import {
  edgesOf,
  isObject,
  nodesOf,
  objects,
  projectsOf,
  text,
  type Json,
  type JsonObject,
  type Path,
} from "./draft.ts";
import { issuesFor } from "./issues.ts";
import {
  addReporter,
  choosePlatform,
  chooseReader,
  connect,
  hostOf,
  kindOf,
  monitorOf,
  readerOf,
  readersFor,
  removeNode,
  renameNode,
  setMonitored,
  targetsFor,
  type Reader,
} from "./ops.ts";
import { useBuilder } from "./store.tsx";
import {
  Choices,
  Disclosure,
  Icon,
  Note,
  NumberField,
  Segmented,
  SelectField,
  TextField,
  Toggle,
  TokenField,
} from "./ui.tsx";
import { PIPELINES, PLATFORMS } from "./views.ts";

/**
 * The platforms infrared reads (or soon will), shown as cards. The rest it draws on the map without
 * reading, behind "More".
 */
const READ_PIPELINES: readonly DeliveryPipeline[] = [
  "workers-builds",
  "github-actions",
  "vercel",
  "netlify",
];
/** The tool logos' names, as their makers write them. */
const MARK_NAMES: Partial<Record<(typeof TOOL_MARKS)[number], string>> = {
  circleci: "CircleCI",
  digitalocean: "DigitalOcean",
  fly: "Fly.io",
  gitlab: "GitLab",
};
const READ_PLATFORMS: readonly RuntimePlatform[] = ["cloudflare-workers", "vercel", "netlify"];

const PIPELINE_LOGOS: Record<DeliveryPipeline, LogoKey> = {
  "workers-builds": "cloudflare",
  "github-actions": "actions",
  dataform: "googleCloud",
  vercel: "vercel",
  netlify: "netlify",
  other: "server",
};
const PLATFORM_LOGOS: Record<RuntimePlatform, LogoKey> = {
  "cloudflare-workers": "workers",
  "google-cloud-run": "googleCloud",
  bigquery: "googleCloud",
  vercel: "vercel",
  netlify: "netlify",
  other: "server",
};

const READER_WORDS: Record<Reader, string> = {
  github: "GitHub App",
  cloudflare: "Cloudflare",
  report: "A reporter",
  none: "Nothing",
};

const RELATIONSHIP_WORDS: Record<string, string> = {
  "deploys-through": "Deploys through",
  deploys: "Deploys",
  serves: "Serves",
  "proxies-to": "Calls",
  publishes: "Publishes",
  "writes-to": "Writes data to",
};

const WORKFLOW = /^[A-Za-z0-9._-]{1,100}\.ya?ml$/;

/** The provider status a node gets from its pipeline or platform, unless it lists its own. */
function providerSummary(node: JsonObject): string {
  const own = objects(node.providers);
  const mappings: readonly { provider: string; components: readonly string[] }[] =
    node.providers !== undefined
      ? own.map((one) => ({
          provider: text(one.provider),
          components: Array.isArray(one.components) ? one.components.map(String) : [],
        }))
      : node.kind === "repository"
        ? DEFAULT_PROVIDER_MAPPINGS.repository
        : node.kind === "delivery" && text(node.pipeline) in DEFAULT_PROVIDER_MAPPINGS.pipelines
          ? DEFAULT_PROVIDER_MAPPINGS.pipelines[
              text(node.pipeline) as keyof typeof DEFAULT_PROVIDER_MAPPINGS.pipelines
            ]
          : node.kind === "runtime" && text(node.platform) in DEFAULT_PROVIDER_MAPPINGS.platforms
            ? DEFAULT_PROVIDER_MAPPINGS.platforms[
                text(node.platform) as keyof typeof DEFAULT_PROVIDER_MAPPINGS.platforms
              ]
            : [];
  if (mappings.length === 0) return "None";
  return mappings
    .map((one) => `${providerName(one.provider)}: ${one.components.join(", ")}`)
    .join(" · ");
}

export function providerName(id: string): string {
  const names: Record<string, string> = {
    cloudflare: "Cloudflare",
    github: "GitHub",
    resend: "Resend",
    vercel: "Vercel",
    netlify: "Netlify",
    "google-cloud": "Google Cloud",
    npm: "npm",
  };
  return names[id] ?? id;
}

/** Every place in the file a node's panel has a field for, so its issues show there. */
function fieldPaths(data: JsonObject, node: JsonObject, base: Path): Path[] {
  const own = [
    "label",
    "id",
    "pipeline",
    "platform",
    "marketplace",
    "extension",
    "package",
    "step",
    "source",
    "tool",
  ].map((key) => [...base, key]);
  const source = [
    "connector",
    "reporter",
    "worker",
    "workflow",
    "project",
    "checks",
    "ignore",
    "rebuilds",
  ].map((key) => [...base, "source", key]);
  const tool = ["name", "mark"].map((key) => [...base, "tool", key]);
  const schedules = objects(node.schedules).flatMap((_, at) =>
    ["name", "cron", "timezone"].map((key) => [...base, "schedules", at, key]),
  );
  const m = monitorOf(data, node);
  const monitor =
    m === -1
      ? []
      : [
          ["url"],
          ["label"],
          ["timeoutMs"],
          ["enabled"],
          ["assertion", "selector"],
          ["assertion", "attribute"],
          ["assertion", "equals"],
          ["assertion", "endsWith"],
          ["assertion", "value"],
          ["assertion", "expectedStatus"],
          ["assertion", "maxBytes"],
          ["incidentPolicy", "failuresToOpen"],
          ["incidentPolicy", "successesToRecover"],
          ["public", "name"],
          ["public", "group"],
          ["public", "link"],
        ].map((rest) => ["monitors", m, ...rest]);
  return [...own, ...source, ...tool, ...schedules, ...monitor];
}

function Fields({ children }: { children: ReactNode }) {
  return <div className="fields">{children}</div>;
}

export function NodePanel({ project, index }: { project: number; index: number }) {
  const builder = useBuilder();
  const owner = projectsOf(builder.data)[project];
  const node = nodesOf(owner)[index];
  const kind = kindOf(node);
  if (owner === undefined || node === undefined || kind === null) return null;
  const base: Path = ["projects", project, "nodes", index];
  const set = (path: Path, value: Json | undefined) => {
    builder.set([...base, ...path], value);
  };
  const close = () => {
    builder.select(null);
  };
  const remove = () => {
    builder.apply(removeNode(builder.data, project, index));
    builder.select(null);
  };
  const own = issuesFor(builder.issues, { kind: "node", project, node: index });
  const track = (path: Path) => path;
  const isOnlyNode = nodesOf(owner).length === 1;

  const body = (() => {
    switch (kind) {
      case "repository":
        return <RepositoryFields node={node} base={base} set={set} track={track} owner={owner} />;
      case "delivery":
        return (
          <DeliveryFields
            node={node}
            base={base}
            set={set}
            track={track}
            project={project}
            index={index}
          />
        );
      case "runtime":
        return (
          <RuntimeFields
            node={node}
            base={base}
            set={set}
            track={track}
            project={project}
            index={index}
          />
        );
      case "endpoint":
        return (
          <EndpointFields
            node={node}
            base={base}
            set={set}
            track={track}
            project={project}
            index={index}
          />
        );
      case "listing":
        return <ListingFields node={node} base={base} set={set} track={track} />;
    }
  })();
  const loose = looseIssues(own, fieldPaths(builder.data, node, base)).filter(
    (one) => !one.missing || builder.revealed.has("map"),
  );

  return (
    <PanelFrame
      eyebrow={`${KIND_LABELS[kind]} · ${text(owner.label) || "New project"}`}
      title={text(node.label) || `New ${KIND_LABELS[kind].toLowerCase()}`}
      onClose={close}
      footer={
        <div className="pfoot-row">
          {isOnlyNode ? (
            <span />
          ) : (
            <button type="button" className="tbtn danger" onClick={remove}>
              <Icon name="trash" />
              Remove from map
            </button>
          )}
          <button type="button" className="button button-primary button-sm" onClick={close}>
            Done
          </button>
        </div>
      }
    >
      {loose.length > 0 ? (
        <Note tone="todo">
          <IssueList issues={loose} />
        </Note>
      ) : null}
      {body}
      <Connections project={project} index={index} />
      <Disclosure title="More options">
        <IdField base={base} node={node} project={project} index={index} track={track} />
        {kind === "repository" || kind === "delivery" || kind === "runtime" ? (
          <div className="field">
            <span className="flabel">
              <span>Provider status</span>
              <code className="ykey" aria-hidden="true">
                providers
              </code>
            </span>
            <p className="fvalue">{providerSummary(node)}</p>
            <button
              type="button"
              className="tbtn"
              onClick={() => {
                builder.go("settings");
              }}
            >
              Change in Settings
            </button>
          </div>
        ) : null}
        {kind === "repository" ? (
          <RepositoryMore node={node} base={base} set={set} track={track} />
        ) : null}
        {kind === "delivery" ? (
          <DeliveryMore node={node} base={base} set={set} track={track} />
        ) : null}
      </Disclosure>
    </PanelFrame>
  );
}

interface Part {
  node: JsonObject;
  base: Path;
  set: (path: Path, value: Json | undefined) => void;
  track: (path: Path) => Path;
}

function NameField({
  node,
  base,
  set,
  track,
  placeholder,
  help,
}: Part & { placeholder: string; help?: string }) {
  const state = useField(track([...base, "label"]));
  return (
    <TextField
      label="Name on the map"
      yamlKey="label"
      value={text(node.label)}
      placeholder={placeholder}
      maxLength={80}
      onChange={(value) => {
        set(["label"], value === "" ? undefined : value);
      }}
      help={help ?? "What it does, not the product: Deploy main, not GitHub Actions."}
      {...state}
    />
  );
}

function IdField({
  base,
  node,
  project,
  index,
  track,
}: {
  base: Path;
  node: JsonObject;
  project: number;
  index: number;
  track: (path: Path) => Path;
}) {
  const builder = useBuilder();
  const state = useField(track([...base, "id"]));
  return (
    <TextField
      label="ID in the file"
      yamlKey="id"
      value={text(node.id)}
      mono
      maxLength={48}
      onChange={(value) => {
        builder.apply(renameNode(builder.data, project, index, value));
      }}
      help="Connections and heartbeats refer to it."
      {...state}
    />
  );
}

/** Who reads the node, and what that reader needs. */
function ReaderField({
  node,
  base,
  project,
  index,
  track,
  children,
}: Omit<Part, "set"> & { project: number; index: number; children?: ReactNode }) {
  const builder = useBuilder();
  const readers = readersFor(node);
  const reader = readerOf(node);
  const reporters = objects(builder.data.reporters);
  const reporter = useField(track([...base, "source", "reporter"]));
  const help: Record<Reader, string> = {
    github: "infrared's GitHub App reads its runs.",
    cloudflare: "infrared reads the version it serves from Cloudflare.",
    report: "Something you run sends infrared signed reports of its runs.",
    none: "Shown on the map; nothing reads it.",
  };
  return (
    <>
      <Segmented
        legend="Read by"
        yamlKey="source"
        value={reader}
        options={readers.map((one) => ({ value: one, label: READER_WORDS[one] }))}
        onChange={(value) => {
          builder.apply(chooseReader(builder.data, project, index, value));
        }}
        help={help[reader]}
      />
      {reader === "report" ? (
        <SelectField
          label="Reporter"
          yamlKey="source.reporter"
          value={isObject(node.source) ? text(node.source.reporter) : ""}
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
              const made = addReporter(builder.data, `${text(node.label) || "New"} reporter`);
              builder.apply([
                ...made.edits,
                ...chooseReader(builder.data, project, index, "report", made.id),
              ]);
              return;
            }
            builder.set([...base, "source", "reporter"], value);
          }}
          help="Reporters and their keys are set in Settings."
          {...reporter}
        />
      ) : null}
      {children}
    </>
  );
}

function RepositoryFields({ node, base, set, track, owner }: Part & { owner: JsonObject }) {
  const builder = useBuilder();
  const project = Number(base[1]);
  const index = Number(base[3]);
  const repo = text(owner.repository);
  return (
    <Fields>
      <NameField
        node={node}
        base={base}
        set={set}
        track={track}
        placeholder="site"
        help="Usually the repository's name."
      />
      <div className="field">
        <span className="flabel">
          <span>Repository</span>
          <code className="ykey" aria-hidden="true">
            repository
          </code>
        </span>
        <p className="fvalue mono">{repo === "" ? "Not set yet" : `github.com/${repo}`}</p>
        <button
          type="button"
          className="tbtn"
          onClick={() => {
            builder.select({ kind: "project", project });
            builder.go("projects");
          }}
        >
          Change in Projects
        </button>
      </div>
      <ReaderField node={node} base={base} track={track} project={project} index={index} />
    </Fields>
  );
}

function RepositoryMore({ node, base, set, track }: Part) {
  const source = isObject(node.source) ? node.source : {};
  const github = readerOf(node) === "github";
  const checks = useField(track([...base, "source", "checks"]));
  const ignore = useField(track([...base, "source", "ignore"]));
  const workflowCheck = (value: string) =>
    WORKFLOW.test(value) ? null : "A file name ending in .yml or .yaml. Leave out the folder.";
  return (
    <>
      {github ? (
        <>
          <TokenField
            label="Post-deploy checks"
            yamlKey="source.checks"
            optional
            values={Array.isArray(source.checks) ? source.checks.map(String) : []}
            placeholder="smoke.yml"
            check={workflowCheck}
            onChange={(values) => {
              set(["source", "checks"], values.length === 0 ? undefined : values);
            }}
            help="Workflow files that always count as checks after a deploy. A failing one shows the repository as failing."
            {...checks}
          />
          <TokenField
            label="Workflows to ignore"
            yamlKey="source.ignore"
            optional
            values={Array.isArray(source.ignore) ? source.ignore.map(String) : []}
            placeholder="links.yml"
            check={workflowCheck}
            onChange={(values) => {
              set(["source", "ignore"], values.length === 0 ? undefined : values);
            }}
            help="Workflow files never counted on this node, such as a bot's."
            {...ignore}
          />
        </>
      ) : null}
      <ToolFields
        node={node}
        base={base}
        set={set}
        track={track}
        toggle="Hosted somewhere other than GitHub"
      />
    </>
  );
}

/** A node's tool: what the map names and marks it as, when infrared has no name of its own. */
function ToolFields({ node, base, set, track, toggle }: Part & { toggle?: string }) {
  const tool = isObject(node.tool) ? node.tool : null;
  const name = useField(track([...base, "tool", "name"]));
  const fields = (
    <>
      <TextField
        label="Tool name"
        yamlKey="tool.name"
        value={text(tool?.name)}
        placeholder="GitLab CI"
        maxLength={40}
        onChange={(value) => {
          set(["tool", "name"], value === "" ? undefined : value);
        }}
        help="The name the map shows."
        {...name}
      />
      <SelectField
        label="Logo"
        yamlKey="tool.mark"
        optional
        value={text(tool?.mark) as (typeof TOOL_MARKS)[number] | ""}
        placeholder="Generic icon"
        options={TOOL_MARKS.filter((mark) => mark !== "server").map((mark) => ({
          value: mark,
          label: MARK_NAMES[mark] ?? mark.charAt(0).toUpperCase() + mark.slice(1),
        }))}
        onChange={(value) => {
          set(["tool", "mark"], value === "server" ? undefined : value);
        }}
      />
    </>
  );
  if (toggle === undefined) return fields;
  return (
    <>
      <Toggle
        label={toggle}
        yamlKey="tool"
        checked={tool !== null}
        onChange={(on) => {
          set(["tool"], on ? { name: "" } : undefined);
          // GitHub can't read a repository hosted somewhere else.
          if (on && readerOf(node) === "github") set(["source"], undefined);
        }}
      />
      {tool === null ? null : fields}
    </>
  );
}

function DeliveryFields({
  node,
  base,
  set,
  track,
  project,
  index,
}: Part & { project: number; index: number }) {
  const builder = useBuilder();
  const pipeline = useField(track([...base, "pipeline"]));
  const worker = useField(track([...base, "source", "worker"]));
  const workflow = useField(track([...base, "source", "workflow"]));
  const vercelProject = useField(track([...base, "source", "project"]));
  const source = isObject(node.source) ? node.source : {};
  const value = text(node.pipeline) as DeliveryPipeline | "";
  return (
    <Fields>
      <Choices
        legend="How does it deploy?"
        value={value}
        options={READ_PIPELINES.map((one) => ({
          value: one,
          label: PIPELINE_NAMES[one],
          logo: PIPELINE_LOGOS[one],
        }))}
        more={[
          ...PIPELINES.filter((one) => one !== "other" && !READ_PIPELINES.includes(one)).map(
            (one) => ({
              value: one,
              label: PIPELINE_NAMES[one],
              logo: PIPELINE_LOGOS[one],
              detail: "Shown on the map",
            }),
          ),
          { value: "other", label: "Something else", logo: "server", detail: "Name it" },
        ]}
        onChange={(next) => {
          builder.apply(choosePlatform(builder.data, project, index, "pipeline", next));
        }}
        {...pipeline}
      />
      {value === "" ? null : (
        <>
          <NameField node={node} base={base} set={set} track={track} placeholder="Deploy main" />
          {value === "other" ? (
            <ToolFields node={node} base={base} set={set} track={track} />
          ) : null}
          <ReaderField node={node} base={base} track={track} project={project} index={index}>
            {readerOf(node) === "github" && value === "workers-builds" ? (
              <TextField
                label="Worker's name"
                yamlKey="source.worker"
                value={text(source.worker)}
                placeholder="example-site"
                mono
                maxLength={63}
                onChange={(next) => {
                  set(["source", "worker"], next === "" ? undefined : next);
                }}
                help="The name after Workers Builds: in its GitHub check runs."
                {...worker}
              />
            ) : null}
            {readerOf(node) === "github" && value === "github-actions" ? (
              <TextField
                label="Workflow file"
                yamlKey="source.workflow"
                prefix=".github/workflows/"
                value={text(source.workflow)}
                placeholder="deploy.yml"
                mono
                maxLength={105}
                onChange={(next) => {
                  set(["source", "workflow"], next === "" ? undefined : next);
                }}
                onCommit={(next) => {
                  const tidy = next.trim().replace(/^\.?\/?(?:\.github\/workflows\/)?/, "");
                  if (tidy !== next) set(["source", "workflow"], tidy === "" ? undefined : tidy);
                }}
                {...workflow}
              />
            ) : null}
            {readerOf(node) === "github" && value === "vercel" ? (
              <TextField
                label="Vercel project"
                yamlKey="source.project"
                value={text(source.project)}
                placeholder="example-site"
                mono
                maxLength={100}
                onChange={(next) => {
                  set(["source", "project"], next === "" ? undefined : next);
                }}
                help="Only needed with several Vercel projects in this repository."
                {...vercelProject}
              />
            ) : null}
            {value === "netlify" ? (
              <p className="fhelp">
                infrared doesn't read Netlify deploys yet. A reporter can send them.
              </p>
            ) : null}
          </ReaderField>
        </>
      )}
    </Fields>
  );
}

function DeliveryMore({ node, base, set, track }: Part) {
  const schedules = objects(node.schedules);
  const github = readerOf(node) === "github";
  return (
    <>
      {github ? (
        <Toggle
          label="Also rebuilds without a new commit"
          yamlKey="source.rebuilds"
          help="Such as through a deploy hook. A deploy with no commit then counts as a rebuild of the newest one."
          checked={isObject(node.source) && node.source.rebuilds === true}
          onChange={(on) => {
            set(["source", "rebuilds"], on ? true : undefined);
          }}
        />
      ) : null}
      <div className="field">
        <span className="flabel">
          <span>
            Schedules <span className="opt">optional</span>
          </span>
          <code className="ykey" aria-hidden="true">
            schedules
          </code>
        </span>
        <p className="fhelp">Shown beneath it. Nothing checks it ran: use a heartbeat for that.</p>
        {schedules.map((schedule, at) => (
          <ScheduleRow
            key={at}
            schedule={schedule}
            path={[...base, "schedules", at]}

            track={track}
            onRemove={() => {
              set(["schedules", at], undefined);
            }}
          />
        ))}
        {schedules.length < 6 ? (
          <button
            type="button"
            className="addrow small"
            onClick={() => {
              set(["schedules", schedules.length], { name: "", cron: "0 3 * * *" });
            }}
          >
            <Icon name="plus" />
            Add a schedule
          </button>
        ) : null}
      </div>
    </>
  );
}

function ScheduleRow({
  schedule,
  path,
  track,
  onRemove,
}: {
  schedule: JsonObject;
  path: Path;
  track: Part["track"];
  onRemove: () => void;
}) {
  const builder = useBuilder();
  const name = useField(track([...path, "name"]));
  const cron = useField(track([...path, "cron"]));
  const timezone = useField(track([...path, "timezone"]));
  return (
    <div className="subcard">
      <TextField
        label="What it does"
        yamlKey="name"
        value={text(schedule.name)}
        placeholder="Rebuild the sitemap"
        maxLength={80}
        onChange={(value) => {
          builder.set([...path, "name"], value);
        }}
        {...name}
      />
      <TextField
        label="Schedule"
        yamlKey="cron"
        value={text(schedule.cron)}
        placeholder="0 3 * * *"
        mono
        maxLength={100}
        onChange={(value) => {
          builder.set([...path, "cron"], value);
        }}
        help="Five fields: minute, hour, day of month, month, day of week."
        {...cron}
      />
      <TextField
        label="Time zone"
        yamlKey="timezone"
        optional
        value={text(schedule.timezone)}
        placeholder="UTC"
        maxLength={64}
        onChange={(value) => {
          builder.set([...path, "timezone"], value === "" ? undefined : value);
        }}
        {...timezone}
      />
      <button type="button" className="tbtn danger" onClick={onRemove}>
        <Icon name="trash" />
        Remove
      </button>
    </div>
  );
}

function RuntimeFields({
  node,
  base,
  set,
  track,
  project,
  index,
}: Part & { project: number; index: number }) {
  const builder = useBuilder();
  const platform = useField(track([...base, "platform"]));
  const worker = useField(track([...base, "source", "worker"]));
  const source = isObject(node.source) ? node.source : {};
  const value = text(node.platform) as RuntimePlatform | "";
  const account = isObject(builder.data.cloudflare) ? text(builder.data.cloudflare.accountId) : "";
  return (
    <Fields>
      <Choices
        legend="Where does it run?"
        value={value}
        options={READ_PLATFORMS.map((one) => ({
          value: one,
          label: PLATFORM_NAMES[one],
          logo: PLATFORM_LOGOS[one],
        }))}
        more={[
          ...PLATFORMS.filter((one) => one !== "other" && !READ_PLATFORMS.includes(one)).map(
            (one) => ({
              value: one,
              label: PLATFORM_NAMES[one],
              logo: PLATFORM_LOGOS[one],
              detail: "Shown on the map",
            }),
          ),
          { value: "other", label: "Something else", logo: "server", detail: "Name it" },
        ]}
        onChange={(next) => {
          builder.apply(choosePlatform(builder.data, project, index, "platform", next));
        }}
        {...platform}
      />
      {value === "" ? null : (
        <>
          <NameField
            node={node}
            base={base}
            set={set}
            track={track}
            placeholder="example-site"
            help="Its name on the map, such as the Worker's."
          />
          {value === "other" ? (
            <ToolFields node={node} base={base} set={set} track={track} />
          ) : null}
          <ReaderField node={node} base={base} track={track} project={project} index={index}>
            {readerOf(node) === "cloudflare" ? (
              <>
                <TextField
                  label="Worker's name"
                  yamlKey="source.worker"
                  value={text(source.worker)}
                  placeholder="example-site"
                  mono
                  maxLength={63}
                  onChange={(next) => {
                    set(["source", "worker"], next === "" ? undefined : next);
                  }}
                  help="As Cloudflare names it. Its bindings, deployments and cron triggers are read from Cloudflare."
                  {...worker}
                />
                {account === "" ? (
                  <Note
                    tone="todo"
                    action={
                      <button
                        type="button"
                        className="tbtn"
                        onClick={() => {
                          builder.go("settings");
                        }}
                      >
                        Add it in Settings
                      </button>
                    }
                  >
                    Needs your Cloudflare account ID.
                  </Note>
                ) : null}
              </>
            ) : null}
          </ReaderField>
        </>
      )}
    </Fields>
  );
}

const ASSERTIONS = [
  { value: "status", label: "Any 2xx" },
  { value: "html", label: "An element" },
  { value: "exact", label: "Exact body" },
] as const;

function EndpointFields({
  node,
  base,
  set,
  track,
  project,
  index,
}: Part & { project: number; index: number }) {
  const builder = useBuilder();
  const monitorIndex = monitorOf(builder.data, node);
  const monitor = objects(builder.data.monitors)[monitorIndex];
  const monitored = monitor !== undefined;
  const m = ["monitors", monitorIndex] as const;
  const url = useField(track([...m, "url"]));
  const label = useField(track([...m, "label"]));
  const setMonitor = (path: Path, value: Json | undefined) => {
    builder.set([...m, ...path], value);
  };
  const address = text(monitor?.url).replace(/^https:\/\//, "");
  return (
    <Fields>
      <NameField
        node={node}
        base={base}
        set={set}
        track={track}
        placeholder="example.com"
        help="Usually its host, such as example.com."
      />
      <Toggle
        label="Check it every minute"
        help="A monitor checks the address and alerts when it's down."
        checked={monitored}
        onChange={(on) => {
          builder.apply(setMonitored(builder.data, project, index, on));
        }}
      />
      {monitor === undefined ? null : (
        <>
          <TextField
            label="Address"
            yamlKey="url"
            prefix="https://"
            value={address}
            placeholder="example.com/"
            mono
            maxLength={2040}
            inputMode="url"
            onChange={(value) => {
              setMonitor(
                ["url"],
                value === "" ? undefined : `https://${value.replace(/^https?:\/\//, "")}`,
              );
            }}
            onCommit={(value) => {
              const raw = value.trim().replace(/^https?:\/\//, "");
              if (raw === "") return;
              let tidy = `https://${raw}`;
              try {
                tidy = new URL(tidy).href;
              } catch {
                // Left as typed: its issue says why.
              }
              setMonitor(["url"], tidy);
              if (text(node.label) === "" && hostOf(tidy) !== "") set(["label"], hostOf(tidy));
            }}
            help="No query string or #fragment."
            {...url}
          />
          <TextField
            label="Name in alerts"
            yamlKey="monitors[].label"
            value={text(monitor.label)}
            maxLength={80}
            onChange={(value) => {
              setMonitor(["label"], value === "" ? undefined : value);
            }}
            {...label}
          />
          <MonitorOptions monitor={monitor} path={[...m]} track={track} />
        </>
      )}
    </Fields>
  );
}

function MonitorOptions({
  monitor,
  path,
  track,
}: {
  monitor: JsonObject;
  path: Path;
  track: Part["track"];
}) {
  const builder = useBuilder();
  const set = (sub: Path, value: Json | undefined) => {
    builder.set([...path, ...sub], value);
  };
  const assertion = isObject(monitor.assertion) ? monitor.assertion : { type: "status" };
  const type = text(assertion.type) || "status";
  const policy = isObject(monitor.incidentPolicy) ? monitor.incidentPolicy : null;
  const pub = isObject(monitor.public) ? monitor.public : null;
  const selector = useField(track([...path, "assertion", "selector"]));
  const attribute = useField(track([...path, "assertion", "attribute"]));
  const compare =
    text(assertion.endsWith) !== "" && assertion.equals === undefined ? "endsWith" : "equals";
  const expected = useField(track([...path, "assertion", compare]));
  const body = useField(track([...path, "assertion", "value"]));
  const status = useField(track([...path, "assertion", "expectedStatus"]));
  const bytes = useField(track([...path, "assertion", "maxBytes"]));
  const timeout = useField(track([...path, "timeoutMs"]));
  const pubName = useField(track([...path, "public", "name"]));
  const pubGroup = useField(track([...path, "public", "group"]));
  const pubLink = useField(track([...path, "public", "link"]));
  const failures = useField(track([...path, "incidentPolicy", "failuresToOpen"]));
  const passes = useField(track([...path, "incidentPolicy", "successesToRecover"]));
  const setPolicy = (key: "failuresToOpen" | "successesToRecover", value: number | undefined) => {
    const next = { failuresToOpen: 2, successesToRecover: 2, ...(policy ?? {}), [key]: value ?? 2 };
    set(
      ["incidentPolicy"],
      next.failuresToOpen === 2 && next.successesToRecover === 2 ? undefined : next,
    );
  };
  return (
    <>
      <Disclosure
        title="How it's checked"
        summary={ASSERTIONS.find((one) => one.value === type)?.label}
      >
        <Segmented
          legend="Passes when it returns"
          yamlKey="assertion"
          value={type as (typeof ASSERTIONS)[number]["value"]}
          options={ASSERTIONS}
          onChange={(value) => {
            set(
              ["assertion"],
              value === "status"
                ? undefined
                : value === "html"
                  ? { type: "html", selector: "", equals: "", maxBytes: 65536 }
                  : { type: "exact", value: "", expectedStatus: 200, maxBytes: 1024 },
            );
          }}
          help={
            type === "status"
              ? "Any 2xx status. The body isn't read."
              : type === "html"
                ? "A 2xx status, and an element on the page with the text or attribute you expect."
                : "Exactly this status code and this whole body, such as a health check's."
          }
        />
        {type === "html" ? (
          <>
            <TextField
              label="Element"
              yamlKey="selector"
              value={text(assertion.selector)}
              placeholder="meta[name=version]"
              mono
              maxLength={200}
              onChange={(value) => {
                set(["assertion", "selector"], value);
              }}
              help="A CSS selector. The first match is compared."
              {...selector}
            />
            <TextField
              label="Attribute"
              yamlKey="attribute"
              optional
              value={text(assertion.attribute)}
              placeholder="content"
              mono
              maxLength={64}
              onChange={(value) => {
                set(["assertion", "attribute"], value === "" ? undefined : value);
              }}
              help="Leave empty to compare its text."
              {...attribute}
            />
            <Segmented
              legend="Its value"
              value={compare}
              options={[
                { value: "equals", label: "Equals" },
                { value: "endsWith", label: "Ends with" },
              ]}
              onChange={(value) => {
                const current = text(assertion[compare]);
                builder.apply([
                  { path: [...path, "assertion", compare], value: undefined },
                  { path: [...path, "assertion", value], value: current },
                ]);
              }}
            />
            <TextField
              label={compare === "equals" ? "Equals" : "Ends with"}
              yamlKey={compare}
              value={text(assertion[compare])}
              maxLength={256}
              onChange={(value) => {
                set(["assertion", compare], value);
              }}
              {...expected}
            />
          </>
        ) : null}
        {type === "exact" ? (
          <>
            <TextField
              label="Whole body"
              yamlKey="value"
              value={text(assertion.value)}
              placeholder="ok"
              mono
              maxLength={256}
              onChange={(value) => {
                set(["assertion", "value"], value);
              }}
              {...body}
            />
            <NumberField
              label="Status code"
              yamlKey="expectedStatus"
              value={
                typeof assertion.expectedStatus === "number" ? assertion.expectedStatus : undefined
              }
              min={100}
              max={599}
              onChange={(value) => {
                set(["assertion", "expectedStatus"], value);
              }}
              {...status}
            />
          </>
        ) : null}
        {type === "status" ? null : (
          <NumberField
            label="Bytes read"
            yamlKey="maxBytes"
            value={typeof assertion.maxBytes === "number" ? assertion.maxBytes : undefined}
            min={1}
            max={65536}
            onChange={(value) => {
              set(["assertion", "maxBytes"], value);
            }}
            help="The rest of the body is never read. Up to 65,536."
            {...bytes}
          />
        )}
        <NumberField
          label="Timeout"
          yamlKey="timeoutMs"
          optional
          suffix="ms"
          placeholder="10000"
          value={typeof monitor.timeoutMs === "number" ? monitor.timeoutMs : undefined}
          min={1000}
          max={10000}
          onChange={(value) => {
            set(["timeoutMs"], value);
          }}
          help="From 1,000 to 10,000."
          {...timeout}
        />
        <div className="pair">
          <NumberField
            label="Failures before an incident"
            yamlKey="failuresToOpen"
            placeholder="2"
            value={typeof policy?.failuresToOpen === "number" ? policy.failuresToOpen : undefined}
            min={1}
            max={10}
            onChange={(value) => {
              setPolicy("failuresToOpen", value);
            }}
            {...failures}
          />
          <NumberField
            label="Passes before it recovers"
            yamlKey="successesToRecover"
            placeholder="2"
            value={
              typeof policy?.successesToRecover === "number" ? policy.successesToRecover : undefined
            }
            min={1}
            max={10}
            onChange={(value) => {
              setPolicy("successesToRecover", value);
            }}
            {...passes}
          />
        </div>
        <Toggle
          label="Pause checks"
          yamlKey="enabled"
          help="Keeps the monitor in the file without checking it."
          checked={monitor.enabled === false}
          onChange={(on) => {
            set(["enabled"], on ? false : undefined);
          }}
        />
      </Disclosure>
      <Disclosure title="Public status page" summary={pub === null ? "Not shown" : "Shown"}>
        <Toggle
          label="Show it on the public status page"
          yamlKey="public"
          help="Under a public name. The address itself is never shown."
          checked={pub !== null}
          onChange={(on) => {
            set(["public"], on ? { name: text(monitor.label) || "Website" } : undefined);
          }}
        />
        {pub === null ? null : (
          <>
            <TextField
              label="Public name"
              yamlKey="public.name"
              value={text(pub.name)}
              placeholder="Website"
              maxLength={80}
              onChange={(value) => {
                set(["public", "name"], value);
              }}
              {...pubName}
            />
            <TextField
              label="Group"
              yamlKey="public.group"
              optional
              value={text(pub.group)}
              placeholder="Websites"
              maxLength={80}
              onChange={(value) => {
                set(["public", "group"], value === "" ? undefined : value);
              }}
              {...pubGroup}
            />
            <TextField
              label="Name links to"
              yamlKey="public.link"
              optional
              prefix="https://"
              value={text(pub.link).replace(/^https:\/\//, "")}
              placeholder="example.com/"
              mono
              onChange={(value) => {
                set(["public", "link"], value === "" ? undefined : `https://${value}`);
              }}
              {...pubLink}
            />
          </>
        )}
      </Disclosure>
    </>
  );
}

function ListingFields({ node, base, set, track }: Part) {
  const marketplace = useField(track([...base, "marketplace"]));
  const npm = node.marketplace === "npm";
  // An extension listing names its extension; an npm one, its package.
  const key = npm ? "package" : "extension";
  const name = useField(track([...base, key]));
  const step = useField(track([...base, "step"]));
  return (
    <Fields>
      <Choices
        legend="Which marketplace?"
        columns={3}
        value={text(node.marketplace) as Marketplace | ""}
        options={[
          { value: "vscode-marketplace", label: "VS Code Marketplace", logo: "vscode" },
          { value: "open-vsx", label: "Open VSX", logo: "openVsx" },
          { value: "npm", label: "npm", logo: "npm" },
        ]}
        onChange={(value) => {
          // Moving between an extension and a package keeps neither name.
          if ((value === "npm") !== npm) {
            const old = text(node[key]);
            set([key], undefined);
            if (old !== "" && text(node.label) === old) set(["label"], undefined);
          }
          set(["marketplace"], value);
        }}
        {...marketplace}
      />
      <TextField
        key={key}
        label={npm ? "Package name" : "Extension ID"}
        yamlKey={key}
        value={text(node[key])}
        placeholder={npm ? "@scope/name" : "publisher.name"}
        mono
        maxLength={npm ? 214 : 127}
        onChange={(value) => {
          set([key], value === "" ? undefined : value);
          if (text(node.label) === "" || text(node.label) === text(node[key]))
            set(["label"], value === "" ? undefined : value);
        }}
        help={
          npm
            ? "As in its npm address, with its scope if it has one. Its live version is read with no credentials."
            : "Publisher and name, as in its marketplace address. Its live version is read with no credentials."
        }
        {...name}
      />
      <NameField
        node={node}
        base={base}
        set={set}
        track={track}
        placeholder={npm ? "@scope/name" : "publisher.name"}
        help={npm ? "Usually its package name." : "Usually its extension ID."}
      />
      <TextField
        label="Publishing step"
        yamlKey="step"
        optional
        value={text(node.step)}
        placeholder={npm ? "Publish to npm" : "publish to Open VSX"}
        maxLength={200}
        onChange={(value) => {
          set(["step"], value === "" ? undefined : value);
        }}
        help="The job that publishes it, as its run names it, or the step if the run has one job."
        {...step}
      />
    </Fields>
  );
}

/** A node's connections: what it leads to and from, and connecting it to another node. */
function Connections({ project, index }: { project: number; index: number }) {
  const builder = useBuilder();
  const owner = projectsOf(builder.data)[project];
  const nodes = nodesOf(owner);
  const node = nodes[index];
  const id = text(node?.id);
  const edges = edgesOf(owner)
    .map((edge, at) => ({ edge, at }))
    .filter(({ edge }) => text(edge.from) === id || text(edge.to) === id);
  const targets = targetsFor(builder.data, project, index);
  const name = (nodeId: string) => {
    const other = nodes.find((one) => text(one.id) === nodeId);
    const kind = kindOf(other);
    return `${text(other?.label) || nodeId}${kind === null ? "" : ` (${KIND_LABELS[kind].toLowerCase()})`}`;
  };
  return (
    <Disclosure title="Connections" summary={String(edges.length)}>
      {edges.length === 0 ? <p className="fhelp">Not connected to anything yet.</p> : null}
      <ul className="edgelist">
        {edges.map(({ edge, at }) => {
          const outgoing = text(edge.from) === id;
          return (
            <li key={at}>
              <span>
                {outgoing ? (
                  <>
                    {RELATIONSHIP_WORDS[text(edge.relationship)] ?? text(edge.relationship)}{" "}
                    <b>{name(text(edge.to))}</b>
                  </>
                ) : (
                  <>
                    From <b>{name(text(edge.from))}</b>
                  </>
                )}
              </span>
              <button
                type="button"
                className="iconbtn small"
                aria-label="Remove this connection"
                onClick={() => {
                  builder.set(["projects", project, "edges", at], undefined);
                }}
              >
                <Icon name="close" />
              </button>
            </li>
          );
        })}
      </ul>
      {targets.length === 0 ? null : (
        <SelectField
          label="Connect it to"
          value=""
          placeholder="Choose a node"
          options={targets.flatMap((target) =>
            target.relationships.map((relationship) => ({
              value: `${text(target.node.id)}|${relationship}`,
              label: `${RELATIONSHIP_WORDS[relationship] ?? relationship} ${name(text(target.node.id))}`,
            })),
          )}
          onChange={(value) => {
            const [to = "", relationship] = value.split("|");
            builder.apply(connect(builder.data, project, id, to, relationship as never));
          }}
        />
      )}
    </Disclosure>
  );
}
