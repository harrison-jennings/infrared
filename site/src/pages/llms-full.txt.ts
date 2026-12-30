import type { APIRoute } from "astro";
import { getCollection } from "astro:content";
import { llmsFull, type DocsEntry } from "../data/llms.ts";

export const GET: APIRoute = async () => {
  const entries = new Map<string, DocsEntry>(
    (await getCollection("docs")).map((entry) => [
      entry.id,
      { title: entry.data.title, body: entry.body ?? "" },
    ]),
  );
  return new Response(llmsFull(entries), {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
};
