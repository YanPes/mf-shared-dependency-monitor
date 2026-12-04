export type ViewMode = "popup" | "window";

export interface ViewContext {
  mode: ViewMode;
  /** In window mode: the tab the inspector was opened for. */
  targetTabId: number | null;
}

export const getViewContext = (): ViewContext => {
  const params = new URLSearchParams(window.location.search);
  const tabId = Number(params.get("tabId"));
  const hasTab = Number.isInteger(tabId) && tabId >= 0;
  return {
    mode: params.get("view") === "window" && hasTab ? "window" : "popup",
    targetTabId: hasTab ? tabId : null,
  };
};

const ALWAYS_WINDOW_KEY = "mf-always-open-in-window";

export const getAlwaysOpenInWindow = (): boolean => {
  try {
    return localStorage.getItem(ALWAYS_WINDOW_KEY) === "true";
  } catch (_) {
    return false;
  }
};

export const setAlwaysOpenInWindow = (value: boolean) => {
  try {
    localStorage.setItem(ALWAYS_WINDOW_KEY, String(value));
  } catch (_) {
    // Without storage the setting simply does not persist.
  }
};

const DEFAULT_MAX = { width: 1440, height: 960 };
const MIN = { width: 420, height: 480 };

const readStoredSize = (): { width: number; height: number } | null => {
  try {
    const raw = localStorage.getItem("mf-window-size");
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (typeof parsed?.width === "number" && typeof parsed?.height === "number") return parsed;
  } catch (_) {
    // Ignore corrupt or unavailable storage.
  }
  return null;
};

/** Opens the inspector in a standalone, resizable browser window bound to `tabId`. */
export const openInspectorWindow = async (tabId: number) => {
  const availW = window.screen.availWidth || DEFAULT_MAX.width;
  const availH = window.screen.availHeight || DEFAULT_MAX.height;
  const stored = readStoredSize();
  const clamp = (v: number, min: number, max: number) =>
    Math.round(Math.min(Math.max(v, min), max));

  const width = clamp(
    stored?.width ?? Math.min(DEFAULT_MAX.width, availW * 0.85),
    MIN.width,
    availW,
  );
  const height = clamp(
    stored?.height ?? Math.min(DEFAULT_MAX.height, availH * 0.85),
    MIN.height,
    availH,
  );

  const url = new URL(window.location.href);
  url.search = "";
  url.searchParams.set("view", "window");
  url.searchParams.set("tabId", String(tabId));

  await chrome.windows.create({
    url: url.toString(),
    type: "popup",
    width,
    height,
    left: Math.round(
      ((window.screen as { availLeft?: number }).availLeft ?? 0) + (availW - width) / 2,
    ),
    top: Math.round(
      ((window.screen as { availTop?: number }).availTop ?? 0) + (availH - height) / 2,
    ),
  });
};

/** From the popup: open the window for the tab the popup was opened on, then close the popup. */
export const openWindowForActiveTab = async (): Promise<boolean> => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined) return false;
  await openInspectorWindow(tab.id);
  window.close();
  return true;
};
