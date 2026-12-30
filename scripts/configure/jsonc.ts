/**
 * Parses JSON with comments and trailing commas (JSONC), as Wrangler and editors accept it.
 * Comments and trailing commas outside strings are removed, then the text goes to JSON.parse, so
 * anything else that isn't JSON is still an error.
 */
export function parseJsonc(text: string): unknown {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const char = text[i];
    const next = text[i + 1];
    if (char === '"') {
      const end = stringEnd(text, i);
      out += text.slice(i, end);
      i = end;
    } else if (char === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") i++;
    } else if (char === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end === -1) throw new SyntaxError("Unterminated block comment");
      i = end + 2;
    } else {
      out += text.charAt(i);
      i++;
    }
  }
  return JSON.parse(withoutTrailingCommas(out));
}

/** The index just past the string that starts at `start`, honouring escapes. */
function stringEnd(text: string, start: number): number {
  let i = start + 1;
  while (i < text.length) {
    if (text[i] === "\\") i += 2;
    else if (text[i] === '"') return i + 1;
    else i++;
  }
  throw new SyntaxError("Unterminated string");
}

/** Removes a comma followed only by whitespace and a closing bracket, outside strings. */
function withoutTrailingCommas(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const char = text[i];
    if (char === '"') {
      const end = stringEnd(text, i);
      out += text.slice(i, end);
      i = end;
      continue;
    }
    if (char === ",") {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j] ?? "")) j++;
      if (text[j] === "}" || text[j] === "]") {
        i++;
        continue;
      }
    }
    out += text.charAt(i);
    i++;
  }
  return out;
}
