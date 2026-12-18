import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App, viewFromSearch } from "./app/App.tsx";
import "./index.css";

const view = viewFromSearch(window.location.search);
if (view === "overlay") document.documentElement.classList.add("overlay-view");

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root");
createRoot(root).render(
  <StrictMode>
    <App view={view} />
  </StrictMode>,
);
