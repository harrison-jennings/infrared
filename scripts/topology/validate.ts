/**
 * The topology schema's validator. The compiler, the CLI and the tests compile it with Ajv when they
 * load. In the browser, where the site's Content Security Policy refuses the code Ajv builds at run
 * time, the topology builder gets the same validator generated at build time instead
 * (browser-plugin.ts).
 */
import Ajv2020, { type ValidateFunction } from "ajv/dist/2020.js";
import schema from "../../config/topology.schema.json" with { type: "json" };

/** The options the validator is built with, here and at build time for the browser. */
export const AJV_OPTIONS = {
  allErrors: true,
  strict: true,
  useDefaults: true,
  discriminator: true,
} as const;

// Typed loosely, as the build-time validator is: the compiler names the type it checks for.
export const validateSchema: ValidateFunction = new Ajv2020(AJV_OPTIONS).compile(schema);
