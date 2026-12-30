import { Suspense, type ReactNode } from "react";
import { NavLink, Outlet } from "react-router";
import { useSummary } from "../summary";
import { appConfig } from "../app-config";
import { Banners } from "./Banners";
import { HotSpotMark, Wordmark } from "./Brand";
import { NextCheck } from "./NextCheck";
import { ThemeToggle } from "./ThemeToggle";

function NavItem({
  to,
  label,
  children,
}: {
  to: string;
  label?: string | undefined;
  children: ReactNode;
}) {
  return (
    <NavLink to={to} end={to === "/"} className="nav-link" aria-label={label}>
      {children}
    </NavLink>
  );
}

export function Layout() {
  const summary = useSummary();
  const openIncidents = summary.data?.openIncidents ?? 0;

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      {appConfig().topBar}
      <header className="site-header">
        <NavLink to="/" className="lockup" aria-label="infrared, ground control for your stack">
          <HotSpotMark />
          <span className="lockup-text" aria-hidden="true">
            <Wordmark />
            <span className="tagline">Ground control for your stack</span>
          </span>
        </NavLink>
        <nav className="main-nav" aria-label="Main">
          <NavItem to="/">Control Room</NavItem>
          <NavItem to="/monitors">Monitors</NavItem>
          <NavItem
            to="/incidents"
            label={openIncidents > 0 ? `Incidents, ${String(openIncidents)} open` : undefined}
          >
            Incidents
            {openIncidents > 0 ? <span className="nav-count">{openIncidents}</span> : null}
          </NavItem>
          <NavItem to="/system">System</NavItem>
        </nav>
        <div className="header-end">
          <NextCheck />
          <ThemeToggle />
        </div>
      </header>
      <Banners />
      <main id="main" tabIndex={-1}>
        <Suspense fallback={<p className="muted">Loading…</p>}>
          <Outlet />
        </Suspense>
      </main>
    </>
  );
}
