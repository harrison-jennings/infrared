/**
 * topology.yml as text, the builder's one source of truth, and edits to it made in place: the form
 * changes a value where it stands, so the file's comments, order and layout are kept. A key the file
 * hasn't got goes where the schema puts it, and a new item takes the style of the items beside it.
 */
import {
  isMap,
  isScalar,
  isSeq,
  LineCounter,
  Pair,
  parseDocument,
  Scalar,
  visit,
  type Document,
  type Node as YamlNode,
  YAMLMap,
} from "yaml";
import type { Field } from "../../../scripts/schema/fields.ts";
import { isObject, type Json, type JsonObject, type Path } from "./draft.ts";
import { orderedField, TOPOLOGY_FIELDS } from "./yaml.ts";

export interface Parsed {
  text: string;
  /** The file as data, or null when it doesn't parse or has no top-level fields. */
  data: JsonObject | null;
  /** Why it doesn't parse, and on which line (from 1). */
  error: { line: number; message: string } | null;
  document: Document.Parsed;
  lines: LineCounter;
}

export function parse(text: string): Parsed {
  const lines = new LineCounter();
  const document = parseDocument(text, { uniqueKeys: true, lineCounter: lines });
  const [problem] = document.errors;
  if (problem !== undefined) {
    const line = problem.linePos?.[0].line ?? 1;
    const message = (problem.message.split("\n")[0] ?? problem.message).replace(
      / at line \d+.*$/,
      "",
    );
    return { text, data: null, error: { line, message }, document, lines };
  }
  const data = document.toJS() as Json;
  if (data !== null && !isObject(data)) {
    return {
      text,
      data: null,
      error: { line: 1, message: "It isn't a topology: it has no top-level fields." },
      document,
      lines,
    };
  }
  return { text, data: data ?? {}, error: null, document, lines };
}

/** The line (from 1) a path's value starts on, or its nearest parent's when it isn't there. */
export function lineOf(parsed: Parsed, path: Path): number | null {
  for (let length = path.length; length >= 0; length -= 1) {
    const node = parsed.document.getIn(path.slice(0, length), true) as YamlNode | undefined;
    const start = node?.range?.[0];
    if (start !== undefined) return parsed.lines.linePos(start).line;
  }
  return null;
}

/** The fields an object here may have: its variant's, picked by its discriminator. */
export function fieldsFor(field: Field, value: Json | undefined): readonly Field[] {
  if (field.variants.length === 0) return field.children;
  const property = field.variants[0]?.property;
  const object = isObject(value) ? value : {};
  const variant = field.variants.find(
    (one) => property !== undefined && object[property] === one.value,
  );
  return variant?.fields ?? [];
}

interface Place {
  /** The field the path ends at, if the schema has one there. */
  field: Field | null;
  /** The keys an object at the path may have, in the schema's order. */
  keys: readonly Field[];
}

/** What the schema says about the place a path points at, reading variants from the data. */
export function placeOf(path: Path, data: Json | undefined): Place {
  // Typed by assertion so the loop doesn't narrow them to their first values.
  let field = null as Field | null;
  let keys: readonly Field[] = TOPOLOGY_FIELDS;
  let entry = null as Field | null;
  let here: Json | undefined = data;
  for (const key of path) {
    here = child(here, key);
    if (typeof key === "number") {
      const list = field;
      keys = list === null ? [] : fieldsFor(list, here);
      entry = list?.entry ?? null;
      continue;
    }
    const next: Field | null = keys.find((one) => one.name === key) ?? entry;
    field = next;
    entry = next?.entry ?? null;
    keys = next === null || next.schema.type === "array" ? [] : fieldsFor(next, here);
  }
  return { field, keys };
}

function child(value: Json | undefined, key: string | number): Json | undefined {
  if (typeof key === "number") return Array.isArray(value) ? value[key] : undefined;
  return isObject(value) ? value[key] : undefined;
}

/** Maps written on one line wherever they appear, as the docs write them. */
const FLOW_MAPS = new Set(["source", "tool", "incidentPolicy", "public"]);

