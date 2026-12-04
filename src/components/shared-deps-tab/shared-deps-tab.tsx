import React from "react";
import * as styles from "./shared-deps-tab.module.scss";
import type { ExtractedSharedDep } from "../../extractor";
import { compareVersions } from "../../graph/dependency-graph";

type SharedDepsTabProps = {
  sharedDeps: ExtractedSharedDep[];
};

export const SharedDepsTab: React.FC<SharedDepsTabProps> = ({ sharedDeps }) => {
  const mismatches = sharedDeps.filter((s) => s.hasMismatch);
  const inSync = sharedDeps.filter((s) => !s.hasMismatch);

  if (sharedDeps.length === 0) {
    return <p className={styles.empty}>No shared dependencies were detected in the runtime.</p>;
  }

  return (
    <div className={styles.tab}>
      {mismatches.length > 0 && (
        <section className={styles.section} aria-labelledby="mf-deps-mismatch">
          <h2
            id="mf-deps-mismatch"
            className={`${styles.sectionTitle} ${styles.sectionTitleMismatch}`}
          >
            Version mismatches ({mismatches.length})
          </h2>
          <ul className={styles.list}>
            {mismatches.map((dep) => (
              <SharedDepCard key={dep.sharedName} dep={dep} />
            ))}
          </ul>
        </section>
      )}
      {inSync.length > 0 && (
        <section className={styles.section} aria-labelledby="mf-deps-in-sync">
          <h2 id="mf-deps-in-sync" className={styles.sectionTitle}>
            In sync ({inSync.length})
          </h2>
          <ul className={styles.list}>
            {inSync.map((dep) => (
              <SharedDepCard key={dep.sharedName} dep={dep} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
};

function SharedDepCard({ dep }: { dep: ExtractedSharedDep }) {
  // One row per version, newest first, listing the modules on it.
  const versions = [...dep.versions].sort((a, b) => compareVersions(b, a));
  const modulesFor = (version: string) =>
    dep.modules
      .filter((m) => m.version === version)
      .map((m) => m.moduleName)
      .sort((a, b) => a.localeCompare(b));

  return (
    <li className={`${styles.card} ${dep.hasMismatch ? styles.mismatch : ""}`}>
      <h3 className={styles.name}>{dep.sharedName}</h3>
      <dl className={styles.versions}>
        {versions.map((version, i) => {
          const modules = modulesFor(version);
          const older = dep.hasMismatch && i > 0;
          return (
            <div key={version} className={styles.versionRow}>
              <dt className={styles.version}>
                {version || "unknown"}
                {older && <span className={styles.flag}>older</span>}
              </dt>
              <dd className={styles.modules}>
                {modules.length === 0 ? (
                  <span className={styles.none}>No module reported</span>
                ) : (
                  modules.map((name) => (
                    <span key={name} className={styles.module}>
                      {name}
                    </span>
                  ))
                )}
              </dd>
            </div>
          );
        })}
      </dl>
    </li>
  );
}
