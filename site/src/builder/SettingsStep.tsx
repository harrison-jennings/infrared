/**
 * Step 4: what the whole topology shares. The Cloudflare account, the reporters and their keys,
 * provider status for every node in one place, the public status page, domains, what's kept, the
 * alert emails' time zone and the limits.
 */
import { useState, type ReactNode } from "react";
import type { TopologyNodeView } from "../../../src/shared/api.ts";
import { KIND_LABELS, logoFor, platformOf } from "../../../src/web/topology/parts.tsx";
import {
  BUILT_IN_PROVIDER_IDS,
  DEFAULT_PROVIDER_MAPPINGS,
  INFRARED_DEPENDENCIES,
} from "../../../src/shared/providers.ts";
import { IssueList, looseIssues, PanelFrame, StepFooter, stepNumber, useField } from "./Frame.tsx";
import {
  isObject,
  nodesOf,
  objects,
  projectsOf,
  text,
  uniqueId,
  type Json,
  type JsonObject,
  type Path,
} from "./draft.ts";
import { issuesFor, type Section } from "./issues.ts";
import { hostOf, renameReporter } from "./ops.ts";
import { providerName } from "./NodePanel.tsx";
import { useBuilder } from "./store.tsx";
import { nodeKey } from "./views.ts";
import {
  Icon,
  Mark,
  NumberField,
  Segmented,
  SelectField,
  TextField,
  Toggle,
  TokenField,
  Disclosure,
} from "./ui.tsx";

/** The IANA time zones this browser knows, UTC first, for the time zone pickers. */
const TIME_ZONES: readonly string[] = [
  "UTC",
  ...Intl.supportedValuesOf("timeZone").filter((zone) => zone !== "UTC"),
];

function Group({
  id,
  title,
  lead,
  children,
  issues,
}: {
  id: Section;
  title: string;
  lead?: ReactNode;
  children: ReactNode;
  issues?: ReactNode;
}) {
  return (
    <section className="sgroup" id={`settings-${id}`} aria-labelledby={`settings-${id}-title`}>
      <h3 id={`settings-${id}-title`}>{title}</h3>
      {lead === undefined ? null : <p className="fhelp">{lead}</p>}
      {children}
      {issues}
    </section>
  );
}

/** The issues in a section the fields above don't show. */
function SectionIssues({ section, paths }: { section: Section; paths: Path[] }) {
  const builder = useBuilder();
  const loose = looseIssues(issuesFor(builder.issues, { kind: "settings", section }), paths).filter(
    (one) => !one.missing || builder.revealed.has("settings"),
  );
  return <IssueList issues={loose} />;
}

function needsAccount(data: JsonObject): boolean {
  return projectsOf(data).some((project) =>
    nodesOf(project).some(
      (node) =>
        node.kind === "runtime" && isObject(node.source) && node.source.connector === "cloudflare",
    ),
  );
}

function CloudflareGroup() {
  const builder = useBuilder();
  const cloudflare = isObject(builder.data.cloudflare) ? builder.data.cloudflare : {};
  const account = useField(["cloudflare", "accountId"]);
  const workersDev = useField(["cloudflare", "workersDev"]);
  const needed = needsAccount(builder.data);
  const set = (key: string, value: string) => {
    const next = withoutEmpty({ ...cloudflare, [key]: value === "" ? undefined : value });
    builder.set(["cloudflare"], Object.keys(next).length === 0 ? undefined : next);
  };
  const missing = needed && text(cloudflare.accountId) === "";
  return (
    <Group
      id="cloudflare"
      title="Cloudflare account"
      lead={
        needed
          ? "infrared reads your Workers from this account."
          : "Needed once infrared reads a runtime from Cloudflare."
      }
      issues={
        <SectionIssues
          section="cloudflare"
          paths={[
            ["cloudflare", "accountId"],
            ["cloudflare", "workersDev"],
          ]}
        />
      }
    >
      <TextField
        label="Account ID"
        yamlKey="cloudflare.accountId"
        value={text(cloudflare.accountId)}
        placeholder="32 characters, 0–9 and a–f"
        mono
        maxLength={32}
        counter={32}
        optional={!needed}
        onChange={(value) => {
          set("accountId", value.toLowerCase().replace(/\s/g, ""));
        }}
        help={
          <>
            On your Cloudflare dashboard's account home, under Account details. An identifier, not a
            credential.
            {missing ? <strong className="needed"> Needed to read your Workers.</strong> : null}
          </>
        }
        {...account}
      />
      <TextField
        label="workers.dev subdomain"
        yamlKey="cloudflare.workersDev"
        optional
        value={text(cloudflare.workersDev)}
        placeholder="example"
        suffix=".workers.dev"
        align="end"
        mono
        maxLength={63}
        onChange={(value) => {
          set("workersDev", value.toLowerCase().replace(/\.workers\.dev$/, ""));
        }}
        help="Gives a pull request's preview address when GitHub records none."
        {...workersDev}
      />
    </Group>
  );
}

