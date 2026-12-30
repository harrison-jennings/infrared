import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import wasmUrl from "sql.js/dist/sql-wasm.wasm?url";
import { startDemo } from "@infrared/demo-server";
import { App } from "../../web/App";
import { configureApp } from "../../web/app-config";
import "../../web/styles.css";
import { printInLight } from "../../web/theme-document";
import { DemoBar } from "./DemoBar";
import "./demo.css";
import { installHtmlRewriter } from "./html-rewriter";

const root = document.getElementById("root");
if (root === null) {
  throw new Error("Missing #root element");
}

// The migrations, in order, to build the in-page database from.
const migrations = Object.entries(
  import.meta.glob<string>("../../../migrations/*.sql", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([, sql]) => sql);

installHtmlRewriter();
// Alert email needs the dashboard on HTTPS; locally the demo is served over HTTP, which the
// simulated network doesn't mind.
const origin = `https://${window.location.host}`;
const server = startDemo({ wasmUrl, migrations, origin });

configureApp({
  fetch: async (path, init) => (await server).fetch(path, init),
  linksOut: false,
  topBar: <DemoBar />,
  drill: false,
});

printInLight();

createRoot(root).render(
  <StrictMode>
    <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, "")}>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
