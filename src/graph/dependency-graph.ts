import type { ExtractedRemote, SharedUsageRecord, SharedUsageRelation } from "../extractor";

export type GraphModule = {
  id: string;
  parentId: string | null;
  childIds: string[];
  depth: number;
  isHost: boolean;
  entry: string | null;
  /** null when the module has no remote entry (host or unlinked module) */
  fetched: boolean | null;
};

/**
 * - `in-use`: the runtime resolved this version for at least one module
 * - `unused`: registered in the share scope, but no module resolved it
 * - `declared-only`: only appears in configs/manifests, never registered at runtime
 * - `unknown`: registered, but the runtime does not expose `useIn` to tell who consumes it
 */
export type VersionStatus = "in-use" | "unused" | "declared-only" | "unknown";

export type GraphVersion = {
  id: string;
  sharedName: string;
  version: string;
  providers: string[];
  consumers: string[];
  declarers: string[];
  status: VersionStatus;
  /** a newer version of the same package exists on the page */
  isOutdated: boolean;
  loaded: boolean;
  singleton: boolean;
  strictVersion: boolean;
  eager: boolean;
  scopes: string[];
};

export type GraphPackage = {
  name: string;
  versionIds: string[];
  hasMismatch: boolean;
};

export type GraphEdge = {
  id: string;
  moduleId: string;
  versionId: string;
  relations: SharedUsageRelation[];
  /** range the module asks for when it requests this package */
  requiredVersion: string | null;
};

export type DependencyGraph = {
  /** depth-first order: each host is followed by the remotes it loads */
  modules: GraphModule[];
  moduleById: Map<string, GraphModule>;
  packages: GraphPackage[];
  versionById: Map<string, GraphVersion>;
  edges: GraphEdge[];
};

export type DependencyGraphInput = {
  remotesFromHost: ExtractedRemote[];
  remotesFromRemotes: ExtractedRemote[];
  sharedUsages: SharedUsageRecord[];
  fetchedEntryUrls: string[];
};

export const versionId = (sharedName: string, version: string) => `${sharedName}@${version || "?"}`;

