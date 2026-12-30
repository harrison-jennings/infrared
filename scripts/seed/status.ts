/**
 * A sample public status snapshot for the status Worker's Previews and local development, to match
 * the sample database: an open outage with written updates, a resolved incident today, maintenance
 * in progress and one upcoming window. Monitors without a public block appear under their dashboard
 * labels, grouped by project, so a Preview shows something before any are made public.
 */
import type { PublicComponent, PublicGroup, PublicSnapshot } from "../../src/shared/status.ts";
import type { CompiledTopology } from "../../src/shared/topology.ts";

const MINUTE = 60_000;
const DAY = 86_400_000;

/** Minutes down on some past days, by monitor, as days ago. */
const PAST_OUTAGES: Record<string, Record<number, number>> = {
  "atlas-site": { 29: 22 },
  "design-system": { 9: 18 },
  inkwell: { 13: 38 },
  "compass-docs": { 21: 72, 0: 14 },
};
const OPEN_OUTAGE = "inkwell";
const IN_MAINTENANCE = "relay";

export function sampleSnapshot(topology: CompiledTopology, now: number): PublicSnapshot {
  const monitors = topology.monitors.filter((monitor) => monitor.enabled);
  const groups: PublicGroup[] = [];
  const today = new Date(now).toISOString().slice(0, 10);
  const minutesToday = (now % DAY) / MINUTE;

  for (const monitor of monitors) {
    const project = topology.projects.find((candidate) => candidate.id === monitor.project);
    const siblings = monitors.filter((other) => other.project === monitor.project).length;
    const groupName =
      monitor.public === null
        ? siblings > 1
          ? (project?.label ?? null)
          : null
        : monitor.public.group;
    const outages = PAST_OUTAGES[monitor.id] ?? {};
    const days = Array.from({ length: 90 }, (_, index) => {
      const ago = 89 - index;
      const down =
        ago === 0 && monitor.id === OPEN_OUTAGE ? Math.min(25, minutesToday) : (outages[ago] ?? 0);
      const maintenance =
        ago === 0 && monitor.id === IN_MAINTENANCE ? Math.min(20, minutesToday) : 0;
      const observed = ago === 0 ? Math.max(1, minutesToday - maintenance) : 1440 - maintenance;
      return {
        date: ago === 0 ? today : new Date(now - ago * DAY).toISOString().slice(0, 10),
        availability: Math.max(0, 1 - down / observed),
        downMinutes: Math.round(down),
        maintenanceMinutes: Math.round(maintenance),
      };
    });
    const component: PublicComponent = {
      name: monitor.public?.name ?? monitor.label,
      link: monitor.public?.link ?? null,
      icon: project?.icon ?? null,
      state:
        monitor.id === OPEN_OUTAGE
          ? "outage"
          : monitor.id === IN_MAINTENANCE
            ? "maintenance"
            : "operational",
      uptime: days.reduce((sum, day) => sum + day.availability, 0) / days.length,
      days,
    };
    const existing = groupName === null ? undefined : groups.find((g) => g.name === groupName);
    if (existing === undefined) groups.push({ name: groupName, components: [component] });
    else existing.components.push(component);
  }
  const order = groups.flatMap((group) => group.components);
  // Positions count through groups in display order.
  const positionOf = (id: string): number => {
    const monitor = monitors.find((candidate) => candidate.id === id);
    const name = monitor?.public?.name ?? monitor?.label;
    return order.findIndex((component) => component.name === name);
  };

  const at = (minutesAgo: number) => new Date(now - minutesAgo * MINUTE).toISOString();
  const incidents: PublicSnapshot["incidents"] = [];
  if (monitors.some((monitor) => monitor.id === OPEN_OUTAGE)) {
    incidents.push({
      component: positionOf(OPEN_OUTAGE),
      startedAt: at(25),
      resolvedAt: null,
      updates: [
        {
          status: "identified",
          message: "The last deploy left the site without a route. We’re rolling it back now.",
          at: at(10),
        },
        {
          status: "investigating",
          message: "The site isn’t answering. We’re looking into it.",
          at: at(19),
        },
      ],
    });
  }
  if (monitors.some((monitor) => monitor.id === "compass-docs")) {
    incidents.push({
      component: positionOf("compass-docs"),
      startedAt: at(400),
      resolvedAt: at(386),
      updates: [
        {
          status: "resolved",
          message: "Its host restarted and it’s back to normal. Nothing was lost.",
          at: at(380),
        },
        {
          status: "investigating",
          message: "The API reference is slow to respond. We’re looking into it.",
          at: at(396),
        },
      ],
    });
  }

  const maintenance: PublicSnapshot["maintenance"] = [];
  if (monitors.some((monitor) => monitor.id === IN_MAINTENANCE)) {
    maintenance.push({
      title: "Container upgrade",
      note: "Rolling the tagging server to the new container image.",
      startsAt: at(20),
      endsAt: at(-25),
      components: [positionOf(IN_MAINTENANCE)],
    });
  }
  const dns = ["atlas-site", "design-system", "compass-docs"].map(positionOf).filter((p) => p >= 0);
  if (dns.length > 0) {
    maintenance.push({
      title: "DNS provider change",
      note: "Brief interruptions are possible while the nameservers change.",
      startsAt: at(-7 * 24 * 60),
      endsAt: at(-7 * 24 * 60 - 60),
      components: dns.sort((a, b) => a - b),
    });
  }

  const page = topology.statusPage;
  return {
    version: 1,
    generatedAt: new Date(now).toISOString(),
    page: {
      title: page?.title ?? "Sample status page",
      link: page?.link ?? null,
      icon: page?.icon ?? null,
      timeZone: page?.timeZone ?? "UTC",
      profiles: page?.profiles ?? [],
    },
    groups,
    incidents,
    maintenance,
  };
}
