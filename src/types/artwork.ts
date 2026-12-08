export type GalleryWall = "left" | "right";

export interface ArtworkImage {
  /** Optimised display image (path under /public). Used for the 3D texture on desktop and the collection page. */
  src: string;
  /** Smaller display image for phones and tablets. */
  srcSmall?: string;
  /** The untouched source photograph. */
  original?: string;
  /** Present when the display image is a crop of the photograph (e.g. unpainted canvas removed). */
  crop?: ImageCrop;
  /** Pixel size of `src`; its ratio is the painting's displayed aspect ratio. */
  width: number;
  height: number;
  /** Describes what the painting depicts, for screen readers. */
  alt: string;
}

export interface ImageCrop {
  left: number;
  top: number;
  width: number;
  height: number;
  /** Pixel size of the original photograph. */
  sourceWidth: number;
  sourceHeight: number;
}

/** Physical size of the canvas. */
export interface PhysicalSize {
  widthCm: number;
  heightCm: number;
}

export interface Painting {
  id: string;
  title: string;
  image: ArtworkImage;
  medium?: string;
  /** ISO 8601 date (YYYY-MM-DD). */
  creationDate?: string;
  /** Dimensions as the artist states them, shown verbatim. */
  dimensions?: string;
  /** Used to scale paintings relative to each other in the 3D gallery. */
  physicalSize?: PhysicalSize;
  description?: string;
  /** Which corridor wall the painting hangs on. Defaults to alternating by order, starting on the left. */
  wall?: GalleryWall;
  /** Hanging order along the corridor, starting at 1 nearest the entrance. */
  order: number;
  /** Defaults to the gallery's artist (see content/site.ts). */
  artist?: string;
  /** Marks example content that must be replaced with real artwork details. */
  isPlaceholder?: boolean;
}

/** Display image of a drawing: as ArtworkImage, plus a small copy for the sketchbook's index. */
export interface SketchImage extends ArtworkImage {
  srcThumbnail?: string;
}

/**
 * A drawing in the studio sketchbook. Only known details are given: a field that is not known is left out
 * rather than guessed (an untitled drawing is shown as "Untitled").
 */
export interface Sketch {
  id: string;
  title?: string;
  image: SketchImage;
  medium?: string;
  /** ISO 8601 date (YYYY-MM-DD). */
  creationDate?: string;
  description?: string;
  /** Width / height of the drawing as scanned; always taken from the display image, never entered by hand. */
  aspectRatio: number;
  /**
   * A gallery painting this drawing is documented to relate to (a study for it, for example). Set only when the
   * relationship is known; the sketchbook then offers "View related painting".
   */
  relatedPaintingId?: string;
  /** How the drawing relates to that painting, in the artist's words (e.g. "Study for the painting"). */
  relation?: string;
  /** Position in the sketchbook, starting at 1. */
  order: number;
}
