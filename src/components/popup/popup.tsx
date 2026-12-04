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
            : "Cannot access this page. The browser does not let extensions scan it; open the app page you want to inspect and press Refresh.",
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
  const notFetchedTotal = configuredTotal - fetchedTotal;

  const tabs: {
    id: TabId;
    label: string;
    disabled: boolean;
    badge?: { value: number; label: string; warn?: boolean };
  }[] = [
    {
      id: "remotes",
      label: "Remotes",
      disabled: false,
      badge: hasFederation
        ? { value: fetchedTotal, label: `${fetchedTotal} of ${configuredTotal} remotes fetched` }
        : undefined,
    },
    {
      id: "shared-deps",
      label: "Shared dependencies",
      disabled: sharedDepsDisabled,
      badge:
        mismatchCount > 0
          ? { value: mismatchCount, label: `${mismatchCount} version mismatches`, warn: true }
          : undefined,
    },
    { id: "graph", label: "Dependency graph", disabled: graphDisabled },
  ];
  const tabDomId = (id: TabId) => `mf-tab-${id}`;
  const panelDomId = (id: TabId) => `mf-panel-${id}`;

  // Arrow keys move between enabled tabs (WAI-ARIA tabs pattern, automatic activation).
  const onTabsKeyDown = (e: React.KeyboardEvent) => {
    const enabled = tabs.filter((t) => !t.disabled);
    if (enabled.length === 0) return;
    const i = Math.max(
      0,
      enabled.findIndex((t) => t.id === activeTab),
    );
    const next =
      e.key === "ArrowRight"
        ? (i + 1) % enabled.length
        : e.key === "ArrowLeft"
          ? (i - 1 + enabled.length) % enabled.length
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? enabled.length - 1
              : null;
    if (next === null) return;
    e.preventDefault();
    const id = enabled[next].id;
    setActiveTab(id);
    document.getElementById(tabDomId(id))?.focus();
  };

  const panelProps = (id: TabId) => ({
    className: styles.tabPanel,
    role: "tabpanel",
    id: panelDomId(id),
    "aria-labelledby": tabDomId(id),
  });

  return (
    <div className={styles.popup}>
      <header className={styles.header}>
        <div className={styles.titleWrap}>
          <h1 className={styles.title}>Module Federation Shared Dependency Monitor</h1>
          {pageHost && (
            <p className={styles.subtitle} title={data?.pageUrl}>
              {pageHost}
            </p>
          )}
        </div>
        <div className={styles.headerControls}>
          <div className={styles.headerActions}>
            {!isWindow && (
              <button
                type="button"
                className={styles.button}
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
              type="button"
              className={`${styles.button} ${styles.primaryBtn}`}
              onClick={refresh}
              disabled={loading}
              title="Scan the page again, for example after navigation or login"
            >
              {loading && <span className={styles.spinner} aria-hidden="true" />}
              {loading ? "Scanning" : "Refresh"}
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

      <div
        className={styles.tabs}
        role="tablist"
        aria-label="Inspector sections"
        onKeyDown={onTabsKeyDown}
      >
        {tabs.map((t) => {
          const selected = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              className={`${styles.tab} ${selected ? styles.tabActive : ""}`}
              onClick={() => {
                if (!t.disabled) setActiveTab(t.id);
              }}
              id={tabDomId(t.id)}
              role="tab"
              tabIndex={selected ? 0 : -1}
              aria-selected={selected}
              aria-controls={panelDomId(t.id)}
              disabled={t.disabled}
            >
              {t.label}
              {t.badge && (
                <span
                  className={`${styles.badge} ${t.badge.warn ? styles.badgeWarn : ""}`}
                  title={t.badge.label}
                >
                  <span aria-hidden="true">{t.badge.value}</span>
                  <span className={styles.srOnly}>, {t.badge.label}</span>
                </span>
              )}
            </button>
          );
        })}
      </div>

      <main className={styles.main} aria-busy={loading}>
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        {!error && loading && !data && (
          <p className={styles.loading} role="status">
            <span className={styles.spinner} aria-hidden="true" />
            Scanning the page for Module Federation remotes
          </p>
        )}
        {!error && data && activeTab === "remotes" && !hasConfiguredRemotes && !loading && (
          <section {...panelProps("remotes")}>
            <div className={styles.emptyState}>
              <h2 className={styles.emptyTitle}>No remotes found on this page</h2>
              <p className={styles.emptyDetail}>The scan looks for either of these signals:</p>
              <ul className={styles.emptyList}>
                <li>
                  The app exposes <code>window.__FEDERATION__</code> at runtime (for example from{" "}
                  <code>@module-federation/enhanced</code>).
                </li>
                <li>
                  The page fetches federation files such as <code>remoteEntry*.js</code> or{" "}
                  <code>mf-manifest*.json</code>.
                </li>
              </ul>
              <p className={styles.emptyDetail}>
                If remotes load after navigation or login, press Refresh once the app has booted.
              </p>
            </div>
          </section>
        )}
        {!error && hasFederation && activeTab === "remotes" && hasConfiguredRemotes && (
          <section {...panelProps("remotes")}>
            <div className={styles.remotesToolbar}>
              <p className={styles.summary}>
                <strong>{fetchedTotal}</strong> of <strong>{configuredTotal}</strong> configured
                remotes fetched on this page
              </p>
              <button
                type="button"
                className={`${styles.button} ${showConfigured ? styles.toggleBtnActive : ""}`}
                onClick={() => setShowConfigured((prev) => !prev)}
                aria-pressed={showConfigured}
                disabled={notFetchedTotal === 0}
                title={
                  notFetchedTotal === 0
                    ? "Every configured remote has been fetched"
                    : "Include remotes that are configured but have not been fetched yet"
                }
              >
                <span className={styles.check} aria-hidden="true" />
                Show configured remotes
                {notFetchedTotal > 0 && (
                  <span className={styles.buttonCount}>{notFetchedTotal}</span>
                )}
              </button>
            </div>
            {totalRemotes === 0 && (
              <p className={styles.empty}>
                No remotes have been fetched yet. Show configured remotes to inspect their entries.
              </p>
            )}
            {remotesFromHost.length > 0 && (
              <div className={styles.group}>
                <h2 className={styles.groupTitle}>Defined by the host application</h2>
                <ul className={styles.list}>
                  {remotesFromHost.map((r, i) => (
                    <li key={`host-${r.entry}-${i}`}>
                      <RemoteCard remote={r} fetched={isFetched(r.entry)} />
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {remotesFromRemotes.length > 0 && (
              <div className={styles.group}>
                <h2 className={styles.groupTitle}>Loaded by other remotes</h2>
                <ul className={styles.list}>
                  {remotesFromRemotes.map((r, i) => (
                    <li key={`remote-${r.entry}-${i}`}>
                      <RemoteCard remote={r} fetched={isFetched(r.entry)} />
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        )}
        {!error && hasFederation && activeTab === "shared-deps" && (
          <section {...panelProps("shared-deps")}>
            <SharedDepsTab sharedDeps={sharedDeps} />
          </section>
        )}
        {!error && hasFederation && activeTab === "graph" && (
          <section {...panelProps("graph")}>
            <DependencyGraphTab graph={graph} />
          </section>
        )}
      </main>
    </div>
  );
};
