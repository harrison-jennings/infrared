import { lazy, type RefObject, Suspense, useEffect, useMemo, useRef } from "react";
import type { ProviderTileView, TopologyProjectView, TopologyResponse } from "../../shared/api";
import type { ProviderId } from "../../shared/providers";
import type { ApiState } from "../api";
import { Legend } from "../components/Legend";
import { Loadable } from "../components/Loadable";
import { ProjectPaths } from "../components/ProjectPaths";
import { Segmented } from "../components/Segmented";
import { usePrefersReducedMotion, useMediaQuery, useStoredChoice } from "../preferences";
import { FlowMap } from "./FlowMap";
import { ProvidersBlock } from "./ProvidersBlock";
import type { NodeStyle } from "../topology/nodes";
import {
  type ChangeTrace,
  type EcosystemFilter,
  filterEcosystem,
  isFiltering,
  NO_FILTER,
  projectsByStatus,
  type StatusFilter,
  withTrace,
} from "./filter";

// The canvas and its library load only when the canvas is shown.
const TopologyCanvas = lazy(() => import("../topology/TopologyCanvas"));

const NODE_STYLES: readonly NodeStyle[] = ["detailed", "compact"];

const STATUS_OPTIONS: readonly { value: StatusFilter; label: string }[] = [
  { value: "any", label: "Any" },
  { value: "outage", label: "Outage" },
  { value: "suspect", label: "Suspect" },
  { value: "operational", label: "Operational" },
  { value: "maintenance", label: "In maintenance" },
  { value: "unknown", label: "Unknown" },
];

/** Search and status filter for the ecosystem. Press / anywhere on the page to search. */
function FilterBar({
  filter,
  onChange,
  projects,
  tiles,
  shown,
  barRef,
}: {
  filter: EcosystemFilter;
  onChange: (filter: EcosystemFilter) => void;
  projects: readonly TopologyProjectView[];
  tiles: readonly ProviderTileView[];
  shown: number;
  barRef: RefObject<HTMLDivElement | null>;
}) {
  const search = useRef<HTMLInputElement>(null);
  const counts = useMemo(() => projectsByStatus(projects), [projects]);
  const provider = tiles.find((tile) => tile.provider === filter.provider);
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target !== null &&
        (/^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName) || target.isContentEditable)
      )
        return;
      event.preventDefault();
      search.current?.focus();
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  return (
    <div ref={barRef} className="filter-bar" role="search" aria-label="Filter the map">
      <label className="search-field">
        <svg
          viewBox="0 0 16 16"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
        >
          <circle cx="7" cy="7" r="4.75" />
          <path d="M10.5 10.5L14 14" />
        </svg>
        <input
          ref={search}
          type="search"
          value={filter.query}
          placeholder="Search projects and nodes"
          aria-label="Search projects and nodes"
          aria-keyshortcuts="/"
          autoComplete="off"
          onChange={(event) => {
            onChange({ ...filter, query: event.target.value });
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && filter.query !== "") onChange({ ...filter, query: "" });
          }}
        />
        <kbd aria-hidden="true">/</kbd>
      </label>
      <label className="select-field" data-active={filter.status !== "any"}>
        <span>Status</span>
        <select
          value={filter.status}
          onChange={(event) => {
            onChange({ ...filter, status: event.target.value as StatusFilter });
          }}
        >
          {STATUS_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.value === "any"
                ? option.label
                : `${option.label} (${String(counts[option.value])})`}
            </option>
          ))}
        </select>
      </label>
      {provider === undefined ? null : (
        <button
          type="button"
          className="filter-chip"
          aria-label={`Stop showing only nodes on ${provider.name}`}
          onClick={() => {
            onChange({ ...filter, provider: null });
          }}
        >
          On {provider.name}
          <svg
            viewBox="0 0 16 16"
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          >
            <path d="M5 5l6 6M11 5l-6 6" />
          </svg>
        </button>
      )}
      {isFiltering(filter) ? (
        <>
          <span className="filter-result" aria-live="polite">
            Showing {shown} of {projects.length}
          </span>
          <button
            type="button"
            className="filter-clear"
            onClick={() => {
              onChange(NO_FILTER);
            }}
          >
            Clear filters
          </button>
        </>
      ) : null}
    </div>
  );
}

/**
 * Every project as a map on wide screens, or as a column of nodes on phones, narrowed by search and
 * status. Projects stay when any of their nodes match; the rest of their nodes fade back.
 */
