// Dark on every first visit; a saved choice (the header's theme toggle) applies before first paint.
// A file of its own, not inline, so the page's Content Security Policy allows no inline script.
try {
  if (localStorage.getItem("infrared.theme") === "light") {
    document.documentElement.dataset.theme = "light";
    document.querySelector('meta[name="theme-color"]').setAttribute("content", "#f3f6f9");
    document.querySelector('meta[name="color-scheme"]').setAttribute("content", "light");
  } else {
    document.documentElement.dataset.theme = "dark";
  }
} catch {
  document.documentElement.dataset.theme = "dark";
}