/** A new value styled as toYaml styles a whole file: short maps and lists of words on one line. */
function styled(node: YamlNode, key: string | number | undefined): YamlNode {
  const wrap = new YAMLMap();
  wrap.items.push(new Pair(new Scalar(key ?? ""), node));
  visit(wrap, {
    Pair(_, pair: Pair) {
      const name = (pair.key as Scalar | null)?.value;
      const value = pair.value;
      if (typeof name !== "string") return;
      if (isMap(value) && FLOW_MAPS.has(name) && value.items.length <= 3) value.flow = true;
      if (isSeq(value) && name === "edges") {
        for (const item of value.items) if (isMap(item)) item.flow = true;
      }
      if (
        isSeq(value) &&
        value.items.length > 0 &&
        value.items.every((item) => !isMap(item) && !isSeq(item))
      ) {
        value.flow = true;
      }
    },
  });
  return node;
}

export interface Edit {
  path: Path;
  /** The new value; undefined takes the key, or the list item, out. */
  value: Json | undefined;
}

/** The document with one edit made in place. */
function apply(document: Document.Parsed, edit: Edit): void {
  const { path, value } = edit;
  const data = document.toJS() as Json;
  if (path.length === 0) {
    document.contents = document.createNode(value ?? {}) as typeof document.contents;
    return;
  }
  const parentPath = path.slice(0, -1);
  const key = path[path.length - 1];
  if (key === undefined) return;
  if (value === undefined) {
    if (document.hasIn(path)) document.deleteIn(path);
    return;
  }
  let parent = (parentPath.length === 0 ? document.contents : document.getIn(parentPath, true)) as
    YamlNode | null | undefined;
  if (!isMap(parent) && !isSeq(parent)) {
    apply(document, { path: parentPath, value: typeof key === "number" ? [] : {} });
    parent = (
      parentPath.length === 0 ? document.contents : document.getIn(parentPath, true)
    ) as YamlNode;
  }
  const place = placeOf(path, data);
  const shaped = place.field === null ? value : orderedField(value, place.field);

  if (isSeq(parent)) {
    const index = typeof key === "number" ? key : parent.items.length;
    const current = parent.items[index] as YamlNode | undefined;
    if (isScalar(current) && !isObject(shaped) && !Array.isArray(shaped)) {
      current.value = shaped;
      return;
    }
    const node = styled(document.createNode(shaped), undefined);
    // Edges are written one to a line.
    if (isMap(node) && path[path.length - 2] === "edges") node.flow = true;
    // An empty list written as [] becomes a block list when its first map goes in.
    if (parent.flow === true && parent.items.length === 0 && isMap(node)) parent.flow = false;
    // A new item looks like the items beside it: a map on one line among maps on one line.
    const neighbour = parent.items.find((item): item is YAMLMap => isMap(item));
    if (isMap(node) && neighbour?.flow === true) node.flow = true;
    if (index < parent.items.length) parent.items[index] = node;
    else parent.items.push(node);
    return;
  }

  if (!isMap(parent)) return;
  const name = String(key);
  const pair = parent.items.find((item) => isScalar(item.key) && item.key.value === name);
  if (pair !== undefined) {
    const current = pair.value as YamlNode | null;
    if (isScalar(current) && !isObject(shaped) && !Array.isArray(shaped)) {
      current.value = shaped;
      return;
    }
    pair.value = styled(document.createNode(shaped), name);
    return;
  }
  const node = styled(document.createNode(shaped), name);
  const added = new Pair(new Scalar(name), node);
  // Where the schema puts it: before the first key the schema lists after it.
  const order = parentKeys(parentPath, data).map((field) => field.name);
  const at = order.indexOf(name);
  const before =
    at === -1
      ? -1
      : parent.items.findIndex((item) => {
          const other = isScalar(item.key) ? String(item.key.value) : "";
          const position = order.indexOf(other);
          return position > at;
        });
  if (before === -1) parent.items.push(added);
  else parent.items.splice(before, 0, added);
}

function parentKeys(parentPath: Path, data: Json): readonly Field[] {
  return placeOf(parentPath, data).keys;
}

/** The text with each edit made, in order. Text that doesn't parse is returned as it was. */
export function edit(text: string, edits: readonly Edit[]): string {
  const document = parseDocument(text, { uniqueKeys: true });
  if (document.errors.length > 0) return text;
  document.contents ??= document.createNode({}) as unknown as typeof document.contents;
  for (const one of edits) apply(document, one);
  return document.toString({ lineWidth: 0, flowCollectionPadding: true });
}
