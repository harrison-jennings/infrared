import {
  createContext,
  useContext,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Link } from "react-router";
import type { Tone } from "./describe";

/**
 * Whether the map's pieces link to their pages. The dashboard's do; the topology builder on the site
 * draws the same map with no pages behind it, so there each piece is a plain card.
 */
export const MapLinks = createContext(true);

/** Whether the map's pieces link anywhere, for what only makes sense as a link. */
export function useMapLinks(): boolean {
  return useContext(MapLinks);
}

/** A piece's line in the topology builder, in place of what infrared has read. */
export interface DraftLine {
  text: string;
  tone: Tone;
  /** Whether the topology sets it up fully, needs something more, or only shows it. */
  state: "ready" | "todo" | "shown";
}

/**
 * The topology builder's hold on the map: which piece is selected, each piece's line as the draft
 * sets it up, and what follows a node, such as its add button. Pieces are named by node ID, or
 * `project:` and the project's ID for a project's heading. The dashboard provides none.
 */
export interface MapEditing {
  selected: string | null;
  select: (id: string) => void;
  line: (id: string) => DraftLine | null;
  after?: (id: string) => ReactNode;
}

export const MapEditor = createContext<MapEditing | null>(null);

/** The builder's line for a piece, or null on the dashboard. */
export function useDraftLine(id: string): DraftLine | null {
  return useContext(MapEditor)?.line(id) ?? null;
}

/** What follows a node in the builder, such as its add button; nothing on the dashboard. */
export function useAfter(id: string): ReactNode {
  return useContext(MapEditor)?.after?.(id) ?? null;
}

/**
 * A link to a piece's page, or the same element without one where the map has no pages. In the
 * topology builder, a piece named by `edit` is a button that selects it.
 */
export function MapLink({
  to,
  children,
  edit,
  ...props
}: ComponentProps<typeof Link> & { edit?: string }) {
  const links = useContext(MapLinks);
  const editor = useContext(MapEditor);
  if (links) {
    return (
      <Link to={to} {...props}>
        {children}
      </Link>
    );
  }
  const { className, style, "aria-label": label } = props;
  const data = Object.fromEntries(Object.entries(props).filter(([key]) => key.startsWith("data-")));
  if (editor !== null && edit !== undefined) {
    const select = () => {
      editor.select(edit);
    };
    return (
      <div
        className={className}
        style={style}
        aria-label={label}
        role="button"
        tabIndex={0}
        aria-pressed={editor.selected === edit}
        data-selected={editor.selected === edit || undefined}
        data-draft={editor.line(edit)?.state}
        onClick={select}
        onKeyDown={(event: KeyboardEvent) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            select();
          }
        }}
        {...data}
      >
        {children}
      </div>
    );
  }
  return (
    <div className={className} style={style} aria-label={label} {...data}>
      {children}
    </div>
  );
}
