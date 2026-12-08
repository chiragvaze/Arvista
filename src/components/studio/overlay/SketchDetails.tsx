import Link from "next/link";
import type { Ref } from "react";
import { formatCreationDate } from "@/content/paintings";
import type { FaceContent } from "@/lib/studio/bookModel";
import type { SketchbookEntry } from "@/lib/studio/entries";
import styles from "../studio.module.css";

interface ShownFace {
  /** The sheet it is on (1 is the first under the cover). */
  sheet: number;
  content: FaceContent;
}

/**
 * Details of what the open book shows: each drawing's title and whatever else is known about it (nothing is
 * filled in that is not in the manifest), and a link to a related painting where one is documented.
 */
export function SketchDetails({
  ref,
  faces,
  entries,
  onClose,
}: {
  ref?: Ref<HTMLElement>;
  faces: ShownFace[];
  entries: readonly SketchbookEntry[];
  onClose: () => void;
}) {
  return (
    <aside ref={ref} id="sketch-details" className={styles.details} aria-labelledby="sketch-details-title">
      <div className={styles.detailsHeader}>
        <h2 id="sketch-details-title" className={styles.detailsTitle}>
          On this page
        </h2>
        <button type="button" className={styles.textButton} onClick={onClose}>
          Hide details
        </button>
      </div>
      {faces.map(({ sheet, content }) => (
        <section key={sheet} className={styles.detailsItem} aria-label={`Sheet ${sheet}`}>
          <p className={styles.detailsPage}>Sheet {sheet}</p>
          <FaceDetails content={content} entries={entries} />
        </section>
      ))}
    </aside>
  );
}

function FaceDetails({ content, entries }: { content: FaceContent; entries: readonly SketchbookEntry[] }) {
  if (content.kind === "pending") {
    return (
      <>
        <p className={styles.detailsName}>Drawings pending</p>
        <p className={styles.detailsBody}>The artist&rsquo;s pencil sketches are being scanned and will be added to this sketchbook.</p>
      </>
    );
  }
  if (content.kind !== "entry") return <p className={styles.detailsMuted}>Blank page</p>;
  const entry = entries[content.entry];
  if (!entry) return null;
  const facts: [string, string][] = [];
  if (entry.medium) facts.push(["Medium", entry.medium]);
  if (entry.creationDate) facts.push(["Created", formatCreationDate(entry.creationDate)]);
  return (
    <>
      {entry.testPattern && <p className={styles.badge}>Development test pattern · not artwork</p>}
      <p className={styles.detailsName}>{entry.title}</p>
      {entry.description && <p className={styles.detailsBody}>{entry.description}</p>}
      {facts.length > 0 && (
        <dl className={styles.detailsFacts}>
          {facts.map(([term, value]) => (
            <div key={term}>
              <dt>{term}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {entry.related && (
        <Link className={styles.relatedLink} href={`/?at=${entry.related.paintingId}`}>
          View related painting: {entry.related.title} <span aria-hidden="true">→</span>
        </Link>
      )}
    </>
  );
}
