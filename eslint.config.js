import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default defineConfig([
  globalIgnores([
    "dist",
    "coverage",
    "**/.wrangler",
    "**/worker-configuration.d.ts",
    "src/generated",
    "site/dist",
    "site/.astro",
    "site/src/generated",
    "site/public/generated",
  ]),
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    files: ["src/web/**/*.{ts,tsx}", "site/src/builder/**/*.{ts,tsx}"],
    extends: [reactHooks.configs.flat.recommended],
  },
  {
    files: ["**/*.js"],
    extends: [tseslint.configs.disableTypeChecked],
  },
  {
    // The status page's one script runs in visitors' browsers.
    files: ["status/public/**/*.js"],
    languageOptions: {
      sourceType: "script",
      globals: { document: "readonly", setInterval: "readonly", Intl: "readonly" },
    },
  },
  {
    // The dashboard's theme script runs in the browser before the app loads.
    files: ["public/theme.js"],
    languageOptions: {
      sourceType: "script",
      globals: { document: "readonly", localStorage: "readonly" },
    },
  },
]);
