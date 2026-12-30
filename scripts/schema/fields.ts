/**
 * A JSON Schema as a tree of fields, for the generated references (scripts/schema/render.ts) and the
 * topology builder's generated form fields. It reads only what infrared's two schemas use: `$ref`
 * into `$defs`, objects, arrays, enums and consts, `oneOf` with a discriminator, and a map's
 * `additionalProperties`. No Node imports, so the builder can run it in the browser.
 */

/** The parts of a JSON Schema node this module reads. */
export interface SchemaNode {
  $ref?: string;
  description?: string;
  type?: string;
  enum?: readonly unknown[];
  const?: unknown;
  default?: unknown;
  properties?: Readonly<Record<string, SchemaNode>>;
  required?: readonly string[];
  additionalProperties?: boolean | SchemaNode;
  items?: SchemaNode;
  oneOf?: readonly SchemaNode[];
  discriminator?: { propertyName: string };
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  maxProperties?: number;
  uniqueItems?: boolean;
  pattern?: string;
}

/** A schema with the `$defs` its references point into. */
export interface RootSchema extends SchemaNode {
  $defs?: Readonly<Record<string, SchemaNode>>;
}

export interface Field {
  /** The property's name; for a map's other keys, the placeholder in `MAP_KEY`. */
  name: string;
  /** Where it sits, such as `projects[].nodes[].label`. */
  path: string;
  required: boolean;
  description: string | null;
  /** Its definition's own words, for a section shared by several fields; else its description. */
  definition: string | null;
  /** The field's schema with its reference resolved: what a form renders from. */
  schema: SchemaNode;
  /**
   * The definitions it comes from, such as `tool` or `githubSource|reportSource`, so a renderer can
   * show a definition shared by several fields once; its path when it has none.
   */
  origin: string;
  /** What it holds, in a few words: "string", "list of strings", "object". */
  type: string;
  /** The values it may take, for an enum or a const. */
  values: readonly unknown[] | null;
  default: unknown;
  /** Its limits in words, such as "1 to 24" or "up to 80 characters". */
  limits: string[];
  /** For an object, or a list of objects, the fields of each. */
  children: Field[];
  /** For an object chosen by a discriminator, such as a node by its kind: each variant's fields. */
  variants: Variant[];
  /** For a map, such as providers: the fields of each key the schema doesn't name. */
  entry: Field | null;
}

export interface Variant {
  /** The discriminator's property and this variant's value of it, such as kind and repository. */
  property: string;
  value: string;
  description: string | null;
  fields: Field[];
}

/** The name a map's other keys go by. */
export const MAP_KEY = "<name>";

/** A node with its `$ref` followed, its own description and default kept over the target's. */
export function resolve(root: RootSchema, node: SchemaNode): SchemaNode {
  if (node.$ref === undefined) return node;
  const name = /^#\/\$defs\/(.+)$/.exec(node.$ref)?.[1];
  const target = name === undefined ? undefined : root.$defs?.[name];
  if (target === undefined) throw new Error(`Unresolved reference ${node.$ref}`);
  const own: SchemaNode = { ...node };
  delete own.$ref;
  return { ...resolve(root, target), ...own };
}

/** The top level's fields, or an object's. */
export function fieldsOf(root: RootSchema, node: SchemaNode = root, path = ""): Field[] {
  const object = resolve(root, node);
  const required = new Set(object.required ?? []);
  return Object.entries(object.properties ?? {}).map(([name, property]) =>
    field(root, name, property, required.has(name), path === "" ? name : `${path}.${name}`),
  );
}

function field(
  root: RootSchema,
  name: string,
  property: SchemaNode,
  required: boolean,
  path: string,
): Field {
  const schema = resolve(root, property);
  // A field's own words come first, then its definition's, which say what it looks like: an ID's
  // "Unique among projects." and then "Lower-case letters, digits and single hyphens".
  const shared = property.$ref === undefined ? undefined : resolve(root, { $ref: property.$ref });
  const description =
    [property.description, shared?.description]
      .filter((text): text is string => text !== undefined)
      .filter((text, index, texts) => texts.indexOf(text) === index)
      .join(" ") || null;
  const list = schema.type === "array" && schema.items !== undefined;
  // A list's limits are its own; what each item holds comes from the item.
  const item = list && schema.items !== undefined ? resolve(root, schema.items) : schema;
  const itemPath = list ? `${path}[]` : path;
  const extra =
    typeof item.additionalProperties === "object" ? item.additionalProperties : undefined;
  return {
    name,
    path,
    required,
    description,
    definition: shared?.description ?? description,
    schema,
    origin: originOf(property, list ? property.items : undefined) ?? path,
    type: typeOf(root, schema),
    values: valuesOf(schema),
    default: schema.default,
    limits: limitsOf(schema, list ? item : undefined),
    children: isObject(item) && item.oneOf === undefined ? fieldsOf(root, item, itemPath) : [],
    variants: variantsOf(root, item, itemPath),
    entry:
      extra === undefined ? null : field(root, MAP_KEY, extra, false, `${itemPath}.${MAP_KEY}`),
  };
}

