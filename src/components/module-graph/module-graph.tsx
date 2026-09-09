import React, { useMemo, useState } from "react";
import type { ExtractedSharedDep } from "../../extractor";
import type { RemoteInfo } from "../popup/popup";
import * as styles from "./module-graph.module.scss";

type ModuleGraphProps = {
  hostName: string | null;
  pageHost: string | null;
  remotesFromHost: RemoteInfo[];
  remotesFromRemotes: RemoteInfo[];
  sharedDeps: ExtractedSharedDep[];
};

type ModuleNode = {
  id: string;
  label: string;
  subtitle: string;
  kind: "remote" | "runtime";
};

const WIDTH = 752;
const HOST_X = 22;
const MODULE_X = 278;
const DEP_X = 566;
const NODE_WIDTH = 164;
const NODE_HEIGHT = 54;
const TOP = 54;
const GAP = 70;

const keyFor = (value: string) => value.trim().toLowerCase();

export const ModuleGraph: React.FC<ModuleGraphProps> = ({
  hostName,
  pageHost,
  remotesFromHost,
  remotesFromRemotes,
  sharedDeps,
}) => {
  const [mismatchesOnly, setMismatchesOnly] = useState(false);
  const visibleDeps = mismatchesOnly ? sharedDeps.filter((dep) => dep.hasMismatch) : sharedDeps;

  const graph = useMemo(() => {
    const knownRemotes = [...remotesFromHost, ...remotesFromRemotes];
    const modules = new Map<string, ModuleNode>();

    for (const remote of knownRemotes) {
      const label = remote.alias || remote.name;
      modules.set(keyFor(label), {
        id: keyFor(label),
        label,
        subtitle: remote.loadedBy ? `via ${remote.loadedBy}` : "direct remote",
        kind: "remote",
      });
      if (remote.name !== label) modules.set(keyFor(remote.name), modules.get(keyFor(label))!);
    }

    for (const dep of visibleDeps) {
      for (const usage of dep.modules) {
        const id = keyFor(usage.moduleName);
        if (!modules.has(id)) {
          modules.set(id, {
            id,
            label: usage.moduleName,
            subtitle: keyFor(usage.moduleName) === keyFor(hostName || "") ? "host runtime" : "runtime module",
            kind: "runtime",
          });
        }
      }
    }

    const uniqueModules = Array.from(new Map(Array.from(modules.values()).map((node) => [node.id, node])).values())
      .sort((a, b) => a.label.localeCompare(b.label));
    return { modules: uniqueModules };
  }, [hostName, remotesFromHost, remotesFromRemotes, visibleDeps]);

  const rows = Math.max(graph.modules.length, visibleDeps.length, 1);
  const height = Math.max(250, TOP * 2 + (rows - 1) * GAP + NODE_HEIGHT);
  const hostY = Math.max(TOP, height / 2 - NODE_HEIGHT / 2);
  const moduleY = (index: number) => TOP + index * ((height - TOP * 2 - NODE_HEIGHT) / Math.max(graph.modules.length - 1, 1));
  const depY = (index: number) => TOP + index * ((height - TOP * 2 - NODE_HEIGHT) / Math.max(visibleDeps.length - 1, 1));
  const moduleIndex = new Map(graph.modules.map((node, index) => [node.id, index]));
  const remoteByKey = new Map<string, RemoteInfo>();
  for (const remote of [...remotesFromHost, ...remotesFromRemotes]) {
    remoteByKey.set(keyFor(remote.name), remote);
    if (remote.alias) remoteByKey.set(keyFor(remote.alias), remote);
  }

  if (sharedDeps.length === 0 && graph.modules.length === 0) {
    return <p className={styles.empty}>No module relationships were detected in the runtime.</p>;
  }

  return (
    <div className={styles.graphPanel}>
      <div className={styles.toolbar}>
        <div>
          <h2 className={styles.heading}>Runtime module graph</h2>
          <p className={styles.description}>Follow the flow from the active host through its modules to shared runtime packages.</p>
        </div>
        <button
          type="button"
          className={`${styles.filter} ${mismatchesOnly ? styles.filterActive : ""}`}
          onClick={() => setMismatchesOnly((value) => !value)}
          aria-pressed={mismatchesOnly}
        >
          {mismatchesOnly ? "Showing mismatches" : "All dependencies"}
        </button>
      </div>

      <div className={styles.legend} aria-label="Graph legend">
        <span><i className={styles.hostSwatch} />Host</span>
        <span><i className={styles.remoteSwatch} />Remote/module</span>
        <span><i className={styles.syncSwatch} />In sync</span>
        <span><i className={styles.mismatchSwatch} />Version mismatch</span>
        <span><i className={styles.dashedSwatch} />Remote-loaded</span>
      </div>

      {mismatchesOnly && visibleDeps.length === 0 ? (
        <p className={styles.empty}>No version mismatches are present in this runtime.</p>
      ) : (
        <div className={styles.canvas} tabIndex={0} aria-label="Module Federation dependency graph">
          <svg viewBox={`0 0 ${WIDTH} ${height}`} role="img" aria-labelledby="module-graph-title module-graph-description">
            <title id="module-graph-title">Module Federation runtime graph</title>
            <desc id="module-graph-description">The host connects to remote modules, which connect to their shared dependencies.</desc>
            <defs>
              <marker id="arrow-topology" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
                <path d="M0,0 L7,3.5 L0,7 Z" className={styles.topologyArrow} />
              </marker>
              <marker id="arrow-sync" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
                <path d="M0,0 L7,3.5 L0,7 Z" className={styles.syncArrow} />
              </marker>
              <marker id="arrow-mismatch" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
                <path d="M0,0 L7,3.5 L0,7 Z" className={styles.mismatchArrow} />
              </marker>
            </defs>

            <text x={HOST_X} y="25" className={styles.columnLabel}>CURRENT HOST</text>
            <text x={MODULE_X} y="25" className={styles.columnLabel}>REMOTES &amp; MODULES</text>
            <text x={DEP_X} y="25" className={styles.columnLabel}>SHARED DEPENDENCIES</text>

            {graph.modules.map((node, index) => {
              const y = moduleY(index);
              const remote = remoteByKey.get(node.id);
              const loaderId = keyFor(remote?.loadedBy || "");
              const loaderIndex = moduleIndex.get(loaderId);
              const startsAtModule = remote?.loadedBy && loaderIndex !== undefined && loaderId !== node.id;
              const startX = startsAtModule ? MODULE_X + NODE_WIDTH : HOST_X + NODE_WIDTH;
              const startY = startsAtModule ? moduleY(loaderIndex) + NODE_HEIGHT / 2 : hostY + NODE_HEIGHT / 2;
              const endX = MODULE_X;
              const endY = y + NODE_HEIGHT / 2;
              const mid = startX + (endX - startX) / 2;
              return (
                <path
                  key={`topology-${node.id}`}
                  d={`M ${startX} ${startY} C ${mid} ${startY}, ${mid} ${endY}, ${endX - 7} ${endY}`}
                  className={`${styles.topologyEdge} ${startsAtModule ? styles.nestedEdge : ""}`}
                  markerEnd="url(#arrow-topology)"
                />
              );
            })}

            {visibleDeps.flatMap((dep, depIndex) => dep.modules.map((usage) => {
              const sourceIndex = moduleIndex.get(keyFor(usage.moduleName));
              if (sourceIndex === undefined) return null;
              const startX = MODULE_X + NODE_WIDTH;
              const startY = moduleY(sourceIndex) + NODE_HEIGHT / 2;
              const endX = DEP_X;
              const endY = depY(depIndex) + NODE_HEIGHT / 2;
              const mid = startX + (endX - startX) / 2;
              return (
                <path
                  key={`${dep.sharedName}-${usage.moduleName}-${usage.version}`}
                  d={`M ${startX} ${startY} C ${mid} ${startY}, ${mid} ${endY}, ${endX - 7} ${endY}`}
                  className={dep.hasMismatch ? styles.mismatchEdge : styles.syncEdge}
                  markerEnd={dep.hasMismatch ? "url(#arrow-mismatch)" : "url(#arrow-sync)"}
                >
                  <title>{`${usage.moduleName} uses ${dep.sharedName} ${usage.version || "(unknown version)"}`}</title>
                </path>
              );
            }))}

            <g transform={`translate(${HOST_X} ${hostY})`} className={`${styles.node} ${styles.hostNode}`}>
              <rect width={NODE_WIDTH} height={NODE_HEIGHT} rx="12" />
              <text x="14" y="22" className={styles.nodeTitle}>{hostName || pageHost || "Current page"}</text>
              <text x="14" y="41" className={styles.nodeMeta}>{pageHost || "active browser host"}</text>
            </g>

            {graph.modules.map((node, index) => (
              <g key={node.id} transform={`translate(${MODULE_X} ${moduleY(index)})`} className={`${styles.node} ${styles.moduleNode}`}>
                <rect width={NODE_WIDTH} height={NODE_HEIGHT} rx="12" />
                <text x="14" y="22" className={styles.nodeTitle}>{truncate(node.label, 20)}</text>
                <text x="14" y="41" className={styles.nodeMeta}>{node.subtitle}</text>
                <title>{node.label}</title>
              </g>
            ))}

            {visibleDeps.map((dep, index) => (
              <g
                key={dep.sharedName}
                transform={`translate(${DEP_X} ${depY(index)})`}
                className={`${styles.node} ${dep.hasMismatch ? styles.mismatchNode : styles.syncNode}`}
              >
                <rect width={NODE_WIDTH} height={NODE_HEIGHT} rx="12" />
                <text x="14" y="22" className={styles.nodeTitle}>{truncate(dep.sharedName, 20)}</text>
                <text x="14" y="41" className={styles.nodeMeta}>{dep.versions.join(" / ") || "version unknown"}</text>
                <title>{`${dep.sharedName}: ${dep.versions.join(" / ") || "version unknown"}`}</title>
              </g>
            ))}
          </svg>
        </div>
      )}
    </div>
  );
};

function truncate(value: string, maxLength: number) {
  return value.length > maxLength ? `${value.slice(0, maxLength - 1)}…` : value;
}
