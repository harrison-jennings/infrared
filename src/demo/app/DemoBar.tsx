/**
 * The demo's ribbon above the header, kept with it while scrolling: what this is, and the way back
 * to the site the demo is part of.
 */
export function DemoBar() {
  return (
    <aside className="demo-bar" aria-label="Demo">
      <strong className="demo-name">
        <span className="demo-wide">infrared </span>demo
      </strong>
      <span className="demo-note">simulated data</span>
      <nav className="demo-links" aria-label="infrared">
        <a className="demo-link demo-wide" href="/docs/">
          Docs
        </a>
        <a className="demo-link demo-cta" href="/docs/install/">
          Get infrared
          <svg viewBox="0 0 12 12" aria-hidden="true">
            <path d="M2 6h7.5M6.5 3 9.5 6l-3 3" />
          </svg>
        </a>
      </nav>
    </aside>
  );
}
