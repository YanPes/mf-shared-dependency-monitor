import React from "react";
import * as styles from "./remote-card.module.scss";
import type { RemoteInfo } from "../popup/popup";

type RemoteCardProps = {
  remote: RemoteInfo;
  /** Whether the page has fetched this remote's entry yet. */
  fetched: boolean;
};

export const RemoteCard: React.FC<RemoteCardProps> = ({ remote, fetched }) => {
  const displayName = remote.alias || remote.name;
  const owner = remote.loadedBy
    ? { label: "Loaded by", name: remote.loadedBy }
    : remote.hostName
      ? { label: "Host", name: remote.hostName }
      : null;

  return (
    <article
      className={`${styles.card} ${fetched ? "" : styles.notFetched}`}
      aria-label={`Remote ${displayName}${fetched ? "" : ", configured, not fetched"}`}
    >
      <div className={styles.header}>
        <h3 className={styles.name}>{displayName}</h3>
        {remote.alias && (
          <span className={styles.tag} title="Name the remote registered with the runtime">
            Internal id: {remote.name}
          </span>
        )}
        {!fetched && (
          <span
            className={`${styles.tag} ${styles.tagDashed}`}
            title="Configured, but the page has not fetched its entry yet"
          >
            Not fetched
          </span>
        )}
        {owner && (
          <span className={styles.owner}>
            {owner.label} <span className={styles.ownerName}>{owner.name}</span>
          </span>
        )}
      </div>
      <a
        href={remote.entry}
        target="_blank"
        rel="noopener noreferrer"
        className={styles.link}
        title={remote.entry}
      >
        {remote.entry}
      </a>
    </article>
  );
};
