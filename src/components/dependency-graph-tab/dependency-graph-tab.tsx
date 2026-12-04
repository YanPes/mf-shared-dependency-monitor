import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import * as styles from "./dependency-graph-tab.module.scss";
import {
  type DependencyGraph,
  type GraphEdge,
  type GraphVersion,
  type VersionStatus,
  tracePath,
} from "../../graph/dependency-graph";

type Selection = { kind: "module" | "version" | "package"; id: string } | null;

type DependencyGraphTabProps = {
  graph: DependencyGraph;
};

const ROW_HEIGHT = 32;
const NODE_HEIGHT = 24;
// Column widths shrink with the canvas, between these bounds.
const MODULE_COL_WIDTH = { min: 112, max: 168 };
const VERSION_COL_WIDTH = { min: 128, max: 192 };
const INDENT = 16;
/** Version nodes sit one grid step to the right of their package heading. */
const VERSION_INDENT = 8;
/** Keep in sync with `.canvas { min-width }`: min module col + gap + min version col. */
const MIN_EDGE_GAP = 40;

const STATUS_LABEL: Record<VersionStatus, string> = {
  "in-use": "in use",
  unused: "unused",
  "declared-only": "declared only",
  unknown: "usage unknown",
};

const STATUS_HELP: Record<VersionStatus, string> = {
  "in-use": "The runtime resolved this version for at least one module.",
  unused:
    "Registered in the share scope, but no module resolved it. Usually a leftover fallback from the provider listed below.",
  "declared-only":
    "Only listed in a config or manifest. It was never registered in the runtime share scope.",
  unknown: "Registered, but this runtime does not expose which modules consume it.",
};

const STATUS_CLASS: Record<VersionStatus, string | undefined> = {
  "in-use": undefined,
  unused: styles.statusUnused,
  "declared-only": styles.statusDeclaredOnly,
  unknown: styles.statusUnknown,
};

const EDGE_CLASS = {
  consumes: styles.edgeConsumes,
  provides: styles.edgeProvides,
  declares: styles.edgeDeclares,
} as const;

/** Status words for a version, most actionable first; empty when it is simply in use. */
const versionFlags = (v: GraphVersion) =>
  [v.isOutdated && "older", v.status !== "in-use" && STATUS_LABEL[v.status]]
    .filter(Boolean)
    .join(" · ");

const isProblem = (v: GraphVersion) =>
  v.isOutdated || v.status === "unused" || v.status === "declared-only";

const edgeKind = (edge: GraphEdge): keyof typeof EDGE_CLASS =>
  edge.relations.includes("consumes")
    ? "consumes"
    : edge.relations.includes("provides")
      ? "provides"
      : "declares";

