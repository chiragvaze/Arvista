/* eslint-disable @next/next/no-img-element -- thumbnails are small fixed-size display copies (or, in development,
   data URLs of test patterns), shown in a panel that is closed until asked for; the image optimizer adds nothing. */
import type { Ref } from "react";
import type { SketchbookEntry } from "@/lib/studio/entries";
import styles from "../studio.module.css";

export interface IndexItem {
  label: string;
  /** The sheet it is drawn on (1 is the first under the cover). */
  sheet: number;
  spread: number;
  entry?: SketchbookEntry;
  /** Thumbnail URL (a display copy, or a data URL for a development test pattern). */
  thumbnail?: string;
}

/**
 * Overview of the sketchbook: every drawing with its sheet, each a button that opens the book there. A plain panel
 * rather than a modal dialog: focus is not trapped, Escape closes it, and the book stays usable beside it.
 */
export function SketchIndex({
  ref,
  items,
  currentSpread,
  onSelect,
  onClose,
}: {
  ref?: Ref<HTMLElement>;
  items: IndexItem[];
  currentSpread: number;
  onSelect: (spread: number) => void;
  onClose: () => void;
}) {
  return (
    <nav ref={ref} id="sketch-index" className={styles.index} aria-labelledby="sketch-index-title">
      <div className={styles.detailsHeader}>
        <h2 id="sketch-index-title" className={styles.detailsTitle}>
          Index
        </h2>
        <button type="button" className={styles.textButton} onClick={onClose}>
          Close index
        </button>
      </div>
      <ol className={styles.indexList}>
        {items.map((item) => (
          <li key={`${item.sheet}-${item.label}`}>
            <button
              type="button"
              className={styles.indexItem}
              aria-current={item.spread === currentSpread ? "page" : undefined}
              onClick={() => onSelect(item.spread)}
            >
              <span className={styles.indexThumb} aria-hidden="true">
                {item.thumbnail ? <img src={item.thumbnail} alt="" loading="lazy" decoding="async" /> : null}
              </span>
              <span className={styles.indexText}>
                <span className={styles.indexLabel}>{item.label}</span>
                <span className={styles.indexPage}>Sheet {item.sheet}</span>
              </span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}
