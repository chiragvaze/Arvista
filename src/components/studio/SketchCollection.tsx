import Image from "next/image";
import Link from "next/link";
import type { Sketch } from "@/types/artwork";
import { formatCreationDate, paintings } from "@/content/paintings";
import { ARTIST } from "@/content/site";
import styles from "@/components/gallery/ArtworkDetails.module.css";

/**
 * The sketchbook as plain, semantic HTML below the 3D studio, in the same form as the gallery's collection: what
 * search engines and screen readers find, what visitors see without WebGL, and a way to browse every drawing
 * without dragging anything. Says plainly when the drawings are still to come.
 */
export function SketchCollection({ sketches }: { sketches: Sketch[] }) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    <section id="sketches" className={styles.collection} aria-labelledby="sketches-title" tabIndex={-1}>
      <header className={styles.header}>
        <p className={styles.eyebrow}>The studio</p>
        <h2 id="sketches-title" className={styles.title}>
          The Sketchbook
        </h2>
        <p className={styles.subtitle}>Pencil sketches by {ARTIST.name}</p>
        <div className={styles.divider} aria-hidden="true">
          <span className={styles.diamond} />
        </div>
      </header>
      {sketches.length === 0 && (
        <div className={styles.header}>
          <p className={styles.badge}>Pending</p>
          <p className={styles.lead}>The artist&rsquo;s pencil sketches are being scanned and will appear here.</p>
          <Link className={styles.back} href="/">
            <span aria-hidden="true">←</span> Return to the gallery
          </Link>
        </div>
      )}
      {sketches.map((sketch, i) => {
        const related = sketch.relatedPaintingId ? paintings.find((p) => p.id === sketch.relatedPaintingId) : undefined;
        return (
          <article
            key={sketch.id}
            id={`sketch-${sketch.id}`}
            className={styles.artwork}
            data-reverse={i % 2 === 1 || undefined}
            aria-labelledby={`sketch-title-${sketch.id}`}
          >
            <figure className={styles.figure}>
              <div className={styles.mat}>
                <Image
                  src={sketch.image.src}
                  alt={sketch.image.alt}
                  width={sketch.image.width}
                  height={sketch.image.height}
                  sizes="(max-width: 800px) 90vw, 40vw"
                  className={styles.image}
                />
              </div>
            </figure>
            <div className={styles.text}>
              <p className={styles.index}>
                <span>
                  {pad(i + 1)} / {pad(sketches.length)}
                </span>
                <span className={styles.rule} aria-hidden="true" />
                <span className={styles.diamond} aria-hidden="true" />
              </p>
              <h3 id={`sketch-title-${sketch.id}`} className={styles.artworkTitle}>
                {sketch.title ?? "Untitled"}
              </h3>
              {sketch.description && <p className={styles.body}>{sketch.description}</p>}
              <dl className={styles.facts}>
                {sketch.medium && (
                  <div>
                    <dt>Medium</dt>
                    <dd>{sketch.medium}</dd>
                  </div>
                )}
                {sketch.creationDate && (
                  <div>
                    <dt>Created</dt>
                    <dd>
                      <time dateTime={sketch.creationDate}>{formatCreationDate(sketch.creationDate)}</time>
                    </dd>
                  </div>
                )}
                <div>
                  <dt>Artist</dt>
                  <dd>{ARTIST.name}</dd>
                </div>
              </dl>
              {related && (
                <Link className={styles.back} href={`/?at=${related.id}`}>
                  {sketch.relation ?? "Related painting"}: {related.title} <span aria-hidden="true">→</span>
                </Link>
              )}
            </div>
          </article>
        );
      })}
    </section>
  );
}
