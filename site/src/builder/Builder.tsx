/**
 * The topology builder (/builder/). Three ways in: the example, a blank project, or your own
 * topology.yml to check. Then a guided form beside the map as the dashboard draws it, with the file
 * itself a tab away and editable. Everything stays in this browser; nothing is sent anywhere.
 */
import "../../../src/web/tokens.css";
import "../../../src/web/parts.css";
import "./builder.css";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { MapEditor } from "../../../src/web/topology/map-link.tsx";
import { nodesOf, projectsOf, text } from "./draft.ts";
import { DEMO_YAML, EXAMPLE_YAML } from "./example.ts";
import { PanelFrame, StepFooter, stepNumber } from "./Frame.tsx";
import { HeartbeatsStep } from "./HeartbeatsStep.tsx";
import { DesktopMap, PhoneMap, useMapEditing } from "./MapView.tsx";
import { NodePanel } from "./NodePanel.tsx";
import { BLANK_YAML } from "./ops.ts";
import { ProjectsStep } from "./ProjectsStep.tsx";
import { AccessView, download, ReviewStep } from "./ReviewStep.tsx";
import { SettingsStep } from "./SettingsStep.tsx";
import {
  BuilderProvider,
  hasDraft,
  STEPS,
  stepDone,
  stepIssues,
  useBuilder,
  type View,
} from "./store.tsx";
import { Icon } from "./ui.tsx";
import { YamlView } from "./YamlView.tsx";

/** The phone layout's width, as the stylesheet's. */
const PHONE = "(max-width: 899px)";

function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const list = window.matchMedia(query);
    const change = () => {
      setMatches(list.matches);
    };
    list.addEventListener("change", change);
    return () => {
      list.removeEventListener("change", change);
    };
  }, [query]);
  return matches;
}

/**
 * The example, when the home page's link asks for it: opened straight away, or offered first when
 * this browser holds a draft it would replace.
 */
function wantsExample(): { initial: string | null; offer: Pending | null } {
  const wanted = new URLSearchParams(window.location.search).get("example") === "inkwell";
  if (!wanted) return { initial: null, offer: null };
  window.history.replaceState(null, "", window.location.pathname);
  return hasDraft()
    ? { initial: null, offer: { text: EXAMPLE_YAML, name: "the example", example: true } }
    : { initial: EXAMPLE_YAML, offer: null };
}

export default function Builder() {
  const [start] = useState(wantsExample);
  return (
    <BuilderProvider initial={start.initial}>
      <Shell example={start.offer} />
    </BuilderProvider>
  );
}

/** A file waiting to replace the draft, until the person says so. */
interface Pending {
  text: string;
  name: string;
  /** The example opens on its map, as the start screen's does; a file opens on its review. */
  example?: boolean;
}

