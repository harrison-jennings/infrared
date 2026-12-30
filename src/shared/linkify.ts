/** Plain text with web and email addresses found, for showing incident updates. */

export type TextPart =
  { kind: "text"; text: string } | { kind: "link"; text: string; href: string };

/*
 * Web addresses (http or https) and email addresses. A trailing full stop, comma or closing bracket
 * is left out of a web address, since it usually ends the sentence around it.
 */
const LINKS =
  /(https?:\/\/[^\s<>"]*[^\s<>".,;:!?'")\]])|([A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/g;

/**
 * Splits plain text into text and links, so web and email addresses can be shown as links. Nothing
 * else is interpreted: no Markdown, no HTML. Only http(s) and mailto links are ever made.
 */
export function linkify(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const match of text.matchAll(LINKS)) {
    const index = match.index;
    if (index > last) parts.push({ kind: "text", text: text.slice(last, index) });
    const [found, web] = match;
    parts.push({ kind: "link", text: found, href: web === undefined ? `mailto:${found}` : found });
    last = index + found.length;
  }
  if (last < text.length) parts.push({ kind: "text", text: text.slice(last) });
  return parts;
}
