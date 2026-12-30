// Each page's Open Graph card, drawn at build: /og/home.png, /og/docs/install.png and so on.
import type { APIRoute, GetStaticPaths } from "astro";
import { renderCard } from "../../og/card.ts";
import { allPages, cardPath, type PageMeta } from "../../data/pages.ts";
import { SITE_URL } from "../../data/site.ts";

export const getStaticPaths = (() =>
  Object.entries(allPages()).map(([address, meta]) => ({
    params: { card: cardPath(address).replace(/^\/og\/|\.png$/g, "") },
    props: { meta },
  }))) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ props }) => {
  const { meta } = props as { meta: PageMeta };
  const png = await renderCard({
    kicker: meta.kicker,
    title: meta.headline,
    description: meta.description,
    site: new URL(SITE_URL).host,
    home: meta.home === true,
  });
  return new Response(new Uint8Array(png), { headers: { "Content-Type": "image/png" } });
};
