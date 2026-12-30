/**
 * The colour theme: dark on every first visit, light once chosen. The choice is remembered in this
 * browser; index.html's inline script applies it before the page draws, so there is no flash.
 * Applying it to the page is in theme-document.ts.
 */
export type Theme = "dark" | "light";

export const THEME_KEY = "infrared.theme";

/** The browser bar's colour for each theme: its ground colour (`--surface-0`). */
export const THEME_GROUND: Record<Theme, string> = { dark: "#04070a", light: "#f3f6f9" };

/** The toggle's label names what it does, not what is showing. */
export function themeToggleLabel(theme: Theme): string {
  return theme === "light" ? "Switch to dark mode" : "Switch to light mode";
}
