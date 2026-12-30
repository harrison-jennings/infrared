import { lazy, useEffect } from "react";
import { Route, Routes } from "react-router";
import { Layout } from "./components/Layout";
import { ControlRoom } from "./pages/ControlRoom";
import { NotFound } from "./pages/NotFound";
import { SummaryProvider } from "./summary";

// The Control Room is the page most visits open, so it ships in the main bundle. Every other page
// loads on its own, and all of them are fetched once the browser is idle so moving between pages
// doesn't wait on the network.
const pages = {
  project: () => import("./pages/ProjectPage").then((m) => ({ default: m.ProjectPage })),
  monitors: () => import("./pages/MonitorsPage").then((m) => ({ default: m.MonitorsPage })),
  monitor: () => import("./pages/MonitorDetail").then((m) => ({ default: m.MonitorDetail })),
  incidents: () => import("./pages/IncidentsPage").then((m) => ({ default: m.IncidentsPage })),
  incident: () => import("./pages/IncidentDetail").then((m) => ({ default: m.IncidentDetail })),
  summary: () => import("./pages/SummaryPage").then((m) => ({ default: m.SummaryPage })),
  system: () => import("./pages/SystemPage").then((m) => ({ default: m.SystemPage })),
};

const RELOADED_KEY = "infrared.reloadedForRelease";

// A tab left open across a release still asks for the old chunk names, which are gone. Reload once
// to pick up the new release, rather than leave the page blank.
function page<T>(load: () => Promise<T>): () => Promise<T> {
  return () =>
    load().then(
      (module) => {
        sessionStorage.removeItem(RELOADED_KEY);
        return module;
      },
      (error: unknown) => {
        if (sessionStorage.getItem(RELOADED_KEY) !== null) throw error;
        sessionStorage.setItem(RELOADED_KEY, "1");
        window.location.reload();
        return new Promise<T>(() => undefined);
      },
    );
}

const ProjectPage = lazy(page(pages.project));
const MonitorsPage = lazy(page(pages.monitors));
const MonitorDetail = lazy(page(pages.monitor));
const IncidentsPage = lazy(page(pages.incidents));
const IncidentDetail = lazy(page(pages.incident));
const SummaryPage = lazy(page(pages.summary));
const SystemPage = lazy(page(pages.system));

function usePrefetchPages() {
  useEffect(() => {
    const prefetch = () => {
      for (const load of Object.values(pages)) void load().catch(() => undefined);
    };
    if (typeof requestIdleCallback === "function") {
      const id = requestIdleCallback(prefetch, { timeout: 5000 });
      return () => {
        cancelIdleCallback(id);
      };
    }
    const id = setTimeout(prefetch, 2000);
    return () => {
      clearTimeout(id);
    };
  }, []);
}

export function App() {
  usePrefetchPages();
  return (
    <SummaryProvider>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<ControlRoom />} />
          <Route path="projects/:id" element={<ProjectPage />} />
          <Route path="monitors" element={<MonitorsPage />} />
          <Route path="monitors/:id" element={<MonitorDetail />} />
          <Route path="incidents" element={<IncidentsPage />} />
          <Route path="incidents/:id" element={<IncidentDetail />} />
          <Route path="summary" element={<SummaryPage />} />
          <Route path="system/:section?" element={<SystemPage />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </SummaryProvider>
  );
}