function ReportersGroup() {
  const builder = useBuilder();
  const reporters = objects(builder.data.reporters);
  return (
    <Group
      id="reporters"
      title="Reporters"
      lead="What sends infrared signed reports, such as a CI job or a scheduled job. Each one's key is a Worker secret, never in the file."
      issues={
        <SectionIssues
          section="reporters"
          paths={reporters.flatMap((_, at) => [
            ["reporters", at, "label"],
            ["reporters", at, "id"],
            ["reporters", at, "dailyCap"],
          ])}
        />
      }
    >
      {reporters.length === 0 ? <p className="empty small">No reporters.</p> : null}
      {reporters.map((reporter, at) => (
        <ReporterRow key={at} reporter={reporter} index={at} />
      ))}
      <button
        type="button"
        className="addrow small"
        onClick={() => {
          const id = uniqueId(
            `reporter-${String(reporters.length + 1)}`,
            new Set(reporters.map((one) => text(one.id))),
          );
          builder.set(["reporters", reporters.length], { id, label: "" });
        }}
      >
        <Icon name="plus" />
        Add a reporter
      </button>
    </Group>
  );
}

function ReporterRow({ reporter, index }: { reporter: JsonObject; index: number }) {
  const builder = useBuilder();
  const base = ["reporters", index] as const;
  const label = useField([...base, "label"]);
  const id = useField([...base, "id"]);
  const cap = useField([...base, "dailyCap"]);
  const secret = `REPORT_KEY_${text(reporter.id).toUpperCase().replaceAll("-", "_")}`;
  return (
    <div className="subcard">
      <TextField
        label="Name"
        yamlKey="label"
        value={text(reporter.label)}
        placeholder="Nightly import"
        maxLength={80}
        onChange={(value) => {
          builder.set([...base, "label"], value);
        }}
        {...label}
      />
      <div className="pair">
        <TextField
          label="ID in the file"
          yamlKey="id"
          value={text(reporter.id)}
          mono
          maxLength={32}
          onChange={(value) => {
            builder.apply(renameReporter(builder.data, index, value));
          }}
          {...id}
        />
        <NumberField
          label="Most reports a day"
          yamlKey="dailyCap"
          optional
          placeholder="1000"
          value={typeof reporter.dailyCap === "number" ? reporter.dailyCap : undefined}
          min={1}
          max={10000}
          onChange={(value) => {
            builder.set([...base, "dailyCap"], value);
          }}
          {...cap}
        />
      </div>
      <p className="fhelp">
        Its key is the Worker secret <code>{secret}</code>.
      </p>
      <button
        type="button"
        className="tbtn danger"
        onClick={() => {
          builder.set([...base], undefined);
        }}
      >
        <Icon name="trash" />
        Remove
      </button>
    </div>
  );
}

/** An object without the keys whose values were cleared. */
function withoutEmpty(object: Record<string, Json | undefined>): JsonObject {
  return Object.fromEntries(
    Object.entries(object).filter((entry): entry is [string, Json] => entry[1] !== undefined),
  );
}