function originOf(property: SchemaNode, item: SchemaNode | undefined): string | null {
  const refs = [property, ...(item === undefined ? [] : [item])].flatMap((node) =>
    node.$ref !== undefined
      ? [node.$ref]
      : (node.oneOf ?? []).flatMap((option) => (option.$ref === undefined ? [] : [option.$ref])),
  );
  return refs.length === 0 ? null : refs.map((ref) => ref.replace("#/$defs/", "")).join("|");
}

function isObject(node: SchemaNode): boolean {
  return node.type === "object" || node.properties !== undefined || node.oneOf !== undefined;
}

function valuesOf(node: SchemaNode): readonly unknown[] | null {
  if (node.const !== undefined) return [node.const];
  return node.enum ?? null;
}

function typeOf(root: RootSchema, node: SchemaNode): string {
  if (node.const !== undefined) return "fixed value";
  if (node.enum !== undefined) return "one of";
  if (node.oneOf !== undefined && chosenBy(root, node) === undefined) {
    return node.oneOf.map((option) => typeOf(root, resolve(root, option))).join(" or ");
  }
  if (node.type === "array" && node.items !== undefined) {
    const item = resolve(root, node.items);
    const inner = typeOf(root, item);
    return `list of ${inner === "one of" ? "values" : plural(inner)}`;
  }
  if (isObject(node)) return typeof node.additionalProperties === "object" ? "map" : "object";
  return node.type ?? "any";
}

function plural(type: string): string {
  return type.endsWith("y") ? `${type.slice(0, -1)}ies` : `${type}s`;
}

const count = (value: number) => value.toLocaleString("en-AU");

function range(min: number | undefined, max: number | undefined, unit = ""): string | null {
  // "at least 1 item", "up to 20 items"
  const one = (min ?? max) === 1 && (min === undefined || max === undefined || min === max);
  const word = one && unit.endsWith("s") ? unit.slice(0, -1) : unit;
  const suffix = word === "" ? "" : ` ${word}`;
  if (min !== undefined && max !== undefined) {
    return min === max
      ? `exactly ${count(min)}${suffix}`
      : `${count(min)} to ${count(max)}${suffix}`;
  }
  if (max !== undefined) return `up to ${count(max)}${suffix}`;
  if (min !== undefined) return `at least ${count(min)}${suffix}`;
  return null;
}

function limitsOf(node: SchemaNode, item: SchemaNode | undefined): string[] {
  const limits: (string | null)[] = [
    range(node.minimum, node.maximum),
    // A length of at least 1 only says it can't be empty, which "required" or the type says.
    range(node.minLength === 1 ? undefined : node.minLength, node.maxLength, "characters"),
    range(node.minItems, node.maxItems, "items"),
    node.maxProperties === undefined ? null : `up to ${count(node.maxProperties)} entries`,
    node.uniqueItems === true ? "no repeats" : null,
  ];
  if (item !== undefined && item.enum === undefined && item.const === undefined) {
    const each =
      range(item.minimum, item.maximum) ??
      range(item.minLength === 1 ? undefined : item.minLength, item.maxLength, "characters");
    if (each !== null) limits.push(`each ${each}`);
  }
  return limits.filter((limit): limit is string => limit !== null);
}

/**
 * The property that picks one of an object's forms: its discriminator, or else one every form fixes
 * to a value of its own (a node source's connector).
 */
function chosenBy(root: RootSchema, node: SchemaNode): string | undefined {
  if (node.oneOf === undefined) return undefined;
  if (node.discriminator !== undefined) return node.discriminator.propertyName;
  const forms = node.oneOf.map((option) => resolve(root, option).properties ?? {});
  return Object.keys(forms[0] ?? {}).find((name) =>
    forms.every((properties) => typeof properties[name]?.const === "string"),
  );
}

function variantsOf(root: RootSchema, node: SchemaNode, path: string): Variant[] {
  const property = chosenBy(root, node);
  if (property === undefined || node.oneOf === undefined) return [];
  return node.oneOf.map((option) => {
    const variant = resolve(root, option);
    const value = variant.properties?.[property]?.const;
    if (typeof value !== "string") {
      throw new Error(`A variant at ${path} has no const ${property}`);
    }
    return {
      property,
      value,
      description: variant.description ?? null,
      fields: fieldsOf(root, variant, path),
    };
  });
}

/** Every field in the tree, depth first: each variant's and each map entry's included. */
export function allFields(fields: readonly Field[]): Field[] {
  return fields.flatMap((one) => [
    one,
    ...allFields(one.children),
    ...one.variants.flatMap((variant) => allFields(variant.fields)),
    ...(one.entry === null ? [] : allFields([one.entry])),
  ]);
}
