import styles from "../studio.module.css";

/**
 * Shown until the studio's first frame has been drawn, in the daylight tone the gallery fades to on the way here,
 * so the walk from the gallery reads as one continuous move. A polite status region, like the museum's loader.
 */
export function StudioLoading({ visible, slow }: { visible: boolean; slow: boolean }) {
  return (
    <div className={styles.loader} data-visible={visible} role="status" aria-live="polite">
      <p className={styles.loaderBrand}>Arvista</p>
      <p className={styles.loaderPlace}>The studio</p>
      <span className={styles.loaderBar} aria-hidden="true" />
      <p className={styles.loaderText}>{visible ? "Preparing the studio…" : "Studio ready"}</p>
      {visible && slow && (
        <p className={styles.loaderSlow}>
          This is taking longer than usual. <a href="#sketches">See the sketchbook without 3D</a>
        </p>
      )}
    </div>
  );
}
