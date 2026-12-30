import { describe, expect, it } from "vitest";
import type { IncidentUpdateView, MonitorStats } from "../../shared/api";
import type { PublicDay } from "../../shared/status";
import {
  buildSnapshot,
  daysFromStats,
  type ListedMonitor,
  publicState,
  refreshToday,
  type SnapshotSource,
  zoneOffsetMinutes,
} from "./snapshot";

const NOW = Date.parse("2026-11-28T12:08:00Z");

function day(date: string, availability: number | null = 1): PublicDay {
  return { date, availability, downMinutes: 0, maintenanceMinutes: 0 };
}

function listed(
  monitorId: string,
  name: string,
  group: string | null,
  link: string | null = null,
): ListedMonitor {
  return {
    monitorId,
    listing: { name, group, link },
    icon: `/icons/${name.toLowerCase().replace(/\s+/g, "-")}.svg`,
  };
}

function update(
  kind: "update" | "note",
  message: string,
  createdAt: string,
  status: IncidentUpdateView["status"] = kind === "note" ? null : "identified",
): IncidentUpdateView {
  return { id: `u-${message}`, kind, status, message, createdAt, editedAt: null };
}

/** A source full of things that must never be public, alongside the things that may. */
function source(overrides: Partial<SnapshotSource> = {}): SnapshotSource {
  return {
    now: NOW,
    settings: {
      title: "example.com",
      link: "https://www.example.com/",
      icon: "/icons/example.svg",
      timeZone: "Australia/Sydney",
      profiles: [{ platform: "github", url: "https://github.com/example" }],
    },
    listed: [
      listed("site-monitor", "Website", "example.com", "https://www.example.com/"),
      listed("inkwell-health", "Inkwell", null),
      listed("design-monitor", "Design system", "example.com"),
    ],
    states: new Map([
      ["site-monitor", "suspect"],
      ["inkwell-health", "outage"],
      ["design-monitor", "maintenance"],
    ]),
    openIncidents: new Set(["inkwell-health"]),
    inMaintenance: new Set(["design-monitor"]),
    history: new Map([
      ["site-monitor", { days: [day("2026-11-27"), day("2026-11-28", 0.98)], uptime: 0.99 }],
      ["inkwell-health", { days: [day("2026-11-28", null)], uptime: null }],
    ]),
    incidents: [
      {
        monitorId: "inkwell-health",
        openedAt: "2026-11-28T11:43:00.000Z",
        recoveredAt: null,
        updates: [
          update("update", "Looking into it.", "2026-11-28T11:49:00.000Z", "investigating"),
          update("note", "SECRET: rollback build 3f2a9c1", "2026-11-28T11:55:00.000Z"),
          update("update", "Rolling back.", "2026-11-28T11:58:00.000Z"),
        ],
      },
      {
        monitorId: "not-listed",
        openedAt: "2026-11-27T01:00:00.000Z",
        recoveredAt: "2026-11-27T01:10:00.000Z",
        updates: [update("update", "Private monitor", "2026-11-27T01:05:00.000Z")],
      },
    ],
    maintenance: [
      {
        title: "Moving to a new Worker",
        note: null,
        startsAt: "2026-11-28T11:45:00.000Z",
        endsAt: "2026-11-28T12:30:00.000Z",
        monitorIds: ["design-monitor", "not-listed"],
      },
      {
        title: "Only private monitors",
        note: null,
        startsAt: "2026-11-29T01:00:00.000Z",
        endsAt: "2026-11-29T02:00:00.000Z",
        monitorIds: ["not-listed"],
      },
    ],
    ...overrides,
  };
}

/**
 * Every key the snapshot may contain, by its path with array positions as []. Anything else fails:
 * adding a field to the public page means adding it here, on purpose.
 */
