export type ExtractedRemote = {
  hostName: string;
  name: string;
  entry: string;
  alias: string | null;
  loadedBy?: string;
};

export type SharedDepUsage = { moduleName: string; version: string };

export type ExtractedSharedDep = {
  sharedName: string;
  versions: string[];
  modules: SharedDepUsage[];
  hasMismatch: boolean;
};

/**
 * How a module relates to a concrete shared `package@version`:
 * - `provides`: the module registered this version in the runtime share scope (`Shared.from`)
 * - `consumes`: the runtime resolved this version for the module (`Shared.useIn`)
 * - `declares`: the module's own config/manifest lists this version (bundled fallback)
 */
export type SharedUsageRelation = "provides" | "consumes" | "declares";

export type SharedUsageRecord = {
  sharedName: string;
  version: string;
  moduleName: string;
  relation: SharedUsageRelation;
  scope: string | null;
  requiredVersion: string | null;
  singleton: boolean | null;
  strictVersion: boolean | null;
  eager: boolean | null;
  loaded: boolean | null;
};

export type ExtractorResult = {
  remotesFromHost: ExtractedRemote[];
  remotesFromRemotes: ExtractedRemote[];
  sharedDependencies: ExtractedSharedDep[];
  sharedUsages: SharedUsageRecord[];
  fetchedEntryUrls: string[];
  hostName: string | null;
  hasFederation: boolean;
  pageUrl: string;
};

