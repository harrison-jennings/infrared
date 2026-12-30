/**
 * The builder's state: topology.yml as text, the one source of truth, kept in this browser; what
 * it holds, its issues and its map, worked out from the text; and where the person is. The form
 * changes the text through edits (doc.ts), the YAML tab changes it directly, and both see the same
 * file. While the text doesn't parse, the form and the map keep the last version that did.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { edit, parse, type Edit, type Parsed } from "./doc.ts";
import { nodesOf, objects, projectsOf, type JsonObject, type Path } from "./draft.ts";
import type { CompiledTopology } from "../../../src/shared/topology.ts";
import { checkTopology, type Issue, type Step } from "./issues.ts";
import { mapModel, type MapModel } from "./views.ts";

export const STEPS: readonly { id: Step; label: string; optional?: boolean }[] = [
  { id: "projects", label: "Projects" },
  { id: "map", label: "Map" },
  { id: "heartbeats", label: "Heartbeats", optional: true },
  { id: "settings", label: "Settings" },
  { id: "review", label: "Review" },
];

export type View = "map" | "yaml" | "access";

/** What's selected: a node on the map, a heartbeat, a project to edit, or nothing. */
export type Selection =
  | { kind: "node"; project: number; node: number }
  | { kind: "heartbeat"; heartbeat: number }
  | { kind: "project"; project: number }
  | null;

interface Saved {
  text: string;
  step: Step;
  visited: Step[];
  revealed: Step[];
}

const KEY = "infrared-builder";

function load(): Saved | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw === null) return null;
    const saved = JSON.parse(raw) as Partial<Saved>;
    if (typeof saved.text !== "string") return null;
    return {
      text: saved.text,
      step: STEPS.find((one) => one.id === saved.step)?.id ?? "projects",
      visited: (saved.visited ?? []).filter((one) => STEPS.some((step) => step.id === one)),
      revealed: (saved.revealed ?? []).filter((one) => STEPS.some((step) => step.id === one)),
    };
  } catch {
    return null;
  }
}

/** Whether this browser holds a draft already. */
export function hasDraft(): boolean {
  return load() !== null;
}

function save(saved: Saved | null) {
  try {
    if (saved === null) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, JSON.stringify(saved));
  } catch {
    // Storage is full or refused: the draft lives as long as the page.
  }
}

export interface Builder {
  /** Null on the start screen, before a draft is begun. */
  text: string | null;
  parsed: Parsed | null;
  /** What the form and map show: the file as data, or the last version that parsed. */
  data: JsonObject;
  issues: Issue[];
  valid: boolean;
  /** The topology, compiled, while it's valid. */
  compiled: CompiledTopology | null;
  /** A line of the YAML tab asked to be shown, and a count so the same line can be asked again. */
  focus: { line: number; at: number } | null;
  showLine: (line: number) => void;
  model: MapModel;
  step: Step;
  visited: ReadonlySet<Step>;
  /** Steps whose missing fields show: checked by Next, or everything in an opened file. */
  revealed: ReadonlySet<Step>;
  view: View;
  selection: Selection;
  /** Begins a draft from this text, on this step. */
  begin: (text: string, step: Step, reveal?: boolean) => void;
  /** Back to the start screen, the draft cleared. */
  clear: () => void;
  /** The YAML tab's edit. */
  setText: (text: string) => void;
  /** The form's edits, made to the file in place. */
  apply: (edits: readonly Edit[]) => void;
  set: (path: Path, value: JsonObject[string] | undefined) => void;
  go: (step: Step) => void;
  reveal: (step: Step) => void;
  setView: (view: View) => void;
  select: (selection: Selection) => void;
}

const Context = createContext<Builder | null>(null);

export function useBuilder(): Builder {
  const builder = useContext(Context);
  if (builder === null) throw new Error("useBuilder outside the builder");
  return builder;
}

