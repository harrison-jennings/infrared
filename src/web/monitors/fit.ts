import { type RefCallback, useCallback, useState } from "react";

/** The narrowest a check strip's cell gets before neighbouring slices are joined. */
const MIN_CELL_PX = 2;

/**
 * How many cells fit across an element, given the gap between them, kept up to date as it resizes.
 * Until it's measured, there's no limit.
 */
export function useFitCells(gapPx: number): [RefCallback<HTMLElement>, number] {
  const [most, setMost] = useState(Number.POSITIVE_INFINITY);
  const ref = useCallback<RefCallback<HTMLElement>>(
    (element) => {
      if (element === null) return;
      const observer = new ResizeObserver(([entry]) => {
        if (entry === undefined || entry.contentRect.width === 0) return;
        setMost(Math.floor((entry.contentRect.width + gapPx) / (MIN_CELL_PX + gapPx)));
      });
      observer.observe(element);
      return () => {
        observer.disconnect();
      };
    },
    [gapPx],
  );
  return [ref, most];
}