export function Ecosystem({
  topology,
  filter,
  onFilterChange,
  sectionRef,
  trace = null,
}: {
  topology: ApiState<TopologyResponse>;
  /** A change whose panel is open: its nodes light up and the rest of its project fades back. */
  trace?: ChangeTrace | null;
  filter: EcosystemFilter;
  onFilterChange: (filter: EcosystemFilter) => void;
  sectionRef: RefObject<HTMLElement | null>;
}) {
  // Phones get the columns; the canvas needs room.
  const wide = useMediaQuery("(min-width: 900px)");
  const [nodeStyle, setNodeStyle] = useStoredChoice(
    "infrared.ecosystem.nodes",
    NODE_STYLES,
    "detailed",
  );
  const all = topology.data?.projects;
  const filtered = useMemo(
    () => (all === undefined ? null : withTrace(filterEcosystem(all, filter), trace)),
    [all, filter, trace],
  );
  const tiles = topology.data?.providers.tiles ?? [];
  const failing = useMemo(
    () =>
      new Set(
        (all ?? []).flatMap((project) =>
          project.nodes.flatMap((node) =>
            node.delivery !== null && "state" in node.delivery && node.delivery.state === "failed"
              ? [node.id]
              : [],
          ),
        ),
      ),
    [all],
  );
  const bar = useRef<HTMLDivElement>(null);
  const reducedMotion = usePrefersReducedMotion();
  // Showing a provider on the map filters it and brings the filtered map into view.
  function showProvider(provider: ProviderId | null) {
    onFilterChange({ ...filter, provider });
    const element = bar.current;
    if (provider === null || element === null) return;
    const top = element.getBoundingClientRect().top;
    if (top < 0 || top > window.innerHeight * 0.6) {
      element.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
    }
  }

  return (
    <section ref={sectionRef} className="ecosystem" aria-labelledby="ecosystem-heading">
      <div className="section-head">
        <h2 id="ecosystem-heading">Map</h2>
        {all === undefined ? null : <span className="section-count">{all.length} projects</span>}
        <Legend
          maintenance={(all ?? []).some((project) =>
            project.nodes.some((node) => node.state?.runtimeState === "maintenance"),
          )}
          failed={failing.size > 0}
          running={(all ?? []).some((project) =>
            project.nodes.some(
              (node) =>
                node.delivery !== null &&
                "state" in node.delivery &&
                (node.delivery.state === "running" || node.delivery.state === "queued"),
            ),
          )}
        />
        {wide ? (
          <div className="toolbar">
            <Segmented
              label="Node detail"
              value={nodeStyle}
              onChange={setNodeStyle}
              options={[
                { value: "detailed", label: "Detailed" },
                { value: "compact", label: "Compact" },
              ]}
            />
          </div>
        ) : null}
      </div>
      <ProvidersBlock
        tiles={tiles}
        provider={filter.provider}
        onProvider={showProvider}
        failing={failing}
      />
      {all === undefined || filtered === null ? null : (
        <FilterBar
          filter={filter}
          onChange={onFilterChange}
          projects={all}
          tiles={tiles}
          shown={filtered.projects.length}
          barRef={bar}
        />
      )}
      <Loadable state={topology}>
        {() =>
          filtered === null ? null : filtered.projects.length === 0 ? (
            <div className="filter-empty">
              <strong>
                Nothing matches
                {filter.query.trim() === "" ? "" : ` “${filter.query.trim()}”`}
              </strong>
              <span>Try another search, or clear the filters to see every project.</span>
              <button
                type="button"
                className="filter-clear"
                onClick={() => {
                  onFilterChange(NO_FILTER);
                }}
              >
                Clear filters
              </button>
            </div>
          ) : wide ? (
            <>
              <Suspense fallback={<p className="muted">Loading the map…</p>}>
                <TopologyCanvas
                  projects={filtered.projects}
                  monitoring={topology.data?.monitoring}
                  nodeStyle={nodeStyle}
                  dimmed={filtered.dimmed}
                  highlighted={filtered.highlighted}
                />
              </Suspense>
              {/* The same paths as text, for screen readers; the map's nodes stay the links. */}
              <div className="visually-hidden">
                <h3>Map as text</h3>
                {filtered.projects.map((project) => (
                  <div key={project.id}>
                    <h4>{project.label}</h4>
                    <ProjectPaths project={project} />
                  </div>
                ))}
              </div>
            </>
          ) : (
            <FlowMap
              projects={filtered.projects}
              monitoring={topology.data?.monitoring}
              dimmed={filtered.dimmed}
              highlighted={filtered.highlighted}
            />
          )
        }
      </Loadable>
    </section>
  );
}