function Shell({ example }: { example: Pending | null }) {
  const builder = useBuilder();
  const file = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<Pending | null>(example);
  const [dragging, setDragging] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const open = (text: string) => {
    builder.begin(text, "review", true);
  };
  const offer = (text: string, name: string) => {
    if (builder.text === null) open(text);
    else setPending({ text, name });
  };
  const choose = () => {
    file.current?.click();
  };

  return (
    <div
      className="builder"
      data-dragging={dragging || undefined}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        setDragging(false);
      }}
      onDrop={(event) => {
        const dropped = event.dataTransfer.files[0];
        if (dropped === undefined) return;
        event.preventDefault();
        setDragging(false);
        void dropped.text().then((text) => {
          offer(text, dropped.name);
        });
      }}
    >
      <input
        ref={file}
        type="file"
        accept=".yml,.yaml,text/yaml,application/yaml"
        hidden
        onChange={(event) => {
          const chosen = event.target.files?.[0];
          event.target.value = "";
          if (chosen === undefined) return;
          void chosen.text().then((text) => {
            offer(text, chosen.name);
          });
        }}
      />
      <header className="bhead">
        <div className="btitle">
          <h1>Topology builder</h1>
          <p>Saved in this browser. Nothing is uploaded.</p>
        </div>
        {builder.text === null ? null : (
          <div className="bacts">
            {confirmClear ? (
              <span className="confirm" role="group" aria-label="Start over">
                <span>Clear the whole draft?</span>
                <button
                  type="button"
                  className="tbtn danger"
                  onClick={() => {
                    setConfirmClear(false);
                    builder.clear();
                  }}
                >
                  Clear
                </button>
                <button
                  type="button"
                  className="tbtn"
                  onClick={() => {
                    setConfirmClear(false);
                  }}
                >
                  Keep it
                </button>
              </span>
            ) : (
              <button
                type="button"
                className="tbtn"
                onClick={() => {
                  setConfirmClear(true);
                }}
              >
                Start over
              </button>
            )}
            <button type="button" className="button button-secondary button-sm" onClick={choose}>
              <Icon name="file" />
              Import
            </button>
            <button
              type="button"
              className="button button-secondary button-sm"
              onClick={() => {
                download(builder.text ?? "");
              }}
            >
              <Icon name="down" />
              Download
            </button>
          </div>
        )}
      </header>
      {pending === null ? null : (
        <div className="banner" role="alertdialog" aria-label="Replace your draft">
          <span>
            Replace your draft with <b>{pending.name}</b>?
          </span>
          <button
            type="button"
            className="button button-primary button-sm"
            onClick={() => {
              if (pending.example === true) builder.begin(pending.text, "map");
              else open(pending.text);
              setPending(null);
            }}
          >
            Replace
          </button>
          <button
            type="button"
            className="tbtn"
            onClick={() => {
              setPending(null);
            }}
          >
            Keep my draft
          </button>
        </div>
      )}
      {builder.text === null ? (
        <Start
          onChoose={choose}
          onPaste={() => {
            builder.begin("", "review", true);
          }}
        />
      ) : (
        <Workspace />
      )}
      {dragging ? (
        <div className="dropzone" aria-hidden="true">
          <Icon name="file" />
          Drop topology.yml to open it
        </div>
      ) : null}
    </div>
  );
}

function Start({ onChoose, onPaste }: { onChoose: () => void; onPaste: () => void }) {
  const builder = useBuilder();
  return (
    <div className="start">
      <h2>How do you want to start?</h2>
      <div className="starts">
        <div className="startcard static">
          <span className="tag">Quickest</span>
          <span className="sname">Start from an example</span>
          <span className="sdetail">
            The full demo has every kind of node, plus heartbeats, domains and a status page.
          </span>
          <span className="sacts">
            <button
              type="button"
              className="button button-secondary button-sm"
              onClick={() => {
                builder.begin(EXAMPLE_YAML, "map");
              }}
            >
              One project
            </button>
            <button
              type="button"
              className="tbtn"
              onClick={() => {
                builder.begin(DEMO_YAML, "map");
              }}
            >
              Full demo topology
            </button>
          </span>
        </div>
        <button
          type="button"
          className="startcard"
          onClick={() => {
            builder.begin(BLANK_YAML, "projects");
          }}
        >
          <span className="sname">Start blank</span>
          <span className="sdetail">
            One project and its repository. Add what it runs on, step by step.
          </span>
        </button>
        <div className="startcard static">
          <span className="sname">Check your own file</span>
          <span className="sdetail">
            Open or paste a topology.yml. It's checked as you edit it, line by line.
          </span>
          <span className="sacts">
            <button type="button" className="button button-secondary button-sm" onClick={onChoose}>
              <Icon name="file" />
              Choose a file
            </button>
            <button type="button" className="tbtn" onClick={onPaste}>
              <Icon name="paste" />
              Paste it
            </button>
          </span>
        </div>
      </div>
      <p className="fhelp center">You can also drop a file anywhere on this page.</p>
    </div>
  );
}

function StatusChip() {
  const builder = useBuilder();
  const revealed = builder.revealed.size > 0;
  if (builder.text?.trim() === "") return <span className="chip">Empty</span>;
  if (builder.parsed?.error != null)
    return (
      <span className="chip bad">
        <Icon name="alert" />
        YAML doesn't parse
      </span>
    );
  if (builder.valid)
    return (
      <span className="chip ok">
        <Icon name="check" />
        Topology valid
      </span>
    );
  const count = builder.issues.length;
  return (
    <span className={revealed ? "chip todo" : "chip"}>
      {revealed ? <Icon name="alert" /> : null}
      {revealed ? `${String(count)} to fix` : `${String(count)} to finish`}
    </span>
  );
}

