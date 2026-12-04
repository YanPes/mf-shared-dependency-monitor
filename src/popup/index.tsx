import React from "react";
import { createRoot } from "react-dom/client";
import "./tokens.css";
import { Popup } from "../components/popup/popup";
import { getAlwaysOpenInWindow, getViewContext, openWindowForActiveTab } from "./view-mode";

const view = getViewContext();
document.documentElement.dataset.view = view.mode;

if (view.mode === "window") {
  // Remember the size the user dragged the window to, for the next "Open in window".
  let timer: number | undefined;
  window.addEventListener("resize", () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      try {
        localStorage.setItem(
          "mf-window-size",
          JSON.stringify({ width: window.outerWidth, height: window.outerHeight }),
        );
      } catch (_) {
        // Storage can be unavailable (e.g. private mode); size memory is optional.
      }
    }, 250);
  });
}

const render = () => {
  const container = document.getElementById("root");
  if (container) createRoot(container).render(<Popup view={view} />);
};

if (view.mode === "popup" && getAlwaysOpenInWindow()) {
  // Hand straight off to the window; fall back to the popup if that fails.
  openWindowForActiveTab()
    .then((opened) => {
      if (!opened) render();
    })
    .catch(render);
} else {
  render();
}
