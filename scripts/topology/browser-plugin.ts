/**
 * Lets the topology compiler run in the browser, for the topology builder on the site. Two of its
 * modules are swapped when Vite bundles it:
 *
 * - validate.ts becomes the same validator generated at build time with Ajv's standalone code, since
 *   the site's Content Security Policy refuses the code Ajv builds at run time (no 'unsafe-eval');
 * - hash.ts, which uses node:crypto, becomes hash.browser.ts.
 *
 * Everything else the compiler does is plain code and runs unchanged.
 */
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import standaloneCode from "ajv/dist/standalone/index.js";
import type { Plugin } from "vite";
import schema from "../../config/topology.schema.json" with { type: "json" };
import { AJV_OPTIONS } from "./validate.ts";

const VALIDATE = fileURLToPath(new URL("./validate.ts", import.meta.url));
const HASH = fileURLToPath(new URL("./hash.ts", import.meta.url));
const BROWSER_HASH = fileURLToPath(new URL("./hash.browser.ts", import.meta.url));

/** Ajv's one run-time helper in the generated code, which it writes as a CommonJS require. */
const UCS2LENGTH = 'require("ajv/dist/runtime/ucs2length").default';
const UCS2LENGTH_MODULE = "ajv/dist/runtime/ucs2length.js";

/** The validator as an ES module exporting `validateSchema`, as validate.ts does. */
export function standaloneValidator(): string {
  const ajv = new Ajv2020({ ...AJV_OPTIONS, code: { source: true, esm: true } });
  ajv.addSchema(schema);
  const code = standaloneCode(ajv, { validateSchema: schema.$id });
  if (code.replaceAll(UCS2LENGTH, "").includes("require(")) {
    throw new Error("The generated topology validator requires a module it can't import");
  }
  return `import ucs2length from "${UCS2LENGTH_MODULE}";\n${code.replaceAll(UCS2LENGTH, "ucs2length.default ?? ucs2length")}`;
}

export function browserCompiler(): Plugin {
  return {
    name: "infrared-browser-compiler",
    enforce: "pre",
    // The dev server finds the generated code's import only once the page asks for it, and
    // reloads the page to bundle it; named up front, it's bundled at the start.
    config: () => ({ optimizeDeps: { include: [UCS2LENGTH_MODULE] } }),
    async resolveId(source, importer, options) {
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      return resolved?.id === HASH ? BROWSER_HASH : null;
    },
    load(id) {
      return id === VALIDATE ? standaloneValidator() : null;
    },
  };
}
