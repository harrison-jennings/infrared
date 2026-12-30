import { brandStyle, LOGOS, type LogoKey } from "../topology/logos";

/** A platform's mark on a tile tinted with its brand colour. Decorative: the label sits beside it. */
export function BrandMark({ logo }: { logo: LogoKey }) {
  const mark = LOGOS[logo];
  return (
    <span className="brand-mark" style={brandStyle(mark)}>
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d={mark.path} />
      </svg>
    </span>
  );
}
