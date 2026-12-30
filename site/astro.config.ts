import { defineConfig } from "astro/config";
import react from "@astrojs/react";
import starlight from "@astrojs/starlight";
import { SIDEBAR } from "./src/data/docs.ts";
import { SITE_URL, TAGLINE } from "./src/data/site.ts";
import { PAUSE_MARK_FOR_REDUCED_MOTION } from "./src/data/scripts.ts";
import { browserCompiler } from "../scripts/topology/browser-plugin.ts";

export default defineConfig({
  site: SITE_URL,
  // Cloudflare serves each page at its folder address with a trailing slash and redirects other forms
  // there (wrangler.jsonc), so the dev server and links use the same form.
  trailingSlash: "always",
  // The site draws parts of the app itself, such as the mark (../src/web/hot-spot.ts), and the topology
  // builder runs infrared's own compiler in the browser (../scripts/topology/browser-plugin.ts).
  vite: { server: { fs: { allow: [".."] } }, plugins: [browserCompiler()] },
  integrations: [
    // React only for the topology builder (/builder/), the one page that loads it.
    react(),
    starlight({
      title: "infrared",
      description: TAGLINE,
      favicon: "/generated/favicon.svg",
      customCss: [
        "@fontsource-variable/geist",
        "@fontsource-variable/geist-mono",
        "./src/styles/tokens.css",
        "./src/styles/brand.css",
        "./src/styles/controls.css",
        "./src/styles/starlight.css",
      ],
      // The site has its own branded 404 page.
      disable404Route: true,
      components: {
        // The docs header is the site's header, with search: the live mark and wordmark, the same
        // links and controls. Its phone menu ends with the links and the theme button.
        Header: "./src/components/StarlightHeader.astro",
        SiteTitle: "./src/components/StarlightSiteTitle.astro",
        SocialIcons: "./src/components/StarlightHeaderLinks.astro",
        ThemeSelect: "./src/components/StarlightThemeSelect.astro",
        // The install pages' title has the "Copy setup prompt" button under it.
        PageTitle: "./src/components/StarlightPageTitle.astro",
      },
      head: [
        { tag: "script", content: PAUSE_MARK_FOR_REDUCED_MOTION },
        // Wide tables scroll sideways on phones; a scrolling region must be reachable from the
        // keyboard, so each docs table takes focus.
        {
          tag: "script",
          content:
            "document.addEventListener('DOMContentLoaded',()=>document.querySelectorAll('.sl-markdown-content table').forEach((t)=>{t.tabIndex=0}));",
        },
      ],
      sidebar: SIDEBAR,
    }),
  ],
});
