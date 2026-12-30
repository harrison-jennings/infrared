/**
 * The light that runs down the phone layout's lines. It moves at one speed along the whole tree: a
 * line lights when the light reaches its start, after crossing the node above it, and splits at a
 * fork. Every project shares the canvas's six-second clock. It suggests flow and never measures
 * traffic.
 *
 * A line is a `.vf-seg` element with `data-key`, the `data-parent` line that feeds it, and
 * `data-tile="1"` when a node's tile sits between the two. Its light is the `.vf-comet` inside.
 */

const SPEED = 240; // pixels per second
const CYCLE = 6000;
const COMET = 44;
const TILE = 30;
/** How far along a line into a failing endpoint the light gets, when it has no break mark. */
const BREAK_AT = 0.78;

/**
 * Places each fork's trunk and elbows from the rendered layout: an elbow at the middle of the first
 * tile or card in its branch, and the trunk between one elbow and the next.
 */
export function layoutForks(root: HTMLElement): void {
  for (const fork of root.querySelectorAll<HTMLElement>(".vf-fork")) {
    const top = fork.getBoundingClientRect().top;
    const lanes = [...fork.children].filter((child) => child.classList.contains("vf-lane"));
    const branches = [...fork.children].filter((child) => child.classList.contains("vf-branch"));
    let previous = 0;
    branches.forEach((branch, index) => {
      const anchor = branch.querySelector<HTMLElement>("[data-anchor]");
      const elbow = branch.querySelector<HTMLElement>(":scope > .vf-elbow");
      const lane = lanes[index] as HTMLElement | undefined;
      if (anchor === null || elbow === null || lane === undefined) return;
      const box = anchor.getBoundingClientRect();
      const middle = Math.round(box.top + box.height / 2 - top);
      const branchTop = branch.getBoundingClientRect().top - top;
      elbow.style.top = `${String(middle - branchTop - 1)}px`;
      lane.style.top = `${String(previous)}px`;
      lane.style.height = `${String(Math.max(2, middle + 1 - previous))}px`;
      previous = middle + 1;
    });
  }
}

/** Starts the light on every line under `root`, returning the animations so they can be cancelled. */
export function startLight(root: HTMLElement): Animation[] {
  const segments = new Map<string, HTMLElement>();
  for (const element of root.querySelectorAll<HTMLElement>(".vf-seg")) {
    const key = element.dataset.key;
    if (key !== undefined) segments.set(key, element);
  }
  const across = (element: HTMLElement) => element.classList.contains("h");
  const length = (element: HTMLElement) =>
    across(element) ? element.offsetWidth : element.offsetHeight;

  const starts = new Map<string, number>();
  const startOf = (key: string, depth = 0): number => {
    const known = starts.get(key);
    if (known !== undefined) return known;
    const element = segments.get(key);
    if (element === undefined || depth > 64) return 0;
    const parent = segments.get(element.dataset.parent ?? "");
    let start = 0;
    if (parent !== undefined) {
      start = startOf(parent.dataset.key ?? "", depth + 1) + (length(parent) / SPEED) * 1000;
    }
    if (element.dataset.tile === "1") start += (TILE / SPEED) * 1000;
    starts.set(key, start);
    return start;
  };

  const now = document.timeline.currentTime;
  const clock = typeof now === "number" ? now - (now % CYCLE) : 0;
  const animations: Animation[] = [];
  for (const [key, element] of segments) {
    const comet = element.querySelector<HTMLElement>(".vf-comet");
    if (comet === null) continue;
    const size = length(element);
    const fail = element.dataset.mode === "fail";
    const start = startOf(key);
    // Into a failing endpoint the light stops where the line breaks.
    const mark = element.querySelector<HTMLElement>(".vf-break");
    const stop = mark === null ? size * BREAK_AT : mark.offsetTop;
    const travel = ((fail ? stop : size + COMET) / SPEED) * 1000;
    const from = Math.min(start / CYCLE, 0.97);
    const to = Math.min((start + travel) / CYCLE, 0.985);
    const end = fail ? stop - COMET : size;
    const fade = Math.min(to + (fail ? 0.06 : 0.002), 0.995);
    const move = across(element) ? "translateX" : "translateY";
    const at = (offset: number, position: number, opacity: number): Keyframe => ({
      offset,
      opacity,
      transform: `${move}(${String(position)}px)`,
    });
    const light = comet.animate(
      [at(0, 0, 0), at(from, 0, 1), at(to, end + COMET, 1), at(fade, end + COMET, 0), at(1, 0, 0)],
      { duration: CYCLE, iterations: Infinity },
    );
    light.startTime = clock;
    animations.push(light);

    const flash = element.querySelector<HTMLElement>(".vf-flash");
    if (flash !== null) {
      const flare = flash.animate(
        [
          { offset: 0, opacity: 0, transform: "scale(0.4)" },
          { offset: Math.max(to - 0.01, 0), opacity: 0, transform: "scale(0.4)" },
          { offset: Math.min(to + 0.035, 0.99), opacity: 0.4, transform: "scale(1)" },
          { offset: Math.min(to + 0.11, 0.995), opacity: 0, transform: "scale(1.3)" },
          { offset: 1, opacity: 0, transform: "scale(1.3)" },
        ],
        { duration: CYCLE, iterations: Infinity },
      );
      flare.startTime = clock;
      animations.push(flare);
    }
  }
  return animations;
}