export function createExtractor(): () => ExtractorResult {
  return function extractRemotesInPage(): ExtractorResult {
    const fromHost = new Map<string, ExtractedRemote>();
    const fromRemotes = new Map<string, ExtractedRemote>();

    function addToHost(remote: ExtractedRemote) {
      if (remote.entry && !fromHost.has(remote.entry) && !fromRemotes.has(remote.entry))
        fromHost.set(remote.entry, remote);
    }

    function addToRemotes(remote: ExtractedRemote, loadedBy: string) {
      if (!remote.entry || fromHost.has(remote.entry)) return;
      const withLoadedBy = { ...remote, loadedBy };
      if (!fromRemotes.has(remote.entry)) fromRemotes.set(remote.entry, withLoadedBy);
    }

    const federation =
      typeof (window as any).__FEDERATION__ !== "undefined" ? (window as any).__FEDERATION__ : null;

    if (federation && typeof federation === "object") {
      // __INSTANCES__: instance.options.remotes = host's direct remotes
      const instances = federation.__INSTANCES__;
      if (instances && typeof instances === "object") {
        for (const instanceId of Object.keys(instances)) {
          const instance = instances[instanceId];
          if (!instance) continue;

          const hostName = instance.options?.name || instance.name || instanceId;
          const remotesConfig = instance.options?.remotes || instance.remotes;
          if (!remotesConfig) continue;

          if (Array.isArray(remotesConfig)) {
            for (const config of remotesConfig) {
              addToHost({
                hostName,
                name: config.name || config.alias || "unknown",
                entry: config.entry || "",
                alias: config.alias || null,
              });
            }
          } else if (typeof remotesConfig === "object") {
            for (const [alias, value] of Object.entries(remotesConfig)) {
              let name = alias;
              let entry = "";
              if (typeof value === "string") {
                const at = value.indexOf("@");
                name = at !== -1 ? value.slice(0, at).trim() : alias;
                entry = at !== -1 ? value.slice(at + 1).trim() : value;
              } else if (value && typeof value === "object") {
                const v = value as {
                  name?: string;
                  alias?: string;
                  entry?: string;
                  url?: string;
                };
                name = v.name || v.alias || alias;
                entry = v.entry || v.url || "";
              }
              addToHost({
                hostName,
                name,
                entry,
                alias: name !== alias ? alias : null,
              });
            }
          }
        }
      }

      // moduleInfo: host (key without ":") = host remotes; producers (key with ":") = nested remotes
      const moduleInfo = federation.moduleInfo;
      if (moduleInfo && typeof moduleInfo === "object") {
        for (const [key, info] of Object.entries(moduleInfo)) {
          const remotesInfo = (info as any)?.remotesInfo;
          if (!remotesInfo || typeof remotesInfo !== "object") continue;

          const isProducer = key.includes(":");
          const consumerName = key.includes(":") ? key.split(":")[0] : key;

          for (const [remoteName, remoteData] of Object.entries(remotesInfo)) {
            const data = remoteData as { matchedVersion?: string; url?: string } | string;
            const entry = typeof data === "string" ? data : data?.matchedVersion || data?.url || "";
            const remote = {
              hostName: consumerName,
              name: remoteName,
              entry,
              alias: null as string | null,
            };
            if (isProducer) {
              addToRemotes(remote, consumerName);
            } else {
              addToHost(remote);
            }
          }
        }
      }
    }

    const fetchedEntryUrls: string[] = [];

    try {
      const entries = (performance as Performance).getEntriesByType?.("resource") || [];
      for (const entry of entries) {
        const url = ((entry as PerformanceResourceTiming).name || String(entry)).toString();
        if (url.includes("mf-manifest.json") || url.includes("remoteEntry.js")) {
          fetchedEntryUrls.push(url);
        }
      }
    } catch (_) {}

    if (fromHost.size === 0 && fromRemotes.size === 0) {
      try {
        const entries = (performance as Performance).getEntriesByType?.("resource") || [];
        for (const entry of entries) {
          const url = ((entry as PerformanceResourceTiming).name || String(entry)).toString();
          if (!url.includes("mf-manifest.json") && !url.includes("remoteEntry.js")) continue;
          let name = "remote";
          try {
            const urlOrigin = new URL(url, location.origin);
            const path = urlOrigin.pathname;
            const idx =
              path.indexOf("mf-manifest.json") !== -1
                ? path.indexOf("mf-manifest.json")
                : path.indexOf("remoteEntry.js");
            if (idx !== -1) {
              const before = path.slice(0, idx).replace(/\/$/, "");
              const parts = before.split("/").filter(Boolean);
              const staticIdx = parts.indexOf("static");
              name = staticIdx > 0 ? parts[staticIdx - 1] : parts[parts.length - 1] || "remote";
            }
          } catch (_) {}
          addToHost({ hostName: "page", name, entry: url, alias: null });
        }
      } catch (_) {}
    }

    const sharedDeps = (function extractSharedDeps(fed: any) {
      const byName = new Map<string, Map<string, { moduleName: string; version: string }[]>>();
      function add(sharedName: string, moduleName: string, version: string) {
        if (!sharedName) return;
        let perVersion = byName.get(sharedName);
        if (!perVersion) {
          perVersion = new Map();
          byName.set(sharedName, perVersion);
        }
        let list = perVersion.get(version);
        if (!list) {
          list = [];
          perVersion.set(version, list);
        }
        if (!list.some((u) => u.moduleName === moduleName)) list.push({ moduleName, version });
      }
      if (fed && typeof fed === "object") {
        const moduleInfo = fed.moduleInfo;
        if (moduleInfo && typeof moduleInfo === "object") {
          for (const [key, info] of Object.entries(moduleInfo)) {
            const shared = (info as any)?.shared;
            if (!Array.isArray(shared)) continue;
            const moduleName = key.includes(":") ? key.split(":")[0] : key;
            for (const s of shared) {
              const name = s?.sharedName;
              const version = s?.version ?? "";
              add(name, moduleName, version);
            }
          }
        }
        const share = fed.__SHARE__;
        if (share && typeof share === "object") {
          for (const [instanceName, scopes] of Object.entries(share)) {
            if (!scopes || typeof scopes !== "object") continue;
            for (const scopeData of Object.values(scopes)) {
              if (!scopeData || typeof scopeData !== "object") continue;
              for (const [pkgName, versions] of Object.entries(scopeData)) {
                if (!versions || typeof versions !== "object") continue;
                for (const [ver, meta] of Object.entries(versions)) {
                  const m = meta as { useIn?: string[] };
                  const consumers = m?.useIn ?? [instanceName];
                  for (const mod of consumers) add(pkgName, mod, ver);
                }
              }
            }
          }
        }
      }
      const result: {
        sharedName: string;
        versions: string[];
        modules: { moduleName: string; version: string }[];
        hasMismatch: boolean;
      }[] = [];
      for (const [sharedName, perVersion] of byName) {
        const versions = Array.from(perVersion.keys());
        const modules: { moduleName: string; version: string }[] = [];
        for (const list of perVersion.values()) modules.push(...list);
        result.push({
          sharedName,
          versions,
          modules,
          hasMismatch: versions.length > 1,
        });
      }
      return result.sort((a, b) => {
        const aMis = a.hasMismatch ? 1 : 0;
        const bMis = b.hasMismatch ? 1 : 0;
        if (bMis !== aMis) return bMis - aMis;
        return a.sharedName.localeCompare(b.sharedName);
      });
    })(federation);

    // Must stay self-contained: this function is serialized into the page by executeScript.
    const sharedUsages = (function extractSharedUsages(fed: any): SharedUsageRecord[] {
      const records: SharedUsageRecord[] = [];
      const seen = new Set<string>();
      const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
      const bool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);
      const isObject = (v: unknown): v is Record<string, any> => !!v && typeof v === "object";
      const moduleNameOf = (key: string) => (key.includes(":") ? key.split(":")[0] : key);

      function push(record: SharedUsageRecord) {
        if (!record.sharedName || !record.moduleName) return;
        const key = [
          record.relation,
          record.sharedName,
          record.version,
          record.moduleName,
          record.scope ?? "",
        ].join("|");
        if (seen.has(key)) return;
        seen.add(key);
        records.push(record);
      }

      function configFields(shareConfig: unknown) {
        const cfg = isObject(shareConfig) ? shareConfig : {};
        return {
          requiredVersion: str(cfg.requiredVersion),
          singleton: bool(cfg.singleton),
          strictVersion: bool(cfg.strictVersion),
          eager: bool(cfg.eager),
        };
      }

      if (!isObject(fed)) return records;

      // Runtime share scope: __SHARE__[instance][scope][pkg][version] = Shared
      const share = fed.__SHARE__;
      if (isObject(share)) {
        for (const [instanceName, scopes] of Object.entries(share)) {
          if (!isObject(scopes)) continue;
          for (const [scopeName, scopeData] of Object.entries(scopes)) {
            if (!isObject(scopeData)) continue;
            for (const [pkgName, versions] of Object.entries(scopeData)) {
              if (!isObject(versions)) continue;
              for (const [version, meta] of Object.entries(versions)) {
                const m = isObject(meta) ? meta : {};
                const useIn: string[] = Array.isArray(m.useIn)
                  ? m.useIn.filter((c: unknown): c is string => !!str(c))
                  : [];
                const loaded = m.loaded === true || typeof m.lib === "function" || useIn.length > 0;
                const cfg = configFields(m.shareConfig);
                push({
                  sharedName: pkgName,
                  version,
                  moduleName: str(m.from) ?? instanceName,
                  relation: "provides",
                  scope: scopeName,
                  ...cfg,
                  loaded,
                });
                for (const consumer of useIn) {
                  push({
                    sharedName: pkgName,
                    version,
                    moduleName: consumer,
                    relation: "consumes",
                    scope: scopeName,
                    // shareConfig on a Shared entry belongs to its provider, not the consumer
                    requiredVersion: null,
                    singleton: cfg.singleton,
                    strictVersion: null,
                    eager: null,
                    loaded,
                  });
                }
              }
            }
          }
        }
      }

      // Per-instance config: instance.options.shared[pkg] = Shared[] (what each module asks for)
      const instances = fed.__INSTANCES__;
      if (isObject(instances)) {
        for (const [instanceId, instance] of Object.entries(instances)) {
          if (!isObject(instance)) continue;
          const moduleName = str(instance.options?.name) ?? str(instance.name) ?? instanceId;
          const sharedConfig = instance.options?.shared;
          if (!isObject(sharedConfig)) continue;
          for (const [pkgName, entries] of Object.entries(sharedConfig)) {
            const list = Array.isArray(entries) ? entries : [entries];
            for (const entry of list) {
              if (!isObject(entry)) continue;
              const scope = Array.isArray(entry.scope) ? str(entry.scope[0]) : str(entry.scope);
              push({
                sharedName: pkgName,
                version: str(entry.version) ?? "",
                moduleName,
                relation: "declares",
                scope,
                ...configFields(entry.shareConfig),
                loaded: null,
              });
            }
          }
        }
      }

      // Manifest snapshots: moduleInfo[name(:version)].shared = [{ sharedName, version, ... }]
      const moduleInfo = fed.moduleInfo;
      if (isObject(moduleInfo)) {
        for (const [key, info] of Object.entries(moduleInfo)) {
          const shared = isObject(info) ? info.shared : null;
          if (!Array.isArray(shared)) continue;
          for (const s of shared) {
            if (!isObject(s)) continue;
            push({
              sharedName: str(s.sharedName) ?? str(s.name) ?? "",
              version: str(s.version) ?? "",
              moduleName: moduleNameOf(key),
              relation: "declares",
              scope: str(s.shareScope),
              requiredVersion: str(s.requiredVersion),
              singleton: bool(s.singleton),
              strictVersion: bool(s.strictVersion),
              eager: bool(s.eager),
              loaded: null,
            });
          }
        }
      }

      return records;
    })(federation);

    return {
      remotesFromHost: Array.from(fromHost.values()),
      remotesFromRemotes: Array.from(fromRemotes.values()),
      sharedDependencies: sharedDeps,
      sharedUsages,
      fetchedEntryUrls,
      hostName:
        (Array.from(fromHost.values())[0] ?? Array.from(fromRemotes.values())[0])?.hostName ?? null,
      hasFederation: !!federation || fromHost.size > 0 || fromRemotes.size > 0,
      pageUrl: location.href,
    };
  };
}