export function buildDependencyGraph(input: DependencyGraphInput): DependencyGraph {
  const fetched = new Set(input.fetchedEntryUrls);
  const moduleById = new Map<string, GraphModule>();
  const hostIds = new Set<string>();

  const isAncestor = (candidateId: string, ofId: string) => {
    const seen = new Set<string>();
    let current = moduleById.get(ofId)?.parentId ?? null;
    while (current && !seen.has(current)) {
      if (current === candidateId) return true;
      seen.add(current);
      current = moduleById.get(current)?.parentId ?? null;
    }
    return false;
  };

  const ensureModule = (
    id: string,
    parentId: string | null = null,
    entry: string | null = null,
  ) => {
    let mod = moduleById.get(id);
    if (!mod) {
      mod = {
        id,
        parentId: null,
        childIds: [],
        depth: 0,
        isHost: false,
        entry: null,
        fetched: null,
      };
      moduleById.set(id, mod);
    }
    if (entry && !mod.entry) {
      mod.entry = entry;
      mod.fetched = fetched.has(entry);
    }
    if (parentId && parentId !== id && !mod.parentId && !isAncestor(id, parentId)) {
      ensureModule(parentId);
      mod.parentId = parentId;
    }
    return mod;
  };

  for (const r of input.remotesFromHost) {
    hostIds.add(r.hostName);
    ensureModule(r.hostName);
    ensureModule(r.name, r.hostName, r.entry);
  }
  for (const r of input.remotesFromRemotes) {
    const parent = r.loadedBy || r.hostName;
    ensureModule(parent);
    ensureModule(r.name, parent, r.entry);
  }
  for (const u of input.sharedUsages) ensureModule(u.moduleName);

  for (const mod of moduleById.values()) {
    if (mod.parentId) moduleById.get(mod.parentId)?.childIds.push(mod.id);
    mod.isHost = !mod.parentId && hostIds.has(mod.id);
  }

  // Depth-first ordering: hosts first, then other roots (modules not linked to any remote config).
  const modules: GraphModule[] = [];
  const visited = new Set<string>();
  const byName = (a: string, b: string) => a.localeCompare(b);
  const visit = (id: string, depth: number) => {
    const mod = moduleById.get(id);
    if (!mod || visited.has(id)) return;
    visited.add(id);
    mod.depth = depth;
    modules.push(mod);
    for (const childId of [...mod.childIds].sort(byName)) visit(childId, depth + 1);
  };
  const roots = Array.from(moduleById.values()).filter((m) => !m.parentId);
  roots.sort((a, b) => Number(b.isHost) - Number(a.isHost) || byName(a.id, b.id));
  for (const root of roots) visit(root.id, 0);
  // Anything left over sits in a parent cycle; show it at the top level rather than dropping it.
  for (const mod of moduleById.values()) visit(mod.id, 0);

  // Ranges each module asks for, keyed by module|package. A provider's own shareConfig counts too.
  const requiredByModulePkg = new Map<string, string>();
  for (const u of input.sharedUsages) {
    if (u.relation === "consumes" || !u.requiredVersion) continue;
    const key = `${u.moduleName}|${u.sharedName}`;
    if (!requiredByModulePkg.has(key)) requiredByModulePkg.set(key, u.requiredVersion);
  }

  const runtimeExposesConsumers = input.sharedUsages.some((u) => u.relation === "consumes");
  const versionById = new Map<string, GraphVersion>();
  const edgeById = new Map<string, GraphEdge>();
  const addUnique = (list: string[], value: string) => {
    if (!list.includes(value)) list.push(value);
  };

  for (const u of input.sharedUsages) {
    const id = versionId(u.sharedName, u.version);
    let v = versionById.get(id);
    if (!v) {
      v = {
        id,
        sharedName: u.sharedName,
        version: u.version,
        providers: [],
        consumers: [],
        declarers: [],
        status: "declared-only",
        isOutdated: false,
        loaded: false,
        singleton: false,
        strictVersion: false,
        eager: false,
        scopes: [],
      };
      versionById.set(id, v);
    }
    if (u.relation === "provides") addUnique(v.providers, u.moduleName);
    if (u.relation === "consumes") addUnique(v.consumers, u.moduleName);
    if (u.relation === "declares") addUnique(v.declarers, u.moduleName);
    if (u.scope) addUnique(v.scopes, u.scope);
    v.loaded ||= u.loaded === true;
    v.singleton ||= u.singleton === true;
    v.strictVersion ||= u.strictVersion === true;
    v.eager ||= u.eager === true;

    const edgeId = `${u.moduleName}->${id}`;
    let edge = edgeById.get(edgeId);
    if (!edge) {
      edge = {
        id: edgeId,
        moduleId: u.moduleName,
        versionId: id,
        relations: [],
        requiredVersion: requiredByModulePkg.get(`${u.moduleName}|${u.sharedName}`) ?? null,
      };
      edgeById.set(edgeId, edge);
    }
    if (!edge.relations.includes(u.relation)) edge.relations.push(u.relation);
  }

  const packageByName = new Map<string, GraphPackage>();
  for (const v of versionById.values()) {
    if (v.consumers.length > 0) v.status = "in-use";
    else if (v.providers.length > 0) v.status = runtimeExposesConsumers ? "unused" : "unknown";
    let pkg = packageByName.get(v.sharedName);
    if (!pkg) {
      pkg = { name: v.sharedName, versionIds: [], hasMismatch: false };
      packageByName.set(v.sharedName, pkg);
    }
    pkg.versionIds.push(v.id);
  }

  for (const pkg of packageByName.values()) {
    const versions = pkg.versionIds.map((id) => versionById.get(id) as GraphVersion);
    versions.sort((a, b) => compareVersions(b.version, a.version));
    pkg.versionIds = versions.map((v) => v.id);
    pkg.hasMismatch = versions.length > 1;
    const newest = versions[0];
    for (const v of versions)
      v.isOutdated = pkg.hasMismatch && compareVersions(v.version, newest.version) < 0;
  }

  const packages = Array.from(packageByName.values()).sort(
    (a, b) => Number(b.hasMismatch) - Number(a.hasMismatch) || byName(a.name, b.name),
  );

  return { modules, moduleById, packages, versionById, edges: Array.from(edgeById.values()) };
}

/** Module ids from the outermost host down to `moduleId`. */
export function tracePath(graph: DependencyGraph, moduleId: string): string[] {
  const path: string[] = [];
  const seen = new Set<string>();
  let current: string | null = moduleId;
  while (current && !seen.has(current)) {
    seen.add(current);
    path.unshift(current);
    current = graph.moduleById.get(current)?.parentId ?? null;
  }
  return path;
}

/** Loose semver comparison; non-numeric parts fall back to string order. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const [core, pre = ""] = v.replace(/^[^\d]*/, "").split("-", 2);
    return { nums: core.split(".").map((n) => Number.parseInt(n, 10) || 0), pre };
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < Math.max(pa.nums.length, pb.nums.length); i++) {
    const diff = (pa.nums[i] ?? 0) - (pb.nums[i] ?? 0);
    if (diff !== 0) return diff;
  }
  if (pa.pre === pb.pre) return 0;
  if (!pa.pre) return 1;
  if (!pb.pre) return -1;
  return pa.pre.localeCompare(pb.pre);
}
