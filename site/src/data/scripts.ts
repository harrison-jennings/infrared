// Small inline scripts the site's pages share. The site's Content Security Policy allows inline
// script (public/_headers), because Starlight needs it.

// The mark's hot spot drifts with SVG animation, which CSS can't stop, so with reduced motion the
// page pauses it on its first frame.
export const PAUSE_MARK_FOR_REDUCED_MOTION =
  "if(matchMedia('(prefers-reduced-motion: reduce)').matches)document.addEventListener('DOMContentLoaded',()=>document.querySelectorAll('svg.hot-spot').forEach((s)=>s.pauseAnimations()));";

// The marketing pages use the docs' theme choice (Starlight keeps it as starlight-theme), falling
// back to the system's, before first paint.
export const APPLY_THEME =
  "try{const t=localStorage.getItem('starlight-theme');document.documentElement.dataset.theme=t==='light'||t==='dark'?t:matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'}catch{document.documentElement.dataset.theme='dark'}";
