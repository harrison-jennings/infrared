import type { HeartbeatShownState } from "../../shared/api";

const HEART =
  "M8 14.2c-.3 0-6.4-3.6-6.4-8.4A3.6 3.6 0 0 1 8 3.75a3.6 3.6 0 0 1 6.4 2.05c0 4.8-6.1 8.4-6.4 8.4z";

/**
 * A heartbeat's state as a heart: solid, in the colour of the text around it, or an outline until
 * its first report. Only a running heart beats, and not under reduced motion.
 */
export function HeartIcon({
  state,
  className = "heart",
}: {
  state: HeartbeatShownState;
  className?: string;
}) {
  return (
    <svg
      className={className}
      data-heart={state}
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
    >
      <path className="heart-shape" d={HEART} />
    </svg>
  );
}
