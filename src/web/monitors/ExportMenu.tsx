import { useEffect, useRef } from "react";
import { Link } from "react-router";
import type {
  HeartbeatStatsResponse,
  MonitorStatsResponse,
  MonitorSummary,
  StatsWindow,
} from "../../shared/api";
import { heartbeatsCsv, statsCsv } from "./export";

/** Saves text as a file. */
function download(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/** Today's date on the viewer's clock, for file names: "2026-11-23". */
function today(): string {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

/**
 * Exports for the chosen window: every monitor's figures as CSV, every heartbeat's as another when
 * there are any, or a summary laid out for printing or saving as a PDF.
 */
export function ExportMenu({
  window,
  monitors,
  stats,
  heartbeats,
}: {
  window: StatsWindow;
  monitors: readonly MonitorSummary[];
  stats: MonitorStatsResponse | undefined;
  heartbeats: HeartbeatStatsResponse | undefined;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  // Close on a click outside or Escape, as a menu should.
  useEffect(() => {
    function close(event: Event) {
      const element = menu.current;
      if (!element?.open) return;
      if (event instanceof KeyboardEvent) {
        if (event.key !== "Escape") return;
        element.open = false;
        element.querySelector("summary")?.focus();
        return;
      }
      if (!element.contains(event.target as Node)) element.open = false;
    }
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, []);

  return (
    <details ref={menu} className="export-menu">
      <summary>
        <svg
          viewBox="0 0 16 16"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M8 2.5v7.5M4.75 6.75 8 10l3.25-3.25M3 12.5h10" />
        </svg>
        Export
      </summary>
      <div className="export-panel">
        <button
          type="button"
          disabled={stats?.window !== window}
          onClick={() => {
            if (stats === undefined) return;
            download(`infrared-monitors-${window}-${today()}.csv`, statsCsv(monitors, stats));
            if (menu.current !== null) menu.current.open = false;
          }}
        >
          <strong>CSV</strong>
          <span>Every monitor&rsquo;s figures for this range</span>
        </button>
        {heartbeats === undefined || heartbeats.heartbeats.length === 0 ? null : (
          <button
            type="button"
            disabled={heartbeats.window !== window}
            onClick={() => {
              download(`infrared-heartbeats-${window}-${today()}.csv`, heartbeatsCsv(heartbeats));
              if (menu.current !== null) menu.current.open = false;
            }}
          >
            <strong>Heartbeats CSV</strong>
            <span>How often each heartbeat reported on time in this range</span>
          </button>
        )}
        <Link to={`/summary?window=${window}`}>
          <strong>Printable summary</strong>
          <span>To print or save as a PDF</span>
        </Link>
      </div>
    </details>
  );
}
