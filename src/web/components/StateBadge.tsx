import type { RuntimeState } from "../../shared/state";
import { STATE_LABELS } from "../format";

/** Shape and text carry the state as well as colour, so it never relies on colour alone. */
const STATE_SYMBOLS: Record<RuntimeState, string> = {
  operational: "●",
  suspect: "◐",
  degraded: "◐",
  outage: "▲",
  maintenance: "■",
  unknown: "○",
};

export function StateBadge({
  state,
  recovering = false,
}: {
  state: RuntimeState;
  recovering?: boolean;
}) {
  return (
    <span className={`state state-${state}`}>
      <span aria-hidden="true" className="state-symbol">
        {STATE_SYMBOLS[state]}
      </span>
      {STATE_LABELS[state]}
      {recovering ? <span className="state-detail"> · recovering</span> : null}
    </span>
  );
}

export function NotIntegrated({ label }: { label: string }) {
  return (
    <span className="not-integrated">
      {label}: <span>not integrated</span>
    </span>
  );
}