export const DependencyGraphTab: React.FC<DependencyGraphTabProps> = ({ graph }) => {
  const [query, setQuery] = useState("");
  const [problemsOnly, setProblemsOnly] = useState(false);
  const [selection, setSelection] = useState<Selection>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [canvasWidth, setCanvasWidth] = useState(480);

  const hasData = graph.versionById.size > 0;
  useLayoutEffect(() => {
    if (!hasData) return;
    const el = canvasRef.current;
    if (!el) return;
    // Nodes are positioned inside the wrapper's padding, so measure the content box:
    // clientWidth includes padding and would push the version column past the edge.
    const update = () => {
      const cs = getComputedStyle(el);
      const content = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      setCanvasWidth(content > 0 ? content : 480);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasData]);

  const edgesByModule = useMemo(() => groupBy(graph.edges, (e) => e.moduleId), [graph]);
  const edgesByVersion = useMemo(() => groupBy(graph.edges, (e) => e.versionId), [graph]);

  const view = useMemo(() => {
    const q = query.trim().toLowerCase();
    const moduleMatches = new Set(
      q ? graph.modules.filter((m) => m.id.toLowerCase().includes(q)).map((m) => m.id) : [],
    );

    const packages = graph.packages
      .map((pkg) => {
        const versions = pkg.versionIds
          .map((id) => graph.versionById.get(id) as GraphVersion)
          .filter((v) => !problemsOnly || pkg.hasMismatch || isProblem(v));
        return { pkg, versions };
      })
      .filter(({ pkg, versions }) => {
        if (versions.length === 0) return false;
        if (!q) return true;
        if (pkg.name.toLowerCase().includes(q)) return true;
        return versions.some((v) =>
          (edgesByVersion.get(v.id) ?? []).some((e) => moduleMatches.has(e.moduleId)),
        );
      });

    const visibleVersionIds = new Set(
      packages.flatMap(({ versions }) => versions.map((v) => v.id)),
    );
    const filtering = q !== "" || problemsOnly;
    const visibleModuleIds = new Set<string>();
    for (const mod of graph.modules) {
      const touchesVisible = (edgesByModule.get(mod.id) ?? []).some((e) =>
        visibleVersionIds.has(e.versionId),
      );
      if (!filtering || touchesVisible || moduleMatches.has(mod.id)) {
        for (const id of tracePath(graph, mod.id)) visibleModuleIds.add(id);
      }
    }
    const modules = graph.modules.filter((m) => visibleModuleIds.has(m.id));
    const edges = graph.edges.filter(
      (e) => visibleVersionIds.has(e.versionId) && visibleModuleIds.has(e.moduleId),
    );
    return { packages, modules, edges };
  }, [graph, query, problemsOnly, edgesByModule, edgesByVersion]);

  const layout = useMemo(() => {
    const moduleY = new Map<string, number>();
    view.modules.forEach((m, i) => moduleY.set(m.id, i * ROW_HEIGHT));
    const versionY = new Map<string, number>();
    const packageY = new Map<string, number>();
    let row = 0;
    for (const { pkg, versions } of view.packages) {
      packageY.set(pkg.name, row * ROW_HEIGHT);
      row++;
      for (const v of versions) {
        versionY.set(v.id, row * ROW_HEIGHT);
        row++;
      }
    }
    const height = Math.max(view.modules.length, row, 1) * ROW_HEIGHT;
    return { moduleY, versionY, packageY, height };
  }, [view]);

  // Everything connected to the selection, including the host chain above each module.
  const highlight = useMemo(() => {
    if (!selection) return null;
    const modules = new Set<string>();
    const versions = new Set<string>();
    const edges = new Set<string>();
    const touchEdge = (e: GraphEdge) => {
      edges.add(e.id);
      versions.add(e.versionId);
      for (const id of tracePath(graph, e.moduleId)) modules.add(id);
    };
    if (selection.kind === "module") {
      for (const id of tracePath(graph, selection.id)) modules.add(id);
      for (const e of edgesByModule.get(selection.id) ?? []) touchEdge(e);
    } else {
      const versionIds =
        selection.kind === "version"
          ? [selection.id]
          : (graph.packages.find((p) => p.name === selection.id)?.versionIds ?? []);
      for (const id of versionIds) {
        versions.add(id);
        for (const e of edgesByVersion.get(id) ?? []) touchEdge(e);
      }
    }
    return { modules, versions, edges };
  }, [selection, graph, edgesByModule, edgesByVersion]);

  const toggle = (next: NonNullable<Selection>) =>
    setSelection((cur) => (cur?.kind === next.kind && cur.id === next.id ? null : next));

  const fit = (share: number, { min, max }: { min: number; max: number }) =>
    Math.round(Math.min(max, Math.max(min, canvasWidth * share)));
  const moduleColWidth = fit(0.38, MODULE_COL_WIDTH);
  const versionColWidth = fit(0.42, VERSION_COL_WIDTH);
  const versionColX = Math.max(canvasWidth - versionColWidth, moduleColWidth + MIN_EDGE_GAP);
  const problemCount = Array.from(graph.versionById.values()).filter(isProblem).length;

  if (!hasData) {
    return (
      <p className={styles.empty}>
        No shared dependency usage was found in the runtime. The graph needs{" "}
        <code>window.__FEDERATION__</code> share scope or manifest data.
      </p>
    );
  }

  return (
    <div
      className={styles.root}
      onKeyDown={(e) => {
        if (e.key === "Escape") setSelection(null);
      }}
    >
      <div className={styles.toolbar}>
        <input
          type="search"
          className={`${styles.control} ${styles.search}`}
          placeholder="Filter packages or modules"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Filter graph by package or module name"
        />
        <button
          type="button"
          className={`${styles.control} ${styles.toggleBtn} ${problemsOnly ? styles.toggleBtnActive : ""}`}
          onClick={() => setProblemsOnly((p) => !p)}
          aria-pressed={problemsOnly}
          disabled={problemCount === 0 && !problemsOnly}
          title="Show only packages with mismatches, and versions that are outdated, unused or declared only"
        >
          <span className={styles.check} aria-hidden="true" />
          Problems only
          <span className={styles.buttonCount}>{problemCount}</span>
        </button>
      </div>

      <div className={styles.layout}>
        <div className={`${styles.panel} ${styles.canvasWrap}`} ref={canvasRef}>
          <div className={styles.columnHeads}>
            <span>Host → remotes</span>
            <span>Shared package @ version</span>
          </div>
          {view.packages.length === 0 ? (
            <p className={styles.empty}>Nothing matches the current filter.</p>
          ) : (
            <div
              className={styles.canvas}
              style={{ height: layout.height }}
              onClick={(e) => {
                if (e.target === e.currentTarget) setSelection(null);
              }}
            >
              <svg
                className={styles.edges}
                width={Math.max(canvasWidth, versionColX + versionColWidth)}
                height={layout.height}
                aria-hidden="true"
              >
                {view.edges.map((edge) => {
                  const y1 = layout.moduleY.get(edge.moduleId);
                  const y2 = layout.versionY.get(edge.versionId);
                  if (y1 === undefined || y2 === undefined) return null;
                  const x1 = moduleColWidth;
                  const x2 = versionColX;
                  const cy1 = y1 + NODE_HEIGHT / 2;
                  const cy2 = y2 + NODE_HEIGHT / 2;
                  const mid = (x1 + x2) / 2;
                  const state = !highlight
                    ? ""
                    : highlight.edges.has(edge.id)
                      ? styles.on
                      : styles.off;
                  return (
                    <path
                      key={edge.id}
                      d={`M${x1},${cy1} C${mid},${cy1} ${mid},${cy2} ${x2},${cy2}`}
                      className={`${styles.edge} ${EDGE_CLASS[edgeKind(edge)]} ${state}`}
                    />
                  );
                })}
              </svg>

              {view.modules.map((mod) => {
                const y = layout.moduleY.get(mod.id) ?? 0;
                const indent = Math.min(mod.depth, 4) * INDENT;
                const selected = selection?.kind === "module" && selection.id === mod.id;
                const state = !highlight
                  ? ""
                  : highlight.modules.has(mod.id)
                    ? styles.on
                    : styles.off;
                return (
                  <button
                    key={mod.id}
                    type="button"
                    className={`${styles.node} ${styles.moduleNode} ${mod.isHost ? styles.hostNode : ""} ${mod.fetched === false ? styles.notFetched : ""} ${selected ? styles.selected : ""} ${state}`}
                    style={{ top: y, left: indent, width: moduleColWidth - indent }}
                    onClick={() => toggle({ kind: "module", id: mod.id })}
                    title={tracePath(graph, mod.id).join(" › ")}
                    aria-pressed={selected}
                  >
                    {mod.depth > 0 && <span className={styles.branch} aria-hidden="true" />}
                    <span className={styles.label}>{mod.id}</span>
                  </button>
                );
              })}

              {view.packages.map(({ pkg, versions }) => {
                const headY = layout.packageY.get(pkg.name) ?? 0;
                const headSelected = selection?.kind === "package" && selection.id === pkg.name;
                return (
                  <React.Fragment key={`pkg-${pkg.name}`}>
                    <button
                      type="button"
                      className={`${styles.packageHead} ${pkg.hasMismatch ? styles.packageMismatch : ""} ${headSelected ? styles.selected : ""}`}
                      style={{ top: headY, left: versionColX, width: versionColWidth }}
                      onClick={() => toggle({ kind: "package", id: pkg.name })}
                      title={pkg.hasMismatch ? `${pkg.name}: version mismatch` : pkg.name}
                      aria-pressed={headSelected}
                    >
                      <span className={styles.label}>{pkg.name}</span>
                    </button>
                    {versions.map((v) => {
                      const y = layout.versionY.get(v.id) ?? 0;
                      const selected = selection?.kind === "version" && selection.id === v.id;
                      const state = !highlight
                        ? ""
                        : highlight.versions.has(v.id)
                          ? styles.on
                          : styles.off;
                      const flags = versionFlags(v);
                      return (
                        <button
                          key={v.id}
                          type="button"
                          className={`${styles.node} ${styles.versionNode} ${STATUS_CLASS[v.status] ?? ""} ${v.isOutdated ? styles.outdated : ""} ${selected ? styles.selected : ""} ${state}`}
                          style={{
                            top: y,
                            left: versionColX + VERSION_INDENT,
                            width: versionColWidth - VERSION_INDENT,
                          }}
                          onClick={() => toggle({ kind: "version", id: v.id })}
                          title={flags ? `${v.id}: ${flags}` : `${v.id}: in use`}
                          aria-label={`${v.id}${flags ? `, ${flags}` : ""}`}
                          aria-pressed={selected}
                        >
                          <span className={styles.dot} aria-hidden="true" />
                          <span className={styles.versionText}>{v.version || "unknown"}</span>
                          {flags && <span className={styles.flag}>{flags}</span>}
                        </button>
                      );
                    })}
                  </React.Fragment>
                );
              })}
            </div>
          )}
        </div>

        <aside
          className={`${styles.panel} ${styles.details}`}
          aria-live="polite"
          aria-label="Selection details"
        >
          <Details
            key={selection ? `${selection.kind}:${selection.id}` : "none"}
            graph={graph}
            selection={selection}
            onSelect={setSelection}
          />
        </aside>
      </div>
    </div>
  );
};

function Details({
  graph,
  selection,
  onSelect,
}: {
  graph: DependencyGraph;
  selection: Selection;
  onSelect: (s: Selection) => void;
}) {
  const moduleLink = (id: string) => (
    <button
      type="button"
      className={styles.linkBtn}
      onClick={() => onSelect({ kind: "module", id })}
    >
      {id}
    </button>
  );

  const pathTo = (id: string) => {
    const path = tracePath(graph, id);
    return (
      <span className={styles.path}>
        {path.map((p, i) => (
          <React.Fragment key={p}>
            {i > 0 && <span className={styles.pathSep}>›</span>}
            {moduleLink(p)}
          </React.Fragment>
        ))}
      </span>
    );
  };

  /** `short` drops the package name, for lists already scoped to one package. */
  const versionLink = (id: string, short = false) => {
    const v = graph.versionById.get(id);
    const flags = v ? versionFlags(v) : "";
    return (
      <>
        <button
          type="button"
          className={styles.linkBtn}
          onClick={() => onSelect({ kind: "version", id })}
          aria-label={short ? id : undefined}
        >
          {short && v ? v.version || "unknown" : id}
        </button>
        {flags && <span className={styles.inlineFlag}> {flags}</span>}
      </>
    );
  };

  if (!selection) {
    return (
      <div className={styles.detailsBody}>
        <div className={styles.detailsHead}>
          <h2 className={styles.detailsTitle}>How to read this</h2>
          <p className={styles.muted}>
            Select a module, package or version to trace it back to the host that loads it.
          </p>
        </div>
        <ul className={styles.legend}>
          <li>
            <Swatch kind="consumes" /> uses: the runtime resolved this version for the module
          </li>
          <li>
            <Swatch kind="provides" /> provides: the module registered it in the share scope
          </li>
          <li>
            <Swatch kind="declares" /> declares: only in the module's config or manifest
          </li>
        </ul>
      </div>
    );
  }

  if (selection.kind === "module") {
    const mod = graph.moduleById.get(selection.id);
    if (!mod) return null;
    const edges = graph.edges.filter((e) => e.moduleId === mod.id);
    const byRelation = (r: GraphEdge["relations"][number]) =>
      edges
        .filter((e) => e.relations.includes(r))
        .sort((a, b) => a.versionId.localeCompare(b.versionId));
    const sections: [string, GraphEdge[]][] = [
      ["Uses", byRelation("consumes")],
      ["Provides", byRelation("provides")],
      ["Declares", byRelation("declares")],
    ];
    return (
      <div className={styles.detailsBody}>
        <div className={styles.detailsHead}>
          <h2 className={styles.detailsTitle}>{mod.id}</h2>
          <p className={styles.kicker}>
            {mod.isHost
              ? "Host"
              : mod.parentId
                ? "Remote"
                : "Module (not linked to a remote config)"}
            {mod.fetched === true && " · fetched"}
            {mod.fetched === false && " · configured, not fetched"}
          </p>
        </div>
        <Field label="Load chain">{pathTo(mod.id)}</Field>
        {mod.entry && (
          <Field label="Entry">
            <a className={styles.url} href={mod.entry} target="_blank" rel="noopener noreferrer">
              {mod.entry}
            </a>
          </Field>
        )}
        {sections.map(([label, list]) =>
          list.length === 0 ? null : (
            <Field key={label} label={`${label} (${list.length})`}>
              <ul className={styles.plainList}>
                {list.map((e) => (
                  <li key={e.id}>
                    {versionLink(e.versionId)}
                    {e.requiredVersion && label !== "Provides" && (
                      <span className={styles.range}> wants {e.requiredVersion}</span>
                    )}
                  </li>
                ))}
              </ul>
            </Field>
          ),
        )}
      </div>
    );
  }

  if (selection.kind === "package") {
    const pkg = graph.packages.find((p) => p.name === selection.id);
    if (!pkg) return null;
    return (
      <div className={styles.detailsBody}>
        <div className={styles.detailsHead}>
          <h2 className={styles.detailsTitle}>{pkg.name}</h2>
          <p className={styles.kicker}>
            {pkg.versionIds.length} version{pkg.versionIds.length === 1 ? "" : "s"}
            {pkg.hasMismatch && " · mismatch"}
          </p>
        </div>
        <ul className={styles.plainList}>
          {pkg.versionIds.map((id) => {
            const v = graph.versionById.get(id) as GraphVersion;
            return (
              <li key={id}>
                {versionLink(id, true)}
                <span className={styles.range}>
                  {" "}
                  {v.consumers.length} user{v.consumers.length === 1 ? "" : "s"}
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    );
  }

  const v = graph.versionById.get(selection.id);
  if (!v) return null;
  const pkg = graph.packages.find((p) => p.name === v.sharedName);
  const requiredFor = (moduleId: string) =>
    graph.edges.find((e) => e.moduleId === moduleId && e.versionId === v.id)?.requiredVersion;
  const moduleList = (ids: string[], showRange: boolean) => (
    <ul className={styles.plainList}>
      {ids.map((id) => {
        const range = showRange ? requiredFor(id) : null;
        return (
          <li key={id}>
            {pathTo(id)}
            {range && <span className={styles.range}> wants {range}</span>}
          </li>
        );
      })}
    </ul>
  );
  const config = [
    v.singleton && "singleton",
    v.strictVersion && "strictVersion",
    v.eager && "eager",
    v.loaded && "loaded",
  ].filter(Boolean);

  return (
    <div className={styles.detailsBody}>
      <div className={styles.detailsHead}>
        <h2 className={styles.detailsTitle}>
          <button
            type="button"
            className={styles.linkBtn}
            onClick={() => onSelect({ kind: "package", id: v.sharedName })}
          >
            {v.sharedName}
          </button>
          <span className={styles.versionTag}>@{v.version || "unknown"}</span>
        </h2>
        <p className={styles.kicker}>
          {STATUS_LABEL[v.status]}
          {v.isOutdated && " · older version"}
          {v.scopes.length > 0 && ` · scope ${v.scopes.join(", ")}`}
        </p>
        <p className={styles.muted}>{STATUS_HELP[v.status]}</p>
      </div>
      {v.isOutdated && pkg && (
        <p className={styles.warn}>
          A newer version is on the page: {graph.versionById.get(pkg.versionIds[0])?.version}.
        </p>
      )}
      {v.consumers.length > 0 && (
        <Field label={`Used by (${v.consumers.length})`}>{moduleList(v.consumers, true)}</Field>
      )}
      {v.providers.length > 0 && (
        <Field label={`Provided by (${v.providers.length})`}>
          {moduleList(v.providers, false)}
        </Field>
      )}
      {v.declarers.length > 0 && (
        <Field label={`Declared by (${v.declarers.length})`}>{moduleList(v.declarers, true)}</Field>
      )}
      {config.length > 0 && <Field label="Share config">{config.join(" · ")}</Field>}
    </div>
  );
}

function Swatch({ kind }: { kind: keyof typeof EDGE_CLASS }) {
  return (
    <svg className={styles.swatch} width="16" height="8" aria-hidden="true">
      <line
        className={`${styles.edge} ${styles.on} ${EDGE_CLASS[kind]}`}
        x1="0"
        y1="4"
        x2="16"
        y2="4"
      />
    </svg>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className={styles.field}>
      <p className={styles.fieldLabel}>{label}</p>
      <div className={styles.fieldValue}>{children}</div>
    </div>
  );
}

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = map.get(k);
    if (list) list.push(item);
    else map.set(k, [item]);
  }
  return map;
}