interface Mapping {
  provider: string;
  components: string[];
  regions: string[];
}

/** What a node depends on: its own providers, or its platform's defaults. */
function mappingsOf(node: JsonObject): Mapping[] {
  if (Array.isArray(node.providers)) {
    return objects(node.providers).map((one) => ({
      provider: text(one.provider),
      components: Array.isArray(one.components) ? one.components.map(String) : [],
      regions: Array.isArray(one.regions) ? one.regions.map(String) : [],
    }));
  }
  const defaults =
    node.kind === "repository"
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
  return defaults.map((one) => ({
    provider: one.provider,
    components: [...one.components],
    regions: [],
  }));
}

/** A node's providers written out, without empty mappings and without regions it doesn't have. */
function written(mappings: readonly Mapping[]): Json {
  return mappings
    .filter((one) => one.components.length > 0)
    .map((one) => {
      const out: JsonObject = { provider: one.provider, components: one.components };
      if (one.regions.length > 0) out.regions = one.regions;
      return out;
    });
}

/** Services each provider's status page lists that infrared knows of. */
function knownServices(provider: string): string[] {
  const all = [
    ...DEFAULT_PROVIDER_MAPPINGS.repository,
    ...Object.values(DEFAULT_PROVIDER_MAPPINGS.pipelines).flat(),
    ...Object.values(DEFAULT_PROVIDER_MAPPINGS.platforms).flat(),
    ...INFRARED_DEPENDENCIES,
  ]
    .filter((one) => one.provider === provider)
    .flatMap((one) => one.components);
  return [...new Set(all)].sort();
}

/** A node in Settings: its name, and what tells it apart from any other node of the same name. */
interface NodeRow {
  node: JsonObject;
  p: number;
  n: number;
  view: TopologyNodeView | undefined;
  /** Kind and platform, and the node's ID when another node has its name. */
  detail: string;
}

