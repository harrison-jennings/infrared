import { type IconTone, StateIcon } from "./StateIcon";

const ITEMS: readonly { tone: IconTone; label: string; meaning: string }[] = [
  { tone: "operational", label: "Operational", meaning: "passing its checks" },
  { tone: "suspect", label: "Suspect", meaning: "failed its last check, no incident yet" },
  { tone: "outage", label: "Outage", meaning: "failing repeatedly, incident open" },
  { tone: "none", label: "Not integrated or monitored", meaning: "or not checked yet" },
];

/**
 * The map's state icons with short labels, as in its heading. The fuller meaning of each is there
 * for screen readers.
 */
export function Legend({
  maintenance = false,
  failed = false,
  running = false,
}: {
  maintenance?: boolean;
  /** A delivery or CI on the map has failed. */
  failed?: boolean;
  /** A delivery or CI on the map is in progress. */
  running?: boolean;
}) {
  // "In maintenance", "Failed" and "Running" join the legend only while something on the map is.
  const items = [
    ...ITEMS.slice(0, 3),
    ...(maintenance
      ? [
          {
            tone: "maintenance" as const,
            label: "In maintenance",
            meaning: "planned work, no incidents or alerts",
          },
        ]
      : []),
    ...(failed
      ? [{ tone: "failed" as const, label: "Failed", meaning: "a deploy or CI run failed" }]
      : []),
    ...(running
      ? [{ tone: "running" as const, label: "Running", meaning: "a deploy or CI run in progress" }]
      : []),
    ...ITEMS.slice(3),
  ];
  return (
    <ul className="legend" aria-label="State legend">
      {items.map((item) => (
        <li key={item.tone} data-tone={item.tone}>
          <StateIcon tone={item.tone} />
          {item.label}
          <span className="visually-hidden">: {item.meaning}</span>
        </li>
      ))}
    </ul>
  );
}
