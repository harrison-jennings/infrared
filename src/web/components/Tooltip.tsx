import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/** Where a tooltip points: the centre of what it describes, and that thing's top edge. */
export interface TooltipAnchor {
  x: number;
  top: number;
}

/**
 * A small floating label above a point on screen, kept inside the viewport. It renders into the
 * document body so transformed ancestors (such as the map) can't displace it. Purely visual: the
 * same detail must be reachable without it.
 */
export function Tooltip({
  anchor,
  children,
}: {
  anchor: TooltipAnchor | null;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState(0);
  useLayoutEffect(() => {
    if (anchor === null || box.current === null) return;
    const half = box.current.offsetWidth / 2;
    setLeft(Math.max(half + 8, Math.min(window.innerWidth - half - 8, anchor.x)));
  }, [anchor, children]);
  if (anchor === null) return null;
  return createPortal(
    <div ref={box} className="tooltip" aria-hidden="true" style={{ left, top: anchor.top }}>
      {children}
    </div>,
    document.body,
  );
}
