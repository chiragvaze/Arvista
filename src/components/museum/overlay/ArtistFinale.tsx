import Link from "next/link";
import type { MouseEvent, Ref } from "react";
import { ARTIST, GALLERY } from "@/content/site";
import styles from "./overlay.module.css";

/** The way through the final archway to the studio, offered on the closing card once the studio is open. */
export interface StudioEntrance {
  href: string;
  /** A plain click walks on through the archway before the studio opens (other clicks follow the link as usual). */
  onEnter: (event: MouseEvent<HTMLAnchorElement>) => void;
  /** The visitor is about to choose it (pointer over it or focus on it): fetch the studio ahead. */
  onIntent: () => void;
}

/** Closing card at the end of the walk, before the arch to the next hall. Faded in by the scroll timeline. */
export function ArtistFinale({ ref, studio }: { ref?: Ref<HTMLElement>; studio?: StudioEntrance }) {
  return (
    <aside ref={ref} className={styles.finale} aria-labelledby="finale-title">
      <p className={styles.finaleEyebrow}>The artist behind {GALLERY.name}</p>
      <h2 id="finale-title" className={styles.finaleName} tabIndex={-1}>
        {ARTIST.name}
      </h2>
      <div className={styles.panelDivider} aria-hidden="true">
        <span className={styles.diamond} />
      </div>
      <p className={styles.finaleStatement}>{ARTIST.statement}</p>
      <div className={styles.finaleActions}>
        {studio && (
          <Link
            className={styles.panelNext}
            href={studio.href}
            prefetch={false}
            onClick={studio.onEnter}
            onPointerEnter={studio.onIntent}
            onFocus={studio.onIntent}
          >
            Enter the studio <span aria-hidden="true">→</span>
          </Link>
        )}
        <a className={studio ? styles.panelBack : styles.panelNext} href="#collection">
          View the collection {studio ? null : <span aria-hidden="true">→</span>}
        </a>
        <a className={styles.panelBack} href="#artist">
          About the artist
        </a>
      </div>
    </aside>
  );
}
