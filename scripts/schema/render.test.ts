import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { allFields, fieldsOf, MAP_KEY, type RootSchema } from "./fields.ts";
import { REFERENCES, renderReference, withReference } from "./render.ts";

describe("the schema references", () => {
  for (const reference of REFERENCES) {
    it(`${reference.path} matches its schema`, async () => {
      // Regenerate with `npm run docs:schemas` after changing a schema.
      const page = readFileSync(reference.path, "utf8");
      expect(page).toBe(await withReference(page, reference));
    });

    it(`${reference.path} lists every field`, () => {
      // A form's picker, such as a node's kind, is named once above its forms, not in each table.
      const text = renderReference(reference);
      const fields = allFields(fieldsOf(reference.schema));
      const pickers = new Set(
        fields.flatMap((field) => field.variants.map((variant) => variant.property)),
      );
      for (const field of fields) {
        expect(text).toContain(
          pickers.has(field.name) ? `\`${field.name}\` picks its form` : `| \`${field.name}\``,
        );
      }
    });

    it(`${reference.path} links only to its own headings`, () => {
      const text = renderReference(reference);
      const anchors = new Set(
        [...text.matchAll(/^#+ (.+)$/gm)].map(([, heading]) =>
          (heading ?? "")
            .toLowerCase()
            .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
            .replace(/ /g, "-"),
        ),
      );
      for (const [, anchor] of text.matchAll(/\]\(#([^)]+)\)/g)) {
        expect(anchors).toContain(anchor);
      }
    });
  }

  it("describes every field a person sets", () => {
    // A field without words is one a form shows bare; only a form's picker may go without.
    for (const reference of REFERENCES) {
      const fields = fieldsOf(reference.schema);
      const pickers = new Set(
        allFields(fields).flatMap((field) => field.variants.map((variant) => variant.property)),
      );
      const bare = allFields(fields)
        .filter((field) => field.description === null && !pickers.has(field.name))
        .map((field) => field.path);
      expect(bare, reference.path).toEqual([]);
    }
  });

  it("refuses a page without its markers", async () => {
    const [reference] = REFERENCES;
    if (reference === undefined) throw new Error("No references");
    await expect(withReference("# Topology reference\n", reference)).rejects.toThrow(/markers/);
  });
});

describe("a schema's fields", () => {
  const schema: RootSchema = {
    type: "object",
    required: ["things"],
    properties: {
      things: {
        description: "Things.",
        type: "array",
        minItems: 1,
        maxItems: 3,
        items: { $ref: "#/$defs/thing" },
      },
      feeds: {
        type: "object",
        properties: { built: { type: "object", properties: { on: { type: "boolean" } } } },
        additionalProperties: { $ref: "#/$defs/feed" },
      },
    },
    $defs: {
      id: { description: "Lower case.", type: "string", maxLength: 8 },
      feed: { type: "object", properties: { url: { type: "string" } } },
      thing: {
        type: "object",
        discriminator: { propertyName: "kind" },
        oneOf: [
          {
            type: "object",
            required: ["kind", "id"],
            properties: {
              kind: { const: "a" },
              id: { description: "Unique.", $ref: "#/$defs/id" },
            },
          },
          {
            type: "object",
            required: ["kind"],
            properties: {
              kind: { const: "b" },
              source: {
                oneOf: [
                  { type: "object", properties: { connector: { const: "x" } } },
                  { type: "object", properties: { connector: { const: "y" } } },
                ],
              },
            },
          },
        ],
      },
    },
  };
  const [things, feeds] = fieldsOf(schema);

  it("reads a list's limits and its items' forms", () => {
    expect(things).toMatchObject({
      type: "list of objects",
      required: true,
      limits: ["1 to 3 items"],
    });
    expect(things?.variants.map((variant) => variant.value)).toEqual(["a", "b"]);
  });

  it("puts a field's own words before its definition's", () => {
    const id = things?.variants[0]?.fields.find((field) => field.name === "id");
    expect(id).toMatchObject({
      path: "things[].id",
      description: "Unique. Lower case.",
      definition: "Lower case.",
      limits: ["up to 8 characters"],
    });
  });

  it("finds the property that picks a form when there's no discriminator", () => {
    const source = things?.variants[1]?.fields.find((field) => field.name === "source");
    expect(source?.variants.map((variant) => `${variant.property}: ${variant.value}`)).toEqual([
      "connector: x",
      "connector: y",
    ]);
  });

  it("names a map's other keys", () => {
    expect(feeds?.type).toBe("map");
    expect(feeds?.children.map((field) => field.name)).toEqual(["built"]);
    expect(feeds?.entry).toMatchObject({ name: MAP_KEY, path: `feeds.${MAP_KEY}` });
  });
});
