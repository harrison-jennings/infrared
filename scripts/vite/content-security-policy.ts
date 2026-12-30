import type { Plugin } from "vite";

/**
 * The dashboard's Content Security Policy: everything from its own origin, no inline script or
 * style, no plugins and no outside requests. Its API is on the same origin, and nothing it shows
 * comes from anywhere else.
 *
 * It's a meta tag rather than a header because the page is a static asset. A meta tag can't say
 * frame-ancestors, so framing is refused by X-Frame-Options in public/_headers.
 */
export const DASHBOARD_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "font-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

/**
 * The demo's policy: the dashboard's, plus compiling WebAssembly, which the in-page database
 * (sql.js) needs. It still allows no outside requests: the demo's network is simulated.
 */
export const DEMO_POLICY = DASHBOARD_POLICY.replace(
  "script-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
);

/** Puts the policy first in the built page's head. The dev server, which needs inline script, has none. */
export function contentSecurityPolicy(policy: string = DASHBOARD_POLICY): Plugin {
  return {
    name: "infrared:content-security-policy",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler: () => [
        {
          tag: "meta",
          attrs: { "http-equiv": "Content-Security-Policy", content: policy },
          injectTo: "head-prepend",
        },
      ],
    },
  };
}
