import { HOT_SPOT_DURATION, HOT_SPOT_POINTS, HOT_SPOT_SPLINES, HOT_SPOT_TIMES } from "../hot-spot";
import { usePrefersReducedMotion } from "../preferences";

/**
 * infrared's mark (hot-spot.ts), drawn in both themes' colours in one SVG; the stylesheet hides
 * the other theme's dots with `visibility`, so the animation's single clock keeps running when the
 * theme changes. With reduced motion the hot spot stays still.
 */
export function HotSpotMark({ size = 28 }: { size?: number }) {
  const still = usePrefersReducedMotion();
  return (
    <svg
      className="hot-spot"
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
      focusable="false"
    >
      <HotSpotDots theme="dark" still={still} />
      <HotSpotDots theme="light" still={still} />
    </svg>
  );
}

function HotSpotDots({ theme, still }: { theme: "dark" | "light"; still: boolean }) {
  return (
    <g className={`hot-spot-${theme}`}>
      {HOT_SPOT_POINTS.map((point) => {
        const fills = theme === "dark" ? point.fills : point.lightFills;
        return (
          <circle
            key={`${String(point.x)}-${String(point.y)}`}
            cx={point.x}
            cy={point.y}
            r={point.radii[0]}
            fill={fills[0]}
          >
            {still ? null : (
              <>
                <animate
                  attributeName="fill"
                  dur={HOT_SPOT_DURATION}
                  repeatCount="indefinite"
                  values={fills.join(";")}
                  keyTimes={HOT_SPOT_TIMES}
                  calcMode="spline"
                  keySplines={HOT_SPOT_SPLINES}
                />
                <animate
                  attributeName="r"
                  dur={HOT_SPOT_DURATION}
                  repeatCount="indefinite"
                  values={point.radii.join(";")}
                  keyTimes={HOT_SPOT_TIMES}
                  calcMode="spline"
                  keySplines={HOT_SPOT_SPLINES}
                />
              </>
            )}
          </circle>
        );
      })}
    </g>
  );
}

/** The wordmark: "infrared" with a hot dot over the i. Decorative; the link around it is labelled. */
export function Wordmark() {
  return (
    <span className="wordmark" aria-hidden="true">
      <span className="wordmark-i">
        ı<span className="wordmark-dot" />
      </span>
      nfrared
    </span>
  );
}