function StepBar() {
  const builder = useBuilder();
  return (
    <nav className="steps" aria-label="Steps">
      <ol>
        {STEPS.map((step, index) => {
          const done = stepDone(builder, step.id);
          const issues = builder.revealed.has(step.id) ? stepIssues(builder, step.id).length : 0;
          const current = builder.step === step.id;
          return (
            <li key={step.id}>
              <button
                type="button"
                aria-current={current ? "step" : undefined}
                data-done={done || undefined}
                onClick={() => {
                  builder.go(step.id);
                }}
              >
                <span className="snum" aria-hidden="true">
                  {done ? <Icon name="check" /> : index + 1}
                </span>
                <span className="slabel">{step.label}</span>
                {step.optional === true ? <span className="sopt">optional</span> : null}
                {issues > 0 ? (
                  <span className="badge todo" aria-label={`${String(issues)} to fix`}>
                    {issues}
                  </span>
                ) : null}
                {done ? <span className="visually-hidden">, done</span> : null}
              </button>
            </li>
          );
        })}
      </ol>
      <StatusChip />
    </nav>
  );
}

const VIEWS: readonly { id: View; label: string }[] = [
  { id: "map", label: "Map" },
  { id: "yaml", label: "YAML" },
  { id: "access", label: "Access" },
];

function Tabs({
  views,
  current,
  onChange,
}: {
  views: readonly { id: string; label: string; count?: number | undefined }[];
  current: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="tabs" role="tablist" aria-label="View">
      {views.map((view) => (
        <button
          key={view.id}
          type="button"
          role="tab"
          aria-selected={current === view.id}
          onClick={() => {
            onChange(view.id);
          }}
        >
          {view.label}
          {view.count === undefined || view.count === 0 ? null : (
            <span className="badge todo">{view.count}</span>
          )}
        </button>
      ))}
    </div>
  );
}

/** What the panel shows: the step's form, or on the Map step the selected node. */
function usePanel(onHide: (() => void) | undefined): { title: string; content: ReactNode } {
  const builder = useBuilder();
  const selection = builder.selection;
  switch (builder.step) {
    case "projects":
      return { title: "Projects", content: <ProjectsStep onHide={onHide} /> };
    case "map":
      if (selection?.kind === "node")
        return {
          title: "the node",
          content: (
            <NodePanel
              key={`${String(selection.project)}-${String(selection.node)}`}
              project={selection.project}
              index={selection.node}
            />
          ),
        };
      return { title: "Map step", content: <MapGuide onHide={onHide} /> };
    case "heartbeats":
      return { title: "Heartbeats", content: <HeartbeatsStep onHide={onHide} /> };
    case "settings":
      return { title: "Settings", content: <SettingsStep onHide={onHide} /> };
    case "review":
      return { title: "Review", content: <ReviewStep onHide={onHide} /> };
  }
}

