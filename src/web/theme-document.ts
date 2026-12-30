import { THEME_GROUND, THEME_KEY, type Theme } from "./theme";

/** The theme the page is showing. */
export function currentTheme(): Theme {
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

/** Shows a theme and remembers it in this browser. */
export function setTheme(theme: Theme): void {
  const root = document.documentElement;
  root.dataset.theme = theme;
  try {
    window.localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Storage can be blocked (private windows); the theme still applies until the page reloads.
  }
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_GROUND[theme]);
  document.querySelector('meta[name="color-scheme"]')?.setAttribute("content", theme);
}

/**
 * Pages print in the light theme, whichever is showing: the print stylesheet only adjusts text,
 * borders and cards, so on the dark theme everything else would stay dark on white paper. The
 * choice on screen comes back after printing and isn't stored.
 */
export function printInLight(target: Window = window): void {
  let shown: string | undefined;
  target.addEventListener("beforeprint", () => {
    const root = target.document.documentElement;
    shown = root.dataset.theme;
    root.dataset.theme = "light";
  });
  target.addEventListener("afterprint", () => {
    if (shown === undefined) return;
    target.document.documentElement.dataset.theme = shown;
    shown = undefined;
  });
}
