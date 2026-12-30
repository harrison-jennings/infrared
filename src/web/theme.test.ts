import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { THEME_GROUND, THEME_KEY, themeToggleLabel } from "./theme";

// The theme tokens, which styles.css imports.
const styles = readFileSync("src/web/tokens.css", "utf8");
const page = readFileSync("index.html", "utf8");
const script = readFileSync("public/theme.js", "utf8");

/** The first value a block of the stylesheet gives a token. */
function tokenIn(selector: string, token: string): string | undefined {
  const start = styles.indexOf(`${selector} {`);
  const block = styles.slice(start, styles.indexOf("\n}", start));
  return new RegExp(`${token}: ([^;]+);`).exec(block)?.[1];
}

describe("theme", () => {
  it("labels the toggle with what it does", () => {
    expect(themeToggleLabel("dark")).toBe("Switch to light mode");
    expect(themeToggleLabel("light")).toBe("Switch to dark mode");
  });

  it("colours the browser bar with each theme's ground", () => {
    expect(tokenIn(":root", "--surface-0")).toBe(THEME_GROUND.dark);
    expect(tokenIn(':root[data-theme="light"]', "--surface-0")).toBe(THEME_GROUND.light);
  });

  it("applies the saved choice before first paint with the same key and colours", () => {
    // A blocking script in the head, before the stylesheet and the app.
    expect(page.indexOf('<script src="/theme.js"></script>')).toBeLessThan(page.indexOf("</head>"));
    expect(script).toContain(`localStorage.getItem("${THEME_KEY}") === "light"`);
    expect(script).toContain(`setAttribute("content", "${THEME_GROUND.light}")`);
    expect(page).toContain(`<meta name="theme-color" content="${THEME_GROUND.dark}" />`);
  });
});