const ALLOWED_PATHS = new Set([
  "version",
  "generatedAt",
  "page",
  "page.title",
  "page.link",
  "page.icon",
  "page.timeZone",
  "page.profiles",
  "page.profiles[]",
  "page.profiles[].platform",
  "page.profiles[].url",
  "groups",
  "groups[]",
  "groups[].name",
  "groups[].components",
  "groups[].components[]",
  "groups[].components[].name",
  "groups[].components[].link",
  "groups[].components[].icon",
  "groups[].components[].state",
  "groups[].components[].uptime",
  "groups[].components[].days",
  "groups[].components[].days[]",
  "groups[].components[].days[].date",
  "groups[].components[].days[].availability",
  "groups[].components[].days[].downMinutes",
  "groups[].components[].days[].maintenanceMinutes",
  "incidents",
  "incidents[]",
  "incidents[].component",
  "incidents[].startedAt",
  "incidents[].resolvedAt",
  "incidents[].updates",
  "incidents[].updates[]",
  "incidents[].updates[].status",
  "incidents[].updates[].message",
  "incidents[].updates[].at",
  "maintenance",
  "maintenance[]",
  "maintenance[].title",
  "maintenance[].note",
  "maintenance[].startsAt",
  "maintenance[].endsAt",
  "maintenance[].components",
  "maintenance[].components[]",
]);

function paths(value: unknown, prefix = ""): string[] {
  if (Array.isArray(value)) {
    return [prefix, ...value.flatMap((item) => paths(item, `${prefix}[]`))];
  }
  if (value !== null && typeof value === "object") {
    return [
      ...(prefix === "" ? [] : [prefix]),
      ...Object.entries(value).flatMap(([key, item]) =>
        paths(item, prefix === "" ? key : `${prefix}.${key}`),
      ),
    ];
  }
  return [prefix];
}

describe("buildSnapshot", () => {
  it("contains only allowlisted fields", () => {
    const snapshot = buildSnapshot(source());
    const unexpected = [...new Set(paths(JSON.parse(JSON.stringify(snapshot))))].filter(
      (path) => !ALLOWED_PATHS.has(path),
    );
    expect(unexpected).toEqual([]);
  });

  it("leaves out notes, monitor IDs and anything about monitors that aren't listed", () => {
    const text = JSON.stringify(buildSnapshot(source()));
    for (const secret of [
      "SECRET",
      "3f2a9c1",
      "site-monitor",
      "inkwell-health",
      "design-monitor",
      "not-listed",
      "Private monitor",
      "Only private monitors",
    ]) {
      expect(text).not.toContain(secret);
    }
  });

  it("maps states as the public sees them", () => {
    expect(publicState("suspect", false, false)).toBe("operational");
    expect(publicState("degraded", false, false)).toBe("operational");
    expect(publicState("outage", true, false)).toBe("outage");
    expect(publicState("maintenance", false, true)).toBe("maintenance");
    // An incident open when a window began keeps its outage.
    expect(publicState("outage", true, true)).toBe("outage");
    expect(publicState(undefined, false, false)).toBe("none");
    expect(publicState("unknown", false, false)).toBe("none");
  });

  it("groups in topology order, standalone components in their own group", () => {
    const { groups } = buildSnapshot(source());
    expect(
      groups.map((group) => [group.name, group.components.map((component) => component.name)]),
    ).toEqual([
      ["example.com", ["Website", "Design system"]],
      [null, ["Inkwell"]],
    ]);
    expect(groups[0]?.components.map((component) => component.state)).toEqual([
      "operational",
      "maintenance",
    ]);
    expect(groups[1]?.components[0]?.state).toBe("outage");
  });

  it("points incidents and maintenance at components by display position", () => {
    const snapshot = buildSnapshot(source());
    // Website 0 and Design system 1 in the group, then Inkwell 2.
    expect(snapshot.incidents).toEqual([
      {
        component: 2,
        startedAt: "2026-11-28T11:43:00.000Z",
        resolvedAt: null,
        updates: [
          { status: "identified", message: "Rolling back.", at: "2026-11-28T11:58:00.000Z" },
          { status: "investigating", message: "Looking into it.", at: "2026-11-28T11:49:00.000Z" },
        ],
      },
    ]);
    expect(snapshot.maintenance).toEqual([
      {
        title: "Moving to a new Worker",
        note: null,
        startsAt: "2026-11-28T11:45:00.000Z",
        endsAt: "2026-11-28T12:30:00.000Z",
        components: [1],
      },
    ]);
  });

  it("lists open incidents first, then the newest", () => {
    const open = {
      monitorId: "site-monitor",
      openedAt: "2026-11-20T00:00:00.000Z",
      recoveredAt: null,
      updates: [],
    };
    const older = {
      ...open,
      openedAt: "2026-11-25T00:00:00.000Z",
      recoveredAt: "2026-11-25T00:10:00.000Z",
    };
    const newer = {
      ...open,
      openedAt: "2026-11-27T00:00:00.000Z",
      recoveredAt: "2026-11-27T00:10:00.000Z",
    };
    const { incidents } = buildSnapshot(source({ incidents: [older, open, newer] }));
    expect(incidents.map((incident) => incident.startedAt)).toEqual([
      open.openedAt,
      newer.openedAt,
      older.openedAt,
    ]);
  });
});

