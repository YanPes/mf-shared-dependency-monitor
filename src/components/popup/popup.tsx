import React, { useEffect, useMemo, useState } from "react";
import * as styles from "./popup.module.scss";
import { RemoteCard } from "../remote-card/remote-card";
import { SharedDepsTab } from "../shared-deps-tab/shared-deps-tab";
import { DependencyGraphTab } from "../dependency-graph-tab/dependency-graph-tab";
import { createExtractor } from "../../extractor";
import type { ExtractedSharedDep, SharedUsageRecord } from "../../extractor";
import { buildDependencyGraph } from "../../graph/dependency-graph";
import {
  getAlwaysOpenInWindow,
  openWindowForActiveTab,
  setAlwaysOpenInWindow,
  type ViewContext,
} from "../../popup/view-mode";

export type TabId = "remotes" | "shared-deps" | "graph";

export interface RemoteInfo {
  hostName: string;
  name: string;
  entry: string;
  alias: string | null;
  loadedBy?: string;
}

export interface MFRemotesPayload {
  remotesFromHost: RemoteInfo[];
  remotesFromRemotes: RemoteInfo[];
  sharedDependencies: ExtractedSharedDep[];
  sharedUsages: SharedUsageRecord[];
  fetchedEntryUrls: string[];
  hostName: string | null;
  hasFederation: boolean;
  pageUrl?: string;
}

