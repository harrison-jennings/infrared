/** The states an icon can show; see StateIcon for the shape each one draws. */
export type IconTone =
  | "operational"
  | "suspect"
  | "attention"
  | "outage"
  | "maintenance"
  | "paused"
  | "none"
  | "failed"
  | "running"
  | "queued"
  | "cancelled"
  | "commit"
  | "stale";