describe("zoneOffsetMinutes", () => {
  it("follows daylight saving", () => {
    expect(zoneOffsetMinutes("Australia/Sydney", Date.parse("2026-11-28T00:00:00Z"))).toBe(660);
    expect(zoneOffsetMinutes("Australia/Sydney", Date.parse("2026-06-28T00:00:00Z"))).toBe(600);
    expect(zoneOffsetMinutes("America/New_York", Date.parse("2026-06-28T00:00:00Z"))).toBe(-240);
    expect(zoneOffsetMinutes("UTC", NOW)).toBe(0);
  });
});

describe("daysFromStats", () => {
  it("names days by their local date, with no data on days without checks", () => {
    // Local midnight in Sydney (UTC+11) is 13:00 UTC the day before.
    const stats = {
      buckets: [
        {
          start: "2026-11-26T13:00Z",
          minutes: 1440,
          checks: 0,
          downMinutes: 0,
          maintenanceMinutes: 0,
        },
        {
          start: "2026-11-27T13:00Z",
          minutes: 1440,
          checks: 1440,
          downMinutes: 14.4,
          maintenanceMinutes: 0,
        },
        {
          start: "2026-11-28T13:00Z",
          minutes: 1440,
          checks: 60,
          downMinutes: 0,
          maintenanceMinutes: 30,
        },
      ],
    } as unknown as MonitorStats;
    const days = daysFromStats(stats, Date.parse("2026-11-28T15:00:00Z"), 660);
    expect(days.map((d) => d.date)).toEqual(["2026-11-27", "2026-11-28", "2026-11-29"]);
    expect(days[0]?.availability).toBeNull();
    expect(days[1]?.availability).toBeCloseTo(0.99, 5);
    expect(days[1]?.downMinutes).toBe(14);
    // Two hours in, half an hour of it maintenance: all of the observed 90 minutes were up.
    expect(days[2]).toEqual({
      date: "2026-11-29",
      availability: 1,
      downMinutes: 0,
      maintenanceMinutes: 30,
    });
  });
});

describe("refreshToday", () => {
  const start = Date.parse("2026-11-28T13:00:00Z");

  it("counts today's outage up to now, leaving maintenance out", () => {
    const now = start + 120 * 60_000;
    const refreshed = refreshToday(
      day("2026-11-29"),
      start,
      now,
      [{ openedAt: new Date(start + 60 * 60_000).toISOString(), recoveredAt: null }],
      [
        {
          openedAt: new Date(start + 90 * 60_000).toISOString(),
          recoveredAt: new Date(start + 100 * 60_000).toISOString(),
        },
      ],
      true,
    );
    // 60 minutes open, 10 of them in maintenance: 50 down out of 110 observed.
    expect(refreshed.downMinutes).toBe(50);
    expect(refreshed.maintenanceMinutes).toBe(10);
    expect(refreshed.availability).toBeCloseTo(1 - 50 / 110, 5);
  });

  it("keeps a day without data until the monitor has been checked", () => {
    expect(
      refreshToday(day("2026-11-29", null), start, start + 60_000, [], [], false).availability,
    ).toBeNull();
    expect(
      refreshToday(day("2026-11-29", null), start, start + 60_000, [], [], true).availability,
    ).toBe(1);
  });
});
