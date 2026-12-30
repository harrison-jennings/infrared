import { useState } from "react";
import { type Theme, themeToggleLabel } from "../theme";
import { currentTheme, setTheme } from "../theme-document";

/** A sun/moon button: it shows the current theme (a moon in dark, a sun in light). */
export function ThemeToggle() {
  const [theme, setShown] = useState<Theme>(currentTheme);
  return (
    <button
      type="button"
      className="theme-toggle"
      aria-label={themeToggleLabel(theme)}
      onClick={() => {
        const next = theme === "light" ? "dark" : "light";
        setTheme(next);
        setShown(next);
      }}
    >
      <svg className="theme-sun" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
      </svg>
      <svg className="theme-moon" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />
      </svg>
    </button>
  );
}
