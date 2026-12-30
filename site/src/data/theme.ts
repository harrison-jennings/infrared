// The theme button on the site's own pages. The choice is kept where Starlight keeps it
// (starlight-theme), so the docs open in the same theme; APPLY_THEME (scripts.ts) reads it back.

type Theme = "dark" | "light";

function current(): Theme {
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

export function toggleTheme(): void {
  const next: Theme = current() === "light" ? "dark" : "light";
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem("starlight-theme", next);
  } catch {
    // Storage is off: the choice lasts until the page is left.
  }
}

/** Names what the button will do next, for screen readers. */
export function labelThemeButton(button: HTMLButtonElement): void {
  button.setAttribute(
    "aria-label",
    current() === "light" ? "Switch to the dark theme" : "Switch to the light theme",
  );
}
