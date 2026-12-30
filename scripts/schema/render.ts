import { format, resolveConfig } from "prettier";
import infraredSchema from "../../config/infrared.schema.json" with { type: "json" };
import topologySchema from "../../config/topology.schema.json" with { type: "json" };
import { type Field, fieldsOf, type RootSchema, type Variant } from "./fields.ts";

/** A reference page generated from a schema, between two marker lines in a page of its own. */
export interface Reference {
  path: string;
  schema: RootSchema;
  /** How the file is written, for the defaults: topology.yml or infrared.jsonc. */
  syntax: "yaml" | "json";
  start: string;
  end: string;
}

export const END = "<!-- End of generated section -->";

export const REFERENCES: readonly Reference[] = [
  {
    path: "docs/reference/topology.md",
    schema: topologySchema,
    syntax: "yaml",
    start: "<!-- Generated from config/topology.schema.json by npm run docs:schemas -->",
    end: END,
  },
  {
    path: "docs/reference/infrared-jsonc.md",
    schema: infraredSchema,
    syntax: "json",
    start: "<!-- Generated from config/infrared.schema.json by npm run docs:schemas -->",
    end: END,
  },
];

/**
 * A heading's anchor, as GitHub and the site make it (github-slugger's rule). Every heading on a
 * generated page is different, so no anchor needs a -1 and links never depend on order.
 */
class Anchors {
  private readonly seen = new Set<string>();

  add(heading: string): string {
    const anchor = heading
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
      .replace(/ /g, "-");
    if (this.seen.has(anchor)) throw new Error(`Two headings make the anchor #${anchor}`);
    this.seen.add(anchor);
    return anchor;
  }
}

/** Text from a schema, safe in Markdown: no tags, and in a table cell, no column breaks. */
function prose(text: string): string {
  return text.replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function cell(text: string): string {
  return prose(text).replaceAll("|", "\\|");
}

const code = (text: string) => `\`${text}\``;

function sentence(text: string): string {
  const trimmed = text.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A default as it's written in the file: YAML flow style, or JSON. */
function written(value: unknown, syntax: Reference["syntax"]): string {
  if (syntax === "json") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => written(item, syntax)).join(", ")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value).map(([key, item]) => `${key}: ${written(item, syntax)}`);
    return `{ ${entries.join(", ")} }`;
  }
  return String(value);
}

function values(list: readonly unknown[]): string {
  const words = list.map((value) => code(String(value)));
  return words.length <= 2
    ? words.join(" or ")
    : `${words.slice(0, -1).join(", ")} or ${words[words.length - 1] ?? ""}`;
}

/** Renders the tree as Markdown: a table per object, its nested objects in sections after it. */
class Page {
  private readonly anchors = new Anchors();
  /** Sections already written, by path and definition, so a shared one appears once. */
  private readonly written = new Map<string, string>();
  private readonly paths = new Set<string>();
  /** Sections waiting to be written, in order, after the table that links to them. */
  private readonly blocks: string[] = [];

  private readonly syntax: Reference["syntax"];

  constructor(syntax: Reference["syntax"]) {
    this.syntax = syntax;
  }

  render(fields: readonly Field[]): string {
    this.anchors.add("Top level");
    const index = this.blocks.push("") - 1;
    this.blocks[index] = `## Top level\n\n${this.table(fields, 2, null)}`;
    return this.blocks.join("\n\n");
  }