export function BuilderProvider({
  children,
  initial,
}: {
  children: ReactNode;
  initial: string | null;
}) {
  const [saved] = useState(load);
  const [text, setTextState] = useState<string | null>(initial ?? saved?.text ?? null);
  const [step, setStep] = useState<Step>(initial === null ? (saved?.step ?? "projects") : "map");
  const [visited, setVisited] = useState<ReadonlySet<Step>>(
    () => new Set(initial === null ? (saved?.visited ?? []) : ["projects", "map"]),
  );
  const [revealed, setRevealed] = useState<ReadonlySet<Step>>(
    () => new Set(initial === null ? (saved?.revealed ?? []) : []),
  );
  const [view, setView] = useState<View>("map");
  const [selection, setSelection] = useState<Selection>(null);
  const [focus, setFocus] = useState<{ line: number; at: number } | null>(null);
  // While the YAML doesn't parse, the form and map keep the last version that did.
  const [lastGood, setLastGood] = useState<JsonObject>({});
  const parsed = useMemo(() => (text === null ? null : parse(text)), [text]);
  if (parsed?.data != null && parsed.data !== lastGood) setLastGood(parsed.data);
  const data = parsed?.data ?? lastGood;
  const checked = useMemo(
    () => (parsed === null ? { issues: [], compiled: null } : checkTopology(parsed)),
    [parsed],
  );
  const model = useMemo(() => mapModel(data, checked.issues), [data, checked.issues]);

  useEffect(() => {
    save(text === null ? null : { text, step, visited: [...visited], revealed: [...revealed] });
  }, [text, step, visited, revealed]);

  const apply = useCallback((edits: readonly Edit[]) => {
    if (edits.length === 0) return;
    setTextState((current) => (current === null ? current : edit(current, edits)));
  }, []);

  const builder: Builder = {
    text,
    parsed,
    data,
    issues: checked.issues,
    valid: parsed?.error === null && checked.issues.length === 0,
    compiled: checked.compiled,
    focus,
    showLine: (line) => {
      setView("yaml");
      setFocus((current) => ({ line, at: (current?.at ?? 0) + 1 }));
    },
    model,
    step,
    visited,
    revealed,
    view,
    selection,
    begin: (next, at, reveal = false) => {
      setTextState(next);
      setStep(at);
      // Opening a draft at a later step counts the steps before it as seen.
      const upTo = STEPS.findIndex((one) => one.id === at);
      setVisited(new Set(STEPS.slice(0, upTo + 1).map((one) => one.id)));
      setRevealed(new Set(reveal ? STEPS.map((one) => one.id) : []));
      setSelection(null);
      setView(reveal ? "yaml" : "map");
    },
    clear: () => {
      setTextState(null);
      setStep("projects");
      setVisited(new Set());
      setRevealed(new Set());
      setSelection(null);
      setView("map");
    },
    setText: (next) => {
      setTextState(next);
    },
    apply,
    set: (path, value) => {
      apply([{ path, value }]);
    },
    go: (next) => {
      setStep(next);
      setVisited((current) => new Set([...current, next]));
      setSelection((current) =>
        current === null ||
        (current.kind === "node" && next === "map") ||
        (current.kind === "project" && next === "projects") ||
        (current.kind === "heartbeat" && next === "heartbeats")
          ? current
          : null,
      );
      if (next === "review") setRevealed(new Set(STEPS.map((one) => one.id)));
    },
    reveal: (at) => {
      setRevealed((current) => new Set([...current, at]));
    },
    setView,
    select: setSelection,
  };
  return <Context.Provider value={builder}>{children}</Context.Provider>;
}

/** The issues on a step, and whether they show yet. */
export function stepIssues(builder: Builder, step: Step): Issue[] {
  return builder.issues.filter((one) => one.step === step);
}

/**
 * A step is done once something's been done on it and nothing there needs fixing: the map has more
 * than its repositories, there's a heartbeat, and Settings has been looked over and left.
 */
export function stepDone(builder: Builder, step: Step): boolean {
  if (!builder.visited.has(step) || step === "review") return false;
  if (builder.parsed?.error != null) return false;
  if (stepIssues(builder, step).length > 0) return false;
  const data = builder.data;
  switch (step) {
    case "projects":
      return projectsOf(data).length > 0;
    case "map":
      return (
        projectsOf(data).length > 0 && projectsOf(data).every((one) => nodesOf(one).length > 1)
      );
    case "heartbeats":
      return objects(data.heartbeats).length > 0;
    case "settings":
      return builder.step !== "settings";
  }
}