const resolveTargetTab = async (view: ViewContext): Promise<chrome.tabs.Tab | null> => {
  if (view.mode === "window" && view.targetTabId !== null) {
    try {
      return await chrome.tabs.get(view.targetTabId);
    } catch (_) {
      return null;
    }
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab ?? null;
};

export const Popup = ({ view }: { view: ViewContext }) => {
  const isWindow = view.mode === "window";
  const [data, setData] = useState<MFRemotesPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>("remotes");
  const [showConfigured, setShowConfigured] = useState(false);
  const [alwaysWindow, setAlwaysWindow] = useState(getAlwaysOpenInWindow);

  const refresh = async () => {
    setLoading(true);
    setError(null);
    try {
      const tab = await resolveTargetTab(view);
      if (!tab?.id) {
        setError(isWindow ? "The inspected tab was closed" : "No active tab");
        setData(null);
        return;
      }
      const url = tab.url || "";
      if (
        url.startsWith("chrome://") ||
        url.startsWith("about:") ||
        url.startsWith("moz-extension://")
      ) {
        setError("Cannot scan browser or extension pages");
        setData(null);
        return;
      }

      const results = await chrome.scripting
        .executeScript({
          target: { tabId: tab.id, allFrames: true },
          func: createExtractor(),
          world: "MAIN",
        })
        .catch(() => null);

      if (!results?.length) {
        setError(
          isWindow
            ? "Cannot access this page. If the tab navigated, reopen the inspector from the extension icon."
            : "Cannot access this page",
        );
        setData(null);
        return;
      }

      const fromHostByEntry = new Map<string, RemoteInfo>();
      const fromRemotesByEntry = new Map<string, RemoteInfo>();
      const sharedByName = new Map<string, ExtractedSharedDep>();
      const fetchedUrls = new Set<string>();
      const usagesByKey = new Map<string, SharedUsageRecord>();
      let hasFederation = false;
      for (const r of results) {
        const p = r?.result as MFRemotesPayload | undefined;
        if (!p) continue;
        hasFederation = hasFederation || p.hasFederation;
        for (const remote of p.remotesFromHost || []) {
          if (
            remote.entry &&
            !fromHostByEntry.has(remote.entry) &&
            !fromRemotesByEntry.has(remote.entry)
          )
            fromHostByEntry.set(remote.entry, remote);
        }
        for (const remote of p.remotesFromRemotes || []) {
          if (
            remote.entry &&
            !fromHostByEntry.has(remote.entry) &&
            !fromRemotesByEntry.has(remote.entry)
          )
            fromRemotesByEntry.set(remote.entry, remote);
        }
        for (const url of p.fetchedEntryUrls || []) fetchedUrls.add(url);
        for (const u of p.sharedUsages || []) {
          const key = [u.relation, u.sharedName, u.version, u.moduleName, u.scope ?? ""].join("|");
          if (!usagesByKey.has(key)) usagesByKey.set(key, u);
        }
        for (const sd of p.sharedDependencies || []) {
          const existing = sharedByName.get(sd.sharedName);
          if (!existing) {
            sharedByName.set(sd.sharedName, { ...sd });
          } else {
            const versionSet = new Set([...existing.versions, ...sd.versions]);
            const modMap = new Map(
              existing.modules.map((m) => [`${m.moduleName}:${m.version}`, m]),
            );
            for (const m of sd.modules) modMap.set(`${m.moduleName}:${m.version}`, m);
            sharedByName.set(sd.sharedName, {
              sharedName: sd.sharedName,
              versions: Array.from(versionSet),
              modules: Array.from(modMap.values()),
              hasMismatch: versionSet.size > 1,
            });
          }
        }
      }
      const sharedDeps = Array.from(sharedByName.values()).sort((a, b) => {
        const aMis = a.hasMismatch ? 1 : 0;
        const bMis = b.hasMismatch ? 1 : 0;
        if (bMis !== aMis) return bMis - aMis;
        return a.sharedName.localeCompare(b.sharedName);
      });
      const payload: MFRemotesPayload = {
        remotesFromHost: Array.from(fromHostByEntry.values()),
        remotesFromRemotes: Array.from(fromRemotesByEntry.values()),
        sharedDependencies: sharedDeps,
        sharedUsages: Array.from(usagesByKey.values()),
        fetchedEntryUrls: Array.from(fetchedUrls),
        hostName:
          (Array.from(fromHostByEntry.values())[0] ?? Array.from(fromRemotesByEntry.values())[0])
            ?.hostName ?? null,
        hasFederation,
        pageUrl: (results[0]?.result as MFRemotesPayload)?.pageUrl,
      };
      setData(
        payload ?? {
          remotesFromHost: [],
          remotesFromRemotes: [],
          sharedDependencies: [],
          sharedUsages: [],
          fetchedEntryUrls: [],
          hostName: null,
          hasFederation: false,
        },
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to scan");
      setData(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refresh();
  }, []);

  const allRemotesFromHost = data?.remotesFromHost ?? [];
  const allRemotesFromRemotes = data?.remotesFromRemotes ?? [];
  const fetchedEntryUrls = new Set(data?.fetchedEntryUrls ?? []);
  const sharedDeps = data?.sharedDependencies ?? [];
  const hasFederation = data?.hasFederation ?? false;
  const mismatchCount = sharedDeps.filter((s) => s.hasMismatch).length;
  const configuredRemotesTotal = allRemotesFromHost.length + allRemotesFromRemotes.length;
  const hasConfiguredRemotes = configuredRemotesTotal > 0;
  const sharedDepsBlockedByNoRemotes = !loading && !hasConfiguredRemotes;
  const sharedDepsDisabled = !loading && (!hasFederation || sharedDepsBlockedByNoRemotes);

  const isFetched = (entry: string) => fetchedEntryUrls.has(entry);
  const fetchedTotal =
    allRemotesFromHost.filter((r) => isFetched(r.entry)).length +
    allRemotesFromRemotes.filter((r) => isFetched(r.entry)).length;
  const configuredTotal = configuredRemotesTotal;
  const remotesFromHost = showConfigured
    ? allRemotesFromHost
    : allRemotesFromHost.filter((r) => isFetched(r.entry));
  const remotesFromRemotes = showConfigured
    ? allRemotesFromRemotes
    : allRemotesFromRemotes.filter((r) => isFetched(r.entry));
  const totalRemotes = remotesFromHost.length + remotesFromRemotes.length;
  const pageHost = (() => {
    if (!data?.pageUrl) return null;
    try {
      return new URL(data.pageUrl).host;
    } catch (_) {
      return null;
    }
  })();
  const graph = useMemo(
    () =>
      buildDependencyGraph({
        remotesFromHost: data?.remotesFromHost ?? [],
        remotesFromRemotes: data?.remotesFromRemotes ?? [],
        sharedUsages: data?.sharedUsages ?? [],
        fetchedEntryUrls: data?.fetchedEntryUrls ?? [],
      }),
    [data],
  );
  const graphDisabled = !loading && !hasFederation;
  const graphTabId = "mf-tab-graph";
  const graphPanelId = "mf-panel-graph";
  const remotesTabId = "mf-tab-remotes";
  const sharedDepsTabId = "mf-tab-shared-deps";
  const remotesPanelId = "mf-panel-remotes";
  const sharedDepsPanelId = "mf-panel-shared-deps";

  return (
    <div className={styles.popup} aria-label="Module Federation inspector">
      <header className={styles.header}>
        <div className={styles.titleWrap}>
          <p className={styles.eyebrow}>Runtime observability</p>
          <h1 className={styles.title}>Module Federation Shared Dependency Monitor</h1>
          <p className={styles.subtitle}>
            {pageHost ? `Inspecting ${pageHost}` : "Inspecting active browser tab"}
          </p>
        </div>
        <div className={styles.headerControls}>
          <div className={styles.headerActions}>
            {!isWindow && (
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={() => {
                  openWindowForActiveTab().catch((e) =>
                    setError(e instanceof Error ? e.message : "Could not open window"),
                  );
                }}
                title="Open the inspector in a larger, resizable window"
              >
                Open in window
              </button>
            )}
            <button
              className={styles.refreshBtn}
              onClick={refresh}
              disabled={loading}
              title="Refresh scan results"
              aria-label="Refresh scan results"
            >
              {loading ? "Scanning..." : "Refresh"}
            </button>
          </div>
          <label className={styles.settingToggle}>
            <input
              type="checkbox"
              checked={alwaysWindow}
              onChange={(e) => {
                setAlwaysOpenInWindow(e.target.checked);
                setAlwaysWindow(e.target.checked);
              }}
            />
            Always open in window
          </label>
        </div>
      </header>

      <nav className={styles.tabs} role="tablist" aria-label="Inspector sections">
        <button
          className={`${styles.tab} ${activeTab === "remotes" ? styles.tabActive : ""}`}
          onClick={() => setActiveTab("remotes")}
          id={remotesTabId}
          role="tab"
          aria-selected={activeTab === "remotes"}
          aria-controls={remotesPanelId}
        >
          Remotes
        </button>
        <button
          className={`${styles.tab} ${activeTab === "shared-deps" ? styles.tabActive : ""} ${sharedDepsBlockedByNoRemotes ? styles.tabDisabledNoRemotes : ""}`}
          onClick={() => {
            if (!sharedDepsDisabled) setActiveTab("shared-deps");
          }}
          id={sharedDepsTabId}
          role="tab"
          aria-selected={activeTab === "shared-deps"}
          aria-controls={sharedDepsPanelId}
          aria-disabled={sharedDepsDisabled}
          disabled={sharedDepsDisabled}
        >
          Shared dependencies
          {mismatchCount > 0 && (
            <span className={styles.badge} aria-label={`${mismatchCount} version mismatches`}>
              {mismatchCount}
            </span>
          )}
        </button>
        <button
          className={`${styles.tab} ${activeTab === "graph" ? styles.tabActive : ""}`}
          onClick={() => {
            if (!graphDisabled) setActiveTab("graph");
          }}
          id={graphTabId}
          role="tab"
          aria-selected={activeTab === "graph"}
          aria-controls={graphPanelId}
          aria-disabled={graphDisabled}
          disabled={graphDisabled}
        >
          Dependency graph
        </button>
      </nav>

      <main className={styles.main} aria-live="polite">
        {!error && hasFederation && (
          <section className={styles.metrics} aria-label="Runtime summary">
            <article className={styles.metricCard}>
              <p className={styles.metricLabel}>Fetched remotes</p>
              <p className={styles.metricValue}>{fetchedTotal}</p>
            </article>
            <article className={styles.metricCard}>
              <p className={styles.metricLabel}>Configured remotes</p>
              <p className={styles.metricValue}>{configuredTotal}</p>
            </article>
            <button
              type="button"
              className={`${styles.metricCard} ${styles.metricAction} ${mismatchCount > 0 ? styles.metricWarn : styles.metricOk}`}
              onClick={() => {
                if (!sharedDepsDisabled) setActiveTab("shared-deps");
              }}
              disabled={sharedDepsDisabled}
              aria-label="Open Shared dependencies tab"
              title={
                sharedDepsDisabled
                  ? "Shared dependencies are not available"
                  : "Open Shared dependencies"
              }
            >
              <p className={styles.metricLabel}>Version mismatches</p>
              <p className={styles.metricValue}>{mismatchCount}</p>
            </button>
          </section>
        )}
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        {!error && activeTab === "remotes" && !hasConfiguredRemotes && !loading && (
          <section className={styles.emptyState} aria-label="No remotes detected">
            <p className={styles.empty}>No remotes were found on this page.</p>
            <p className={styles.emptyDetail}>
              This usually means the current route/session does not expose Module Federation remote
              data.
            </p>
            <ul className={styles.emptyList}>
              <li>
                The app exposes <code>window.__FEDERATION__</code> at runtime (for example from{" "}
                <code>@module-federation/enhanced</code>).
              </li>
              <li>
                Or the page fetches federation files such as <code>remoteEntry*.js</code> or{" "}
                <code>mf-manifest*.json</code>.
              </li>
            </ul>
            <p className={styles.emptyDetail}>
              If your app loads remotes after navigation or login, wait for the app to finish
              booting and press Refresh.
            </p>
          </section>
        )}
        {!error && hasFederation && activeTab === "remotes" && hasConfiguredRemotes && (
          <section
            className={`${styles.remotesContent} ${styles.tabPanel}`}
            role="tabpanel"
            id={remotesPanelId}
            aria-labelledby={remotesTabId}
          >
            <div className={styles.remotesHeader}>
              <button
                type="button"
                className={`${styles.toggleBtn} ${showConfigured ? styles.toggleBtnActive : ""}`}
                onClick={() => setShowConfigured((prev) => !prev)}
                aria-pressed={showConfigured}
                aria-describedby="show-configured-help"
              >
                {showConfigured
                  ? "Hide configured and remote-loaded remotes"
                  : "Show configured and remote-loaded remotes"}
              </button>
            </div>
            <p id="show-configured-help" className={styles.toggleHelp}>
              Useful when remotes are configured but have not been fetched yet.
            </p>
            {totalRemotes === 0 && (
              <p className={styles.empty}>
                {showConfigured
                  ? "No remotes are configured."
                  : configuredRemotesTotal > 0
                    ? "No remotes have been fetched yet. Turn on “Show configured remotes too” to inspect configured entries."
                    : "No remotes are connected. The host application may not define remotes."}
              </p>
            )}
            {totalRemotes > 0 && (
              <>
                {remotesFromHost.length > 0 && (
                  <div className={styles.group}>
                    <h3 className={styles.groupTitle}>Defined by the host application</h3>
                    <ul className={styles.list}>
                      {remotesFromHost.map((r, i) => (
                        <li key={`host-${r.entry}-${i}`}>
                          <RemoteCard remote={r} />
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {remotesFromRemotes.length > 0 && (
                  <div className={styles.group}>
                    <h3 className={styles.groupTitle}>Loaded by other remotes</h3>
                    <ul className={styles.list}>
                      {remotesFromRemotes.map((r, i) => (
                        <li key={`remote-${r.entry}-${i}`}>
                          <RemoteCard remote={r} />
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </section>
        )}
        {!error && hasFederation && activeTab === "shared-deps" && (
          <section
            className={styles.tabPanel}
            role="tabpanel"
            id={sharedDepsPanelId}
            aria-labelledby={sharedDepsTabId}
          >
            <SharedDepsTab sharedDeps={sharedDeps} />
          </section>
        )}
        {!error && hasFederation && activeTab === "graph" && (
          <section
            className={styles.tabPanel}
            role="tabpanel"
            id={graphPanelId}
            aria-labelledby={graphTabId}
          >
            <DependencyGraphTab graph={graph} />
          </section>
        )}
      </main>
    </div>
  );
};