/** The Map step's panel while no node is selected: what to do, and what's left. */
function MapGuide({ onHide }: { onHide?: (() => void) | undefined }) {
  const builder = useBuilder();
  const todo = [...builder.model.lines.entries()].filter(
    ([id, line]) => !id.startsWith("project:") && line.state === "todo",
  );
  const views = builder.model.projects.flatMap((project) => project.nodes);
  return (
    <PanelFrame
      eyebrow={stepNumber("map")}
      title="Map"
      lead="Select a node to set it up. The + after a node adds what comes next."
      onHide={onHide}
      footer={<StepFooter step="map" />}
    >
      {todo.length === 0 ? (
        <p className="empty">Nothing left to set up on the map.</p>
      ) : (
        <section className="sgroup">
          <h3>To set up</h3>
          <ul className="todolist">
            {todo.map(([id, line]) => {
              const ref = builder.model.nodes.get(id);
              const view = views.find((node) => node.id === id);
              if (ref === undefined || view === undefined) return null;
              return (
                <li key={id}>
                  <button
                    type="button"
                    onClick={() => {
                      builder.select({ kind: "node", ...ref });
                    }}
                  >
                    <span className="tname">{view.label}</span>
                    <span className="tline">{line.text}</span>
                    <Icon name="chevron" />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </PanelFrame>
  );
}

function Workspace() {
  const builder = useBuilder();
  const phone = useMedia(PHONE);
  const [hidden, setHidden] = useState(false);
  const hide = () => {
    setHidden(true);
  };
  // A phone shows the step in full, with nothing to hide it beside.
  const panel = usePanel(phone ? undefined : hide);
  // Choosing a node, a project or a heartbeat always opens the panel.
  const [chosen, setChosen] = useState(builder.selection);
  if (builder.selection !== chosen) {
    setChosen(builder.selection);
    if (builder.selection !== null) setHidden(false);
  }

  if (phone) return <PhoneWorkspace panel={panel.content} />;
  return (
    <div className="bwork" data-panel={hidden ? "hidden" : "open"}>
      <StepBar />
      <div className="bmain">
        <section className="canvas" aria-label="The draft">
          <div className="canvas-bar">
            <Tabs
              views={VIEWS.map((view) => ({
                ...view,
                count:
                  view.id === "yaml" && builder.revealed.size > 0
                    ? builder.issues.length
                    : undefined,
              }))}
              current={builder.view}
              onChange={(id) => {
                builder.setView(id as View);
              }}
            />
          </div>
          <div className="canvas-body">
            {builder.view === "map" ? (
              <DesktopMap />
            ) : builder.view === "yaml" ? (
              <YamlView />
            ) : (
              <AccessView />
            )}
          </div>
        </section>
        {hidden ? (
          <aside className="panel-rail">
            <button
              type="button"
              className="railbtn"
              onClick={() => {
                setHidden(false);
              }}
            >
              <Icon name="back" />
              <span>Show {panel.title}</span>
            </button>
          </aside>
        ) : (
          <aside className="panel-wrap" aria-label={panel.title}>
            {panel.content}
          </aside>
        )}
      </div>
    </div>
  );
}

/**
 * Phones: one column. The step's form, the map top to bottom on the Map step, and the file a tab
 * away. A node opens in a sheet over the map.
 */
function PhoneWorkspace({ panel }: { panel: ReactNode }) {
  const builder = useBuilder();
  const editing = useMapEditing();
  const [tab, setTab] = useState<"form" | "yaml" | "access">(
    builder.view === "yaml" ? "yaml" : "form",
  );
  const node =
    builder.step === "map" && builder.selection?.kind === "node" ? builder.selection : null;
  const sheetLabel =
    node === null
      ? ""
      : text(nodesOf(projectsOf(builder.data)[node.project])[node.node]?.label) || "Node";
  // The sheet takes focus when it opens, and Escape closes it.
  const open = node !== null;
  const { select } = builder;
  useEffect(() => {
    if (!open) return;
    document.querySelector<HTMLElement>(".sheet-body")?.focus();
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") select(null);
    };
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("keydown", escape);
    };
  }, [open, select]);
  // Showing a line of the file, or the form, switches to its tab.
  const [shown, setShown] = useState({ view: builder.view, focus: builder.focus });
  if (shown.view !== builder.view || shown.focus !== builder.focus) {
    setShown({ view: builder.view, focus: builder.focus });
    if (builder.view === "yaml") setTab("yaml");
    else if (builder.view === "map") setTab("form");
  }
  return (
    <div className="pwork">
      <StepBar />
      <Tabs
        views={[
          { id: "form", label: STEPS.find((one) => one.id === builder.step)?.label ?? "Form" },
          {
            id: "yaml",
            label: "YAML",
            count: builder.revealed.size > 0 ? builder.issues.length : 0,
          },
          { id: "access", label: "Access" },
        ]}
        current={tab}
        onChange={(id) => {
          setTab(id as typeof tab);
          builder.setView(id === "form" ? "map" : (id as View));
        }}
      />
      {tab === "yaml" ? (
        <YamlView />
      ) : tab === "access" ? (
        <AccessView />
      ) : builder.step === "map" ? (
        <>
          <MapEditor.Provider value={editing}>
            <PhoneMap />
          </MapEditor.Provider>
          <div className="pmapfoot">
            <StepFooter step="map" />
          </div>
        </>
      ) : (
        <div className="pform">{panel}</div>
      )}
      {node === null ? null : (
        <div className="sheet" role="dialog" aria-modal="true" aria-label={sheetLabel}>
          <button
            type="button"
            className="sheet-scrim"
            aria-label="Close"
            onClick={() => {
              builder.select(null);
            }}
          />
          <div className="sheet-body" tabIndex={-1}>
            <span className="sheet-handle" aria-hidden="true" />
            <NodePanel
              key={`${String(node.project)}-${String(node.node)}`}
              project={node.project}
              index={node.node}
            />
          </div>
        </div>
      )}
    </div>
  );
}
