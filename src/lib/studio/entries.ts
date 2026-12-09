/** A page of the sketchbook as the studio shows it: plain data, passed from the server page to the client. */
export interface SketchbookEntry {
  id: string;
  /** "Untitled" when the drawing has no title. */
  title: string;
  medium?: string;
  /** ISO 8601 date (YYYY-MM-DD). */
  creationDate?: string;
  description?: string;
  /** Width / height of the image. */
  aspectRatio: number;
  /** Absent for development test patterns, which are drawn in the browser. */
  image?: {
    src: string;
    srcSmall?: string;
    srcThumbnail?: string;
    width: number;
    height: number;
    alt: string;
  };
  /** A gallery painting this drawing is documented to relate to. */
  related?: { paintingId: string; title: string; relation?: string };
  /** Development only: a procedural test pattern, never artwork. */
  testPattern?: { index: number };
}