  /** The section a field's own fields are in, written now if it hasn't been. */
  private section(field: Field, level: number, context: string | null): string {
    // Node kinds share their tool, source and providers: one section each, for the same path and
    // definition. Fields elsewhere with one definition, such as production and previews, get their own.
    const key = `${field.path} ${field.origin}`;
    const done = this.written.get(key);
    if (done !== undefined) return done;
    // A path written before by another field, such as a runtime's source after a repository's,
    // says which form it's for.
    // A list's section describes each item, so it's named for them: projects[].
    const path = field.type.startsWith("list of") ? `${field.path}[]` : field.path;
    let heading = code(path);
    if (this.paths.has(field.path) && context !== null) {
      heading = `${heading} on ${/^[aeiou]/.test(context) ? "an" : "a"} ${context}`;
    }
    this.paths.add(field.path);
    const anchor = this.anchors.add(heading);
    this.written.set(key, anchor);

    const index = this.blocks.push("") - 1;
    const parts = [`${"#".repeat(level)} ${heading}`];
    // Inside a form, such as a node kind, the section may serve other forms too: its definition's
    // words describe it, not the first field's.
    const intro = context === null ? field.description : field.definition;
    if (intro !== null) parts.push(sentence(prose(intro)));
    const next = Math.min(level + 1, 3);
    if (field.variants.length > 0) {
      parts.push(this.forms(field.variants));
      for (const variant of field.variants) parts.push(this.variant(heading, variant, next));
    } else {
      const named = [...field.children, ...(field.entry === null ? [] : [field.entry])];
      parts.push(this.table(named, next, context));
    }
    this.blocks[index] = parts.join("\n\n");
    return anchor;
  }

  /** The line saying which property picks a form, and its values. */
  private forms(variants: readonly Variant[]): string {
    const property = variants[0]?.property ?? "";
    return `${code(property)} picks its form: ${values(variants.map((variant) => variant.value))}.`;
  }

  private variant(section: string, variant: Variant, level: number): string {
    const heading = `${section} with ${code(`${variant.property}: ${variant.value}`)}`;
    this.anchors.add(heading);
    const parts = [`${"#".repeat(level)} ${heading}`];
    if (variant.description !== null) parts.push(sentence(prose(variant.description)));
    const fields = variant.fields.filter((one) => one.name !== variant.property);
    if (fields.length > 0) parts.push(this.table(fields, Math.min(level + 1, 3), variant.value));
    return parts.join("\n\n");
  }

  private table(fields: readonly Field[], level: number, context: string | null): string {
    const rows = fields.map((field) => {
      const name = `${code(field.name)}${field.required ? " (required)" : ""}`;
      return `| ${name} | ${this.type(field, level, context)} | ${this.describe(field)} |`;
    });
    return ["| Field | Type | Description |", "| --- | --- | --- |", ...rows].join("\n");
  }

  private type(field: Field, level: number, context: string | null): string {
    if (field.values !== null) return values(field.values);
    if (field.children.length > 0 || field.variants.length > 0 || field.entry !== null) {
      return `[${field.type}](#${this.section(field, level, context)})`;
    }
    return field.type;
  }

  private describe(field: Field): string {
    const parts: string[] = [];
    if (field.name === "<name>") parts.push("Any other key, an ID of your choosing.");
    if (field.description !== null) parts.push(sentence(cell(field.description)));
    if (field.default !== undefined) {
      parts.push(`Default ${code(written(field.default, this.syntax))}.`);
    }
    if (field.limits.length > 0) parts.push(sentence(capitalise(field.limits.join(", "))));
    return parts.join(" ");
  }
}

/** The generated section of one reference: every field of its schema. */
export function renderReference(reference: Reference): string {
  return new Page(reference.syntax).render(fieldsOf(reference.schema));
}

/**
 * `document` with its generated section replaced by the current one, formatted as Prettier formats
 * the rest of the docs, so the page stays the same after `npm run format`.
 */
export async function withReference(document: string, reference: Reference): Promise<string> {
  const start = document.indexOf(reference.start);
  const end = document.indexOf(reference.end);
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`${reference.path} has lost its generated section's markers`);
  }
  const text = `${document.slice(0, start + reference.start.length)}\n\n${renderReference(reference)}\n\n${document.slice(end)}`;
  return format(text, { ...(await resolveConfig(reference.path)), filepath: reference.path });
}
