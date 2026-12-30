/**
 * The draft's map. On wider screens it's the dashboard's own map (src/web/topology), with the
 * builder's hold on it: a node opens its panel, a + after it adds what comes next, and each piece's
 * line says what the file sets up. On phones it's the same pieces top to bottom, branches indented.
 */
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useNow } from "../../../src/web/api.ts";
import type { AttachedItemView, TopologyNodeView } from "../../../src/shared/api.ts";
import { HeartIcon } from "../../../src/web/components/HeartIcon.tsx";
import { attachedWords, heartbeatOf } from "../../../src/web/topology/delivery-words.ts";
import type { NodeKind } from "../../../src/shared/topology.ts";
import { StateIcon } from "../../../src/web/components/StateIcon.tsx";
import { MapEditor, MapLinks, type MapEditing } from "../../../src/web/topology/map-link.tsx";
import { KIND_LABELS, logoFor, platformOf, SiteMark } from "../../../src/web/topology/parts.tsx";
import { edgesOf, nodesOf, projectsOf, text } from "./draft.ts";
import { addNode, addProject, kindOf, NEXT_KINDS } from "./ops.ts";
import { useBuilder, type Selection } from "./store.tsx";
import { Icon, Mark } from "./ui.tsx";
import { heartbeatKey, nodeKey, projectKey, type NodeRef } from "./views.ts";

const TopologyCanvas = lazy(() => import("../../../src/web/topology/TopologyCanvas.tsx"));

/** What each kind adds to a map, in the add menu. */
const ADDS: Readonly<Record<NodeKind, { label: string; detail: string }>> = {
  repository: { label: "Repository", detail: "Where the code lives" },
  delivery: { label: "Delivery", detail: "How it deploys" },
  runtime: { label: "Runtime", detail: "Where it runs" },
  endpoint: { label: "Endpoint", detail: "An address people use" },
  listing: { label: "Listing", detail: "A marketplace listing" },
};

const RUNTIME_AFTER_RUNTIME = "Another runtime it calls";

function selectionKey(selection: Selection): string | null {
  if (selection === null) return null;
  if (selection.kind === "node") return nodeKey(selection);
  if (selection.kind === "heartbeat") return `heartbeat:${heartbeatKey(selection.heartbeat)}`;
  return `project:${projectKey(selection.project)}`;
}

/** Adds a node after another and opens it. */
function useAdd() {
  const builder = useBuilder();
  return (ref: NodeRef, kind: NodeKind) => {
    const { edits, index } = addNode(builder.data, ref.project, kind, ref.node);
    builder.apply(edits);
    builder.select({ kind: "node", project: ref.project, node: index });
    builder.go("map");
  };
}

const MENU_WIDTH = 240;

/**
 * The menu a + opens. It's drawn over the page, beside its +, so the map's frames and scrolling
 * never clip it.
 */
function AddMenu({
  at,
  anchor,
  kinds,
  onClose,
}: {
  at: NodeRef;
  anchor: HTMLElement;
  kinds: readonly NodeKind[];
  onClose: () => void;
}) {
  const add = useAdd();
  const menu = useRef<HTMLDivElement>(null);
  const builder = useBuilder();
  const fromKind = kindOf(nodesOf(projectsOf(builder.data)[at.project])[at.node]);
  const [place, setPlace] = useState<CSSProperties>({ visibility: "hidden" });
  useLayoutEffect(() => {
    const follow = () => {
      const box = anchor.getBoundingClientRect();
      const height = menu.current?.offsetHeight ?? 0;
      const below = box.bottom + 8 + height <= window.innerHeight - 8;
      setPlace({
        left: Math.max(8, Math.min(box.right - MENU_WIDTH + 8, window.innerWidth - MENU_WIDTH - 8)),
        top: below ? box.bottom + 8 : Math.max(8, box.top - 8 - height),
      });
    };
    follow();
    window.addEventListener("scroll", follow, true);
    window.addEventListener("resize", follow);
    return () => {
      window.removeEventListener("scroll", follow, true);
      window.removeEventListener("resize", follow);
    };
  }, [anchor]);
  useEffect(() => {
    menu.current?.querySelector("button")?.focus();
    const away = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menu.current?.contains(target) && !anchor.contains(target)) onClose();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      onClose();
      anchor.focus();
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", escape);
    };
  }, [anchor, onClose]);
  const root = anchor.closest(".builder") ?? document.body;
  return createPortal(
    <div className="addmenu" role="menu" ref={menu} style={place}>
      <p className="addmenu-title">Add after this</p>
      {kinds.map((kind) => (
        <button
          key={kind}
          type="button"
          role="menuitem"
          onClick={(event) => {
            event.stopPropagation();
            onClose();
            add(at, kind);
          }}
        >
          <span className="addmenu-kind">{ADDS[kind].label}</span>
          <span className="addmenu-detail">
            {fromKind === "runtime" && kind === "runtime"
              ? RUNTIME_AFTER_RUNTIME
              : ADDS[kind].detail}
          </span>
        </button>
      ))}
    </div>,
    root,
  );
}

