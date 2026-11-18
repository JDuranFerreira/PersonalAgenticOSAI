/* ==========================================================================
   Agentic OS — Entry point
   Served on localhost via Vite.
 ========================================================================== */
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { loadUiSettings, applyUiSettings } from "./utils/theme";
import "./index.css";

// Apply the saved theme before the first render so there is no flash of the
// wrong theme on reload.
applyUiSettings(loadUiSettings());

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