function ProvidersGroup() {
  const builder = useBuilder();
  const views = new Map(
    builder.model.projects.flatMap((project) => project.nodes).map((view) => [view.id, view]),
  );
  const all = projectsOf(builder.data).flatMap((project, p) =>
    nodesOf(project)
      .map((node, n) => ({ node, p, n }))
      .filter(({ node }) => ["repository", "delivery", "runtime"].includes(text(node.kind))),
  );
  const nameOf = (node: JsonObject) => text(node.label) || text(node.id);
  const names = new Map<string, number>();
  for (const { node } of all) names.set(nameOf(node), (names.get(nameOf(node)) ?? 0) + 1);
  const rows = (p: number): NodeRow[] =>
    all
      .filter((one) => one.p === p)
      .map(({ node, n }) => {
        const view = views.get(nodeKey({ project: p, node: n }));
        const kind = KIND_LABELS[text(node.kind) as keyof typeof KIND_LABELS];
        const parts = [kind, view === undefined ? "" : platformOf(view)];
        if ((names.get(nameOf(node)) ?? 0) > 1) parts.push(`ID ${text(node.id)}`);
        return { node, p, n, view, detail: parts.filter((one) => one !== "").join(" · ") };
      });
  const providers = isObject(builder.data.providers) ? builder.data.providers : {};
  const declared = Object.entries(providers).filter(
    ([id]) => id !== "cloudflare" && id !== "vercel",
  );
  const providerLabel = (id: string) =>
    declared.some(([one]) => one === id)
      ? text((providers[id] as JsonObject | undefined)?.name) || id
      : providerName(id);
  const setMappings = (p: number, n: number, mappings: Mapping[]) => {
    builder.set(["projects", p, "nodes", n, "providers"], written(mappings));
  };
  const [adding, setAdding] = useState<{ key: string; provider: string; service: string } | null>(
    null,
  );
  // A provider declared before infrared built it in appears once.
  const providerIds = [...new Set([...BUILT_IN_PROVIDER_IDS, ...declared.map(([id]) => id)])];
  return (
    <Group
      id="providers"
      title="Provider status"
      lead="The services on providers' status pages each node depends on. A provider's incident shows on the nodes that use it."
      issues={<SectionIssues section="providers" paths={[]} />}
    >
      {all.length === 0 ? (
        <p className="empty small">No nodes that depend on a provider yet.</p>
      ) : null}
      {projectsOf(builder.data).map((project, p) =>
        rows(p).length === 0 ? null : (
          <div key={p} className="provider">
            {projectsOf(builder.data).length > 1 ? (
              <h4>{text(project.label) || text(project.id)}</h4>
            ) : null}
            <ul className="pdeps">
              {rows(p).map(({ node, n, view, detail }) => {
                const key = `${String(p)}-${String(n)}`;
                const mappings = mappingsOf(node);
                const google = mappings.find((one) => one.provider === "google-cloud");
                const name = nameOf(node);
                const addService = () => {
                  const service = adding?.service.trim() ?? "";
                  if (adding === null || service === "") return;
                  const next = mappings.map((one) => ({ ...one, components: [...one.components] }));
                  const existing = next.find((one) => one.provider === adding.provider);
                  if (existing === undefined)
                    next.push({ provider: adding.provider, components: [service], regions: [] });
                  else if (!existing.components.includes(service))
                    existing.components.push(service);
                  setMappings(p, n, next);
                  setAdding(null);
                };
                return (
                  <li key={key} className="pdep">
                    <div className="pdep-head">
                      {view === undefined ? null : <Mark logo={logoFor(view)} size="sm" />}
                      <span className="pdep-title">
                        <span className="pdep-name">{name}</span>
                        <span className="pdep-detail">{detail}</span>
                      </span>
                    </div>
                    <div className="pdep-services">
                      {mappings.flatMap((mapping) =>
                        mapping.components.map((service) => (
                          <span key={`${mapping.provider}-${service}`} className="token">
                            <span className="token-provider">
                              {providerLabel(mapping.provider)}
                            </span>
                            {service}
                            <button
                              type="button"
                              aria-label={`${name} doesn't depend on ${providerLabel(mapping.provider)} ${service}`}
                              onClick={() => {
                                setMappings(
                                  p,
                                  n,
                                  mappings.map((one) =>
                                    one.provider === mapping.provider
                                      ? {
                                          ...one,
                                          components: one.components.filter((c) => c !== service),
                                        }
                                      : one,
                                  ),
                                );
                              }}
                            >
                              <Icon name="close" />
                            </button>
                          </span>
                        )),
                      )}
                      {mappings.every((one) => one.components.length === 0) ? (
                        <span className="pdep-none">None</span>
                      ) : null}
                      {adding?.key === key ? null : (
                        <button
                          type="button"
                          className="tbtn small"
                          aria-label={`Add a service ${name} depends on`}
                          onClick={() => {
                            setAdding({
                              key,
                              provider: mappings[0]?.provider ?? "cloudflare",
                              service: "",
                            });
                          }}
                        >
                          <Icon name="plus" />
                          Add
                        </button>
                      )}
                    </div>
                    {adding?.key === key ? (
                      <div className="subcard">
                        <SelectField
                          label="Provider"
                          value={adding.provider}
                          options={providerIds.map((id) => ({
                            value: id,
                            label: providerLabel(id),
                          }))}
                          onChange={(value) => {
                            setAdding({ ...adding, provider: value, service: "" });
                          }}
                        />
                        <TextField
                          label="Service"
                          value={adding.service}
                          placeholder="As the status page spells it"
                          suggestions={knownServices(adding.provider).filter(
                            (one) =>
                              !mappings.some(
                                (mapping) =>
                                  mapping.provider === adding.provider &&
                                  mapping.components.includes(one),
                              ),
                          )}
                          onChange={(value) => {
                            setAdding({ ...adding, service: value });
                          }}
                          onEnter={() => {
                            addService();
                          }}
                          help={
                            adding.provider === "google-cloud"
                              ? "Google Cloud's product names, such as Cloud Run."
                              : "Exactly as the provider's status page names it."
                          }
                        />
                        <div className="pfoot-row">
                          <button
                            type="button"
                            className="tbtn"
                            onClick={() => {
                              setAdding(null);
                            }}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="button button-secondary button-sm"
                            disabled={adding.service.trim() === ""}
                            onClick={() => {
                              addService();
                            }}
                          >
                            Add
                          </button>
                        </div>
                      </div>
                    ) : null}
                    {google === undefined ? null : (
                      <TokenField
                        label="Google Cloud regions"
                        optional
                        values={google.regions}
                        placeholder="australia-southeast1"
                        check={(value) =>
                          /^[a-z][a-z0-9-]{1,40}$/.test(value)
                            ? null
                            : "A region name in lower case, such as australia-southeast1."
                        }
                        onChange={(values) => {
                          setMappings(
                            p,
                            n,
                            mappings.map((one) =>
                              one.provider === "google-cloud" ? { ...one, regions: values } : one,
                            ),
                          );
                        }}
                        help="Only these regions' incidents apply. Global incidents always do."
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ),
      )}
      <Disclosure
        title="Other status pages"
        summary={declared.length === 0 ? undefined : String(declared.length)}
      >
        <p className="fhelp">
          Any provider with an Atlassian Statuspage feed, read from its address.
        </p>
        {declared.map(([id, value]) => (
          <DeclaredProvider key={id} id={id} provider={isObject(value) ? value : {}} />
        ))}
        <button
          type="button"
          className="addrow small"
          onClick={() => {
            const id = uniqueId("status-page", new Set(Object.keys(providers)));
            builder.set(["providers", id], { name: "", statuspage: "https://" });
          }}
        >
          <Icon name="plus" />
          Add a status page
        </button>
      </Disclosure>
      <Disclosure title="Data centres">
        <Locations provider="cloudflare" placeholder="SYD" />
        <Locations provider="vercel" placeholder="SYD1" />
      </Disclosure>
    </Group>
  );
}

function DeclaredProvider({ id, provider }: { id: string; provider: JsonObject }) {
  const builder = useBuilder();
  const base = ["providers", id] as const;
  const name = useField([...base, "name"]);
  const statuspage = useField([...base, "statuspage"]);
  const groups = useField([...base, "groups"]);
  return (
    <div className="subcard">
      <TextField
        label="Provider name"
        yamlKey="name"
        value={text(provider.name)}
        placeholder="Fly.io"
        maxLength={60}
        onChange={(value) => {
          builder.set([...base, "name"], value);
        }}
        {...name}
      />
      <TextField
        label="Status page address"
        yamlKey="statuspage"
        value={text(provider.statuspage).replace(/^https:\/\//, "")}
        prefix="https://"
        placeholder="status.example.com"
        mono
        maxLength={190}
        onChange={(value) => {
          builder.set([...base, "statuspage"], `https://${value.replace(/^https?:\/\//, "")}`);
        }}
        {...statuspage}
      />
      <TokenField
        label="Groups"
        yamlKey="groups"
        optional
        values={Array.isArray(provider.groups) ? provider.groups.map(String) : []}
        placeholder="Every component when empty"
        onChange={(values) => {
          builder.set([...base, "groups"], values.length === 0 ? undefined : values);
        }}
        {...groups}
      />
      <p className="fhelp">
        Nodes refer to it as <code>{id}</code>.
      </p>
      <button
        type="button"
        className="tbtn danger"
        onClick={() => {
          builder.set([...base], undefined);
        }}
      >
        <Icon name="trash" />
        Remove
      </button>
    </div>
  );
}

function Locations({
  provider,
  placeholder,
}: {
  provider: "cloudflare" | "vercel";
  placeholder: string;
}) {
  const builder = useBuilder();
  const providers = isObject(builder.data.providers) ? builder.data.providers : {};
  const settings = isObject(providers[provider]) ? providers[provider] : {};
  const values = Array.isArray(settings.locations) ? settings.locations.map(String) : [];
  const pattern = provider === "cloudflare" ? /^[A-Z]{3}$/ : /^[A-Z]{3}[0-9]$/;
  return (
    <TokenField
      label={`${provider === "cloudflare" ? "Cloudflare" : "Vercel"} data centres`}
      yamlKey={`providers.${provider}.locations`}
      optional
      values={values}
      placeholder={placeholder}
      check={(value) =>
        pattern.test(value.toUpperCase())
          ? null
          : provider === "cloudflare"
            ? "Three capital letters, such as SYD."
            : "Three capital letters and a digit, such as SYD1."
      }
      onChange={(next) => {
        const upper = next.map((one) => one.toUpperCase());
        builder.set(["providers", provider], upper.length === 0 ? undefined : { locations: upper });
      }}
      help="Shown in node details."
    />
  );
}

function StatusPageGroup() {
  const builder = useBuilder();
  const page = isObject(builder.data.statusPage) ? builder.data.statusPage : null;
  const title = useField(["statusPage", "title"]);
  const link = useField(["statusPage", "link"]);
  const zone = useField(["statusPage", "timeZone"]);
  const icon = useField(["statusPage", "icon"]);
  const set = (key: string, value: Json | undefined) => {
    builder.set(["statusPage", key], value);
  };
  const profiles = objects(page?.profiles);
  return (
    <Group
      id="statusPage"
      title="Public status page"
      issues={
        <SectionIssues
          section="statusPage"
          paths={[
            ["statusPage", "title"],
            ["statusPage", "link"],
            ["statusPage", "timeZone"],
            ["statusPage", "icon"],
          ]}
        />
      }
    >
      <Toggle
        label="Publish a status page"
        yamlKey="statusPage"
        help="Only monitors you show on it appear. Nothing is public by default."
        checked={page !== null}
        onChange={(on) => {
          builder.set(["statusPage"], on ? { title: "" } : undefined);
        }}
      />
      {page === null ? null : (
        <>
          <TextField
            label="Page title"
            yamlKey="title"
            value={text(page.title)}
            placeholder="Example status"
            maxLength={80}
            onChange={(value) => {
              set("title", value);
            }}
            {...title}
          />
          <TextField
            label="Title links to"
            yamlKey="link"
            optional
            prefix="https://"
            value={text(page.link).replace(/^https:\/\//, "")}
            placeholder="example.com/"
            mono
            onChange={(value) => {
              set("link", value === "" ? undefined : `https://${value}`);
            }}
            {...link}
          />
          <TextField
            label="Icon"
            yamlKey="icon"
            optional
            value={text(page.icon)}
            placeholder="/icons/example-status.svg"
            mono
            onChange={(value) => {
              set("icon", value === "" ? undefined : value);
            }}
            help="A file in your install's icons folder, beside the title."
            {...icon}
          />
          <TextField
            label="Time zone"
            yamlKey="timeZone"
            optional
            value={text(page.timeZone)}
            placeholder="UTC"
            maxLength={64}
            suggestions={TIME_ZONES}
            onChange={(value) => {
              set("timeZone", value === "" ? undefined : value);
            }}
            help="For times when a visitor's browser can't show its own, such as Australia/Sydney."
            {...zone}
          />
          <div className="field">
            <span className="flabel">
              <span>
                Profiles <span className="opt">optional</span>
              </span>
              <code className="ykey" aria-hidden="true">
                profiles
              </code>
            </span>
            {profiles.map((profile, at) => (
              <div key={at} className="inline">
                <SelectField
                  label="Profile"
                  value={text(profile.platform) as "github" | "linkedin" | ""}
                  options={[
                    { value: "github", label: "GitHub" },
                    { value: "linkedin", label: "LinkedIn" },
                  ]}
                  onChange={(value) => {
                    builder.set(["statusPage", "profiles", at, "platform"], value);
                  }}
                />
                <TextField
                  label="Address"
                  prefix="https://"
                  value={text(profile.url).replace(/^https:\/\//, "")}
                  mono
                  onChange={(value) => {
                    builder.set(["statusPage", "profiles", at, "url"], `https://${value}`);
                  }}
                />
                <button
                  type="button"
                  className="iconbtn small"
                  aria-label="Remove profile"
                  onClick={() => {
                    builder.set(["statusPage", "profiles", at], undefined);
                  }}
                >
                  <Icon name="close" />
                </button>
              </div>
            ))}
            {profiles.length < 4 ? (
              <button
                type="button"
                className="addrow small"
                onClick={() => {
                  builder.set(["statusPage", "profiles", profiles.length], {
                    platform: "github",
                    url: "https://github.com/",
                  });
                }}
              >
                <Icon name="plus" />
                Add a profile
              </button>
            ) : null}
          </div>
        </>
      )}
    </Group>
  );
}

/** The registered domain a host is on: example.com.au for www.example.com.au. */
export function registeredDomain(host: string): string {
  const parts = host.toLowerCase().split(".");
  if (parts.length <= 2) return host.toLowerCase();
  const second = parts[parts.length - 2] ?? "";
  const top = parts[parts.length - 1] ?? "";
  const keep =
    top.length === 2 &&
    ["com", "net", "org", "edu", "gov", "co", "id", "asn", "ac"].includes(second)
      ? 3
      : 2;
  return parts.slice(-keep).join(".");
}

function DomainsGroup() {
  const builder = useBuilder();
  const domains = objects(builder.data.domains);
  const listed = new Set(domains.map((one) => text(one.name)));
  const suggested = [
    ...new Set(
      objects(builder.data.monitors)
        .map((one) => hostOf(text(one.url)))
        .filter((host) => host !== "")
        .map(registeredDomain),
    ),
  ].filter((name) => !listed.has(name));
  return (
    <Group
      id="domains"
      title="Domains"
      lead="infrared reads each one's name servers, DNSSEC and registration, and warns before it expires."
      issues={
        <SectionIssues
          section="domains"
          paths={domains.flatMap((_, at) => [
            ["domains", at, "name"],
            ["domains", at, "renews"],
          ])}
        />
      }
    >
      {domains.map((domain, at) => (
        <DomainRow key={at} domain={domain} index={at} />
      ))}
      {suggested.length === 0 ? null : (
        <div className="suggest">
          <span className="fhelp">From your monitors:</span>
          {suggested.map((name) => (
            <button
              key={name}
              type="button"
              className="chipbtn"
              onClick={() => {
                builder.set(["domains", domains.length], { name });
              }}
            >
              <Icon name="plus" />
              {name}
            </button>
          ))}
        </div>
      )}
      <button
        type="button"
        className="addrow small"
        onClick={() => {
          builder.set(["domains", domains.length], { name: "" });
        }}
      >
        <Icon name="plus" />
        Add a domain
      </button>
    </Group>
  );
}

function DomainRow({ domain, index }: { domain: JsonObject; index: number }) {
  const builder = useBuilder();
  const name = useField(["domains", index, "name"]);
  const renews = useField(["domains", index, "renews"]);
  const au = text(domain.name).endsWith(".au");
  return (
    <div className="inline">
      <TextField
        label="Domain"
        yamlKey="name"
        value={text(domain.name)}
        placeholder="example.com"
        mono
        maxLength={253}
        onChange={(value) => {
          builder.set(["domains", index, "name"], value.toLowerCase());
        }}
        {...name}
      />
      <TextField
        label="Renews on"
        yamlKey="renews"
        optional
        type="date"
        value={text(domain.renews)}
        onChange={(value) => {
          builder.set(["domains", index, "renews"], value === "" ? undefined : value);
        }}
        help={au ? ".au registries publish no expiry date: add it here." : undefined}
        {...renews}
      />
      <button
        type="button"
        className="iconbtn small"
        aria-label={`Remove ${text(domain.name) || "domain"}`}
        onClick={() => {
          builder.set(["domains", index], undefined);
        }}
      >
        <Icon name="close" />
      </button>
    </div>
  );
}

function PrivacyGroup() {
  const builder = useBuilder();
  const value = builder.data.privacy === "minimal" ? "minimal" : "full";
  return (
    <Group id="privacy" title="Commit messages and error lines">
      <Segmented
        legend="From connectors and reports"
        yamlKey="privacy"
        value={value}
        options={[
          { value: "full", label: "Keep them (default)" },
          { value: "minimal", label: "Don't keep them" },
        ]}
        onChange={(next) => {
          builder.set(["privacy"], next === "full" ? undefined : "minimal");
        }}
        help={
          value === "full"
            ? "Shortened, and kept for 90 days."
            : "Runs show without their commit messages or error lines."
        }
      />
    </Group>
  );
}

function AlertEmailGroup() {
  const builder = useBuilder();
  const settings = isObject(builder.data.alertEmail) ? builder.data.alertEmail : {};
  const zone = useField(["alertEmail", "timeZone"]);
  return (
    <Group
      id="alertEmail"
      title="Alert email"
      issues={<SectionIssues section="alertEmail" paths={[["alertEmail", "timeZone"]]} />}
    >
      <TextField
        label="Time zone"
        yamlKey="timeZone"
        optional
        value={text(settings.timeZone)}
        placeholder="UTC"
        maxLength={64}
        suggestions={TIME_ZONES}
        onChange={(value) => {
          builder.set(["alertEmail"], value === "" ? undefined : { timeZone: value });
        }}
        help="For the times in alert emails, such as Australia/Melbourne."
        {...zone}
      />
    </Group>
  );
}

function LimitsGroup() {
  const builder = useBuilder();
  const safety = isObject(builder.data.safety) ? builder.data.safety : {};
  const monitors = useField(["safety", "maxEnabledMonitors"]);
  const email = useField(["safety", "dailyAlertEmailCap"]);
  const set = (key: string, value: number | undefined) => {
    const next = withoutEmpty({ ...safety, [key]: value });
    builder.set(["safety"], Object.keys(next).length === 0 ? undefined : next);
  };
  return (
    <Group
      id="safety"
      title="Limits"
      issues={
        <SectionIssues
          section="safety"
          paths={[
            ["safety", "maxEnabledMonitors"],
            ["safety", "dailyAlertEmailCap"],
          ]}
        />
      }
    >
      <div className="pair">
        <NumberField
          label="Most enabled monitors"
          yamlKey="maxEnabledMonitors"
          optional
          placeholder="24"
          value={
            typeof safety.maxEnabledMonitors === "number" ? safety.maxEnabledMonitors : undefined
          }
          min={1}
          max={24}
          onChange={(value) => {
            set("maxEnabledMonitors", value);
          }}
          help="Up to 24."
          {...monitors}
        />
        <NumberField
          label="Most alert emails a day"
          yamlKey="dailyAlertEmailCap"
          optional
          placeholder="100"
          value={
            typeof safety.dailyAlertEmailCap === "number" ? safety.dailyAlertEmailCap : undefined
          }
          min={1}
          max={1000}
          onChange={(value) => {
            set("dailyAlertEmailCap", value);
          }}
          help="100 is Resend's free daily limit."
          {...email}
        />
      </div>
    </Group>
  );
}

export function SettingsStep({ onHide }: { onHide?: (() => void) | undefined }) {
  return (
    <PanelFrame
      eyebrow={stepNumber("settings")}
      title="Settings"
      lead="What the whole topology shares."
      onHide={onHide}
      footer={<StepFooter step="settings" />}
    >
      <CloudflareGroup />
      <ProvidersGroup />
      <ReportersGroup />
      <StatusPageGroup />
      <DomainsGroup />
      <PrivacyGroup />
      <AlertEmailGroup />
      <LimitsGroup />
    </PanelFrame>
  );
}