/** The + after a node, and the menu it opens. */
function AddButton({
  at,
  kinds,
  label,
}: {
  at: NodeRef;
  kinds: readonly NodeKind[];
  label: string;
}) {
  // The + the menu opened from, while it's open.
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const open = anchor !== null;
  return (
    <div className="addafter" data-open={open || undefined}>
      <button
        type="button"
        className="addplus"
        aria-label={`Add after ${label}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(event) => {
          event.stopPropagation();
          const target = event.currentTarget;
          setAnchor((current) => (current === null ? target : null));
        }}
      >
        <Icon name="plus" />
      </button>
      {anchor === null ? null : (
        <AddMenu
          at={at}
          anchor={anchor}
          kinds={kinds}
          onClose={() => {
            setAnchor(null);
          }}
        />
      )}
    </div>
  );
}

/**
 * A heartbeat or scheduled work beneath its node on the phone's map, as the wider map's card draws
 * it: its node's mark, its name and when it's due, then its state or schedule.
 */
function PhoneAttached({
  item,
  parent,
  selected,
  onSelect,
}: {
  item: AttachedItemView;
  parent: TopologyNodeView;
  selected: boolean;
  onSelect: () => void;
}) {
  const now = useNow(15_000);
  const words = attachedWords(item, now);
  const heartbeat = heartbeatOf(item);
  return (
    <button
      type="button"
      className="pattached"
      data-selected={selected || undefined}
      aria-label={
        heartbeat === null
          ? `${words.name}, ${words.detail}, on ${parent.label}. Open ${parent.label}.`
          : `Heartbeat ${words.name}, ${words.detail}: ${words.status.text}. Open its details.`
      }
      onClick={onSelect}
    >
      <Mark logo={logoFor(parent)} />
      <span className="pattached-text">
        <span className="pattached-head">
          <span className="pattached-name">{words.name}</span>
          {heartbeat === null ? null : <span className="pattached-when">{words.detail}</span>}
        </span>
        {heartbeat === null ? (
          <span className="pattached-line">{words.detail}</span>
        ) : (
          <span className="pattached-line">
            <HeartIcon state={heartbeat.state} />
            {words.status.text}
          </span>
        )}
      </span>
    </button>
  );
}

/** Where a repository's delivery goes, before it has one: the next step, in plain sight. */
function NextCard({ at }: { at: NodeRef }) {
  const add = useAdd();
  return (
    <button
      type="button"
      className="nextcard"
      onClick={(event) => {
        event.stopPropagation();
        add(at, "delivery");
      }}
    >
      <span className="addplus" aria-hidden="true">
        <Icon name="plus" />
      </span>
      <span>
        <span className="nextcard-title">Add how it deploys</span>
        <span className="nextcard-detail">A delivery: Workers Builds, GitHub Actions, Vercel…</span>
      </span>
    </button>
  );
}

export function useMapEditing(): MapEditing {
  const builder = useBuilder();
  const { model, data } = builder;
  return useMemo(() => {
    const after = (id: string): ReactNode => {
      const ref = model.nodes.get(id);
      if (ref === undefined) return null;
      const project = projectsOf(data)[ref.project];
      const node = nodesOf(project)[ref.node];
      const kind = kindOf(node);
      if (kind === null || NEXT_KINDS[kind].length === 0) return null;
      const outgoing = edgesOf(project).some((edge) => text(edge.from) === text(node?.id));
      if (kind === "repository" && !outgoing) return <NextCard at={ref} />;
      return (
        <div className="addslot" data-leaf={!outgoing || undefined}>
          <AddButton
            at={ref}
            kinds={NEXT_KINDS[kind]}
            label={text(node?.label) || ADDS[kind].label}
          />
        </div>
      );
    };
    return {
      selected: selectionKey(builder.selection),
      select: (id: string) => {
        if (id.startsWith("project:")) {
          const project = Number(id.slice("project:p".length));
          builder.select({ kind: "project", project });
          builder.go("projects");
          return;
        }
        if (id.startsWith("heartbeat:")) {
          const heartbeat = model.heartbeats.get(id.slice("heartbeat:".length));
          if (heartbeat === undefined) return;
          builder.select({ kind: "heartbeat", heartbeat });
          builder.go("heartbeats");
          return;
        }
        const ref = model.nodes.get(id);
        if (ref === undefined) return;
        builder.go("map");
        builder.select({ kind: "node", ...ref });
      },
      line: (id: string) => model.lines.get(id) ?? null,
      after,
    };
    // The builder object is new each render; what the map reads from it is listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, data, builder.selection]);
}

function AddProject() {
  const builder = useBuilder();
  return (
    <button
      type="button"
      className="addproject"
      onClick={() => {
        const index = projectsOf(builder.data).length;
        builder.apply(addProject(builder.data));
        builder.select({ kind: "project", project: index });
        builder.go("projects");
      }}
    >
      <Icon name="plus" />
      Add project
    </button>
  );
}

/** The dashboard's map of the draft, for wider screens. */
export function DesktopMap() {
  const builder = useBuilder();
  const editing = useMapEditing();
  const projects = builder.model.projects;
  const canvas = useRef<HTMLDivElement>(null);

  // Keeps the selected node in view as the panel opens and the map narrows.
  useEffect(() => {
    if (builder.selection?.kind !== "node") return;
    const frame = requestAnimationFrame(() => {
      const node = canvas.current?.querySelector<HTMLElement>("[data-selected]");
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      node?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
        behavior: reduce ? "auto" : "smooth",
      });
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [builder.selection]);

  // Fades the map's edges where it runs on past them, so a wide map shows it scrolls sideways.
  const [edges, setEdges] = useState({ left: false, right: false });
  useEffect(() => {
    const scroller = canvas.current?.querySelector<HTMLElement>(".topology-scroll");
    if (scroller == null) return;
    const measure = () => {
      const left = scroller.scrollLeft > 4;
      const right = scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 4;
      setEdges((now) => (now.left === left && now.right === right ? now : { left, right }));
    };
    measure();
    scroller.addEventListener("scroll", measure, { passive: true });
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    return () => {
      scroller.removeEventListener("scroll", measure);
      observer.disconnect();
    };
  });

  return (
    <div
      className="mapview"
      ref={canvas}
      data-more-left={edges.left || undefined}
      data-more-right={edges.right || undefined}
    >
      {projects.length === 0 ? (
        <div className="mapempty">
          <p>No projects yet.</p>
          <AddProject />
        </div>
      ) : (
        <>
          <div role="group" aria-label="The draft's map">
            <MapLinks.Provider value={false}>
              <MapEditor.Provider value={editing}>
                <Suspense fallback={<p className="mapempty">Drawing the map…</p>}>
                  <TopologyCanvas
                    projects={projects}
                    nodeStyle="detailed"
                    minZoom={0.75}
                    minColumns={2}
                  />
                </Suspense>
              </MapEditor.Provider>
            </MapLinks.Provider>
          </div>
          <AddProject />
        </>
      )}
    </div>
  );
}

/** The project's nodes in reading order: from each repository along its connections, branches after. */
function treeOf(
  nodes: readonly TopologyNodeView[],
  edges: readonly { from: string; to: string }[],
) {
  const order: { node: TopologyNodeView; depth: number; leaf: boolean }[] = [];
  const seen = new Set<string>();
  const children = (id: string) => edges.filter((edge) => edge.from === id).map((edge) => edge.to);
  const walk = (node: TopologyNodeView, depth: number) => {
    if (seen.has(node.id)) return;
    seen.add(node.id);
    const next = children(node.id);
    order.push({ node, depth, leaf: next.length === 0 });
    for (const id of next) {
      const child = nodes.find((one) => one.id === id);
      if (child !== undefined) walk(child, depth + (next.length > 1 ? 1 : 0));
    }
  };
  const targets = new Set(edges.map((edge) => edge.to));
  for (const node of nodes) if (!targets.has(node.id)) walk(node, 0);
  for (const node of nodes) walk(node, 0);
  return order;
}

/** The draft's map top to bottom, for phones. */
export function PhoneMap() {
  const builder = useBuilder();
  const editing = useMapEditing();
  const add = useAdd();
  return (
    <div className="phonemap">
      {builder.model.projects.map((project) => {
        const line = editing.line(`project:${project.id}`);
        return (
          <section key={project.id} className="pframe" aria-label={project.label}>
            <button
              type="button"
              className="pframe-head"
              onClick={() => {
                editing.select(`project:${project.id}`);
              }}
            >
              <span className="pframe-name">{project.label}</span>
              {line === null ? null : (
                <span className="pline" data-state={line.state}>
                  <StateIcon tone={line.tone} className="pline-icon" />
                  {line.text}
                </span>
              )}
            </button>
            <ol className="ptree">
              {treeOf(project.nodes, project.edges).map(({ node, depth, leaf }) => {
                const nodeLine = editing.line(node.id);
                const ref = builder.model.nodes.get(node.id);
                const kinds =
                  node.kind === "endpoint" || node.kind === "listing" ? [] : NEXT_KINDS[node.kind];
                return (
                  <li key={node.id} style={{ "--depth": depth } as CSSProperties}>
                    <button
                      type="button"
                      className="pnode"
                      data-selected={editing.selected === node.id || undefined}
                      data-state={nodeLine?.state}
                      onClick={() => {
                        editing.select(node.id);
                      }}
                    >
                      {node.kind === "endpoint" ? (
                        <SiteMark icon={project.icon} />
                      ) : (
                        <Mark logo={logoFor(node)} />
                      )}
                      <span className="pnode-text">
                        <span className="pnode-top">
                          <span className="pnode-kind">{KIND_LABELS[node.kind]}</span>
                          {node.kind === "endpoint" ? null : (
                            <span className="pnode-platform">{platformOf(node)}</span>
                          )}
                        </span>
                        <span className="pnode-name">{node.label}</span>
                        {nodeLine === null ? null : (
                          <span className="pline" data-state={nodeLine.state}>
                            <StateIcon tone={nodeLine.tone} className="pline-icon" />
                            {nodeLine.text}
                          </span>
                        )}
                      </span>
                    </button>
                    {node.attached
                      .filter((item) => item.kind === "heartbeat" || item.kind === "schedule")
                      .map((item) => (
                        <PhoneAttached
                          key={item.id}
                          item={item}
                          parent={node}
                          selected={
                            item.kind === "heartbeat" && editing.selected === `heartbeat:${item.id}`
                          }
                          onSelect={() => {
                            if (item.kind === "heartbeat") editing.select(`heartbeat:${item.id}`);
                            else editing.select(node.id);
                          }}
                        />
                      ))}
                    {leaf && ref !== undefined && kinds.length > 0 ? (
                      node.kind === "repository" ? (
                        <button
                          type="button"
                          className="pnext"
                          onClick={() => {
                            add(ref, "delivery");
                          }}
                        >
                          <Icon name="plus" />
                          Add how it deploys
                        </button>
                      ) : (
                        <PhoneAdd at={ref} kinds={kinds} />
                      )
                    ) : null}
                  </li>
                );
              })}
            </ol>
          </section>
        );
      })}
      <AddProject />
    </div>
  );
}

function PhoneAdd({ at, kinds }: { at: NodeRef; kinds: readonly NodeKind[] }) {
  const add = useAdd();
  return (
    <div className="padd">
      {kinds.map((kind) => (
        <button
          key={kind}
          type="button"
          className="pnext"
          onClick={() => {
            add(at, kind);
          }}
        >
          <Icon name="plus" />
          {kind === "runtime" ? "Runtime" : ADDS[kind].label}
        </button>
      ))}
    </div>
  );
}
