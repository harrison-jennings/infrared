/**
 * The draft as topology.yml, and topology.yml back as a draft. Fields come out in the schema's
 * order whatever order they were set in, and short maps (edges, sources, incident policies) and
 * lists of words in flow style, as the docs write them. An imported file's comments aren't kept:
 * the draft is plain data.
 */
import { Document, isMap, isSeq, parseDocument, visit, type Pair, type Scalar } from "yaml";
import schema from "../../../config/topology.schema.json" with { type: "json" };
import { fieldsOf, type Field, type RootSchema } from "../../../scripts/schema/fields.ts";
import { isObject, type Draft, type Json, type JsonObject } from "./draft.ts";

// The JSON import is typed by its literal shape, whose optional properties the site's TypeScript
// settings can't compare with a schema node's; it is one, as scripts/schema/render.ts reads it.
export const TOPOLOGY_FIELDS: readonly Field[] = fieldsOf(schema as unknown as RootSchema);

/** The fields an object at this place has: a variant's, picked by its discriminator. */
function fieldsFor(field: Field, value: JsonObject): readonly Field[] {
  if (field.variants.length === 0) return field.children;
  const property = field.variants[0]?.property;
  const variant = field.variants.find(
    (one) => property !== undefined && value[property] === one.value,
  );
  return variant?.fields ?? field.children;
}

/** A value with its object keys in the schema's order; keys the schema doesn't know go last. */
function ordered(value: Json, fields: readonly Field[] | null, entry: Field | null): Json {
  if (Array.isArray(value)) return value.map((item) => ordered(item, fields, entry));
  if (!isObject(value)) return value;
  const known = fields ?? [];
  const result: JsonObject = {};
  for (const field of known) {
    const child = value[field.name];
    if (child === undefined) continue;
    result[field.name] = orderedField(child, field);
  }
  for (const [key, child] of Object.entries(value)) {
    if (key in result) continue;
    result[key] = entry === null ? child : orderedField(child, entry);
  }
  return result;
}

/** A value with its keys, and its items' keys, in the schema's order for this field. */
export function orderedField(value: Json, field: Field): Json {
  if (Array.isArray(value)) {
    return value.map((item) =>
      isObject(item) ? ordered(item, fieldsFor(field, item), field.entry) : item,
    );
  }
  if (isObject(value)) return ordered(value, fieldsFor(field, value), field.entry);
  return value;
}

/** Maps written on one line wherever they appear. */
const FLOW_MAPS = new Set(["source", "tool", "incidentPolicy", "public"]);

export function toYaml(draft: Draft): string {
  const document = new Document(ordered(draft, TOPOLOGY_FIELDS, null));
  visit(document, {
    Pair(_, pair: Pair) {
      const key = (pair.key as Scalar | null)?.value;
      if (typeof key !== "string") return;
      const value = pair.value;
      if (isMap(value) && FLOW_MAPS.has(key) && value.items.length <= 3) value.flow = true;
      if (isSeq(value) && key === "edges") {
        for (const item of value.items) if (isMap(item)) item.flow = true;
      }
      // Lists of words, such as a source's checks or a provider's components.
      if (
        isSeq(value) &&
        value.items.length > 0 &&
        value.items.every((item) => !isMap(item) && !isSeq(item))
      ) {
        value.flow = true;
      }
    },
  });
  return document.toString({ lineWidth: 0, flowCollectionPadding: true });
}

export type ReadResult = { ok: true; draft: Draft } | { ok: false; message: string };

/** A topology.yml's text as a draft, if it's YAML holding a map. */
export function fromYaml(source: string): ReadResult {
  const document = parseDocument(source, { uniqueKeys: true });
  const [error] = document.errors;
  if (error !== undefined)
    return { ok: false, message: error.message.split("\n")[0] ?? error.message };
  const data = document.toJS() as unknown;
  if (!isObject(data as Json))
    return { ok: false, message: "It isn't a topology: it has no top-level fields." };
  return { ok: true, draft: data as Draft };
}
