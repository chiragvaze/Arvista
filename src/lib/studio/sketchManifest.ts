import type { Sketch } from "@/types/artwork";

/**
 * Checks for the sketchbook manifest (content/sketches.ts). The manifest is validated when it loads, so a
 * mistake fails the build instead of reaching visitors; `npm test` covers the rules themselves.
 * No imports beyond types, so Node's test runner can load this file directly.
 */

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
/** Where `npm run artworks` writes the drawings' display copies. */
export const SKETCH_DISPLAY_PREFIX = "/artworks/display/sketches/";
/** Largest difference allowed between a stated aspect ratio and the display image's own (rounding of pixel sizes). */
const ASPECT_TOLERANCE = 0.005;

/** A YYYY-MM-DD date that exists on the calendar. */
export function isCalendarDate(value: string): boolean {
  const match = DATE.exec(value);
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Returns every problem found in the manifest (an empty list when it is valid). */
export function validateSketches(sketches: readonly Sketch[], paintingIds: readonly string[]): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  const orders = new Set<number>();
  const paintings = new Set(paintingIds);
  for (const sketch of sketches) {
    const at = `Sketch "${sketch.id}"`;
    if (!ID.test(sketch.id)) errors.push(`${at}: the id must be lowercase words joined by hyphens`);
    if (ids.has(sketch.id)) errors.push(`${at}: the id is used twice`);
    ids.add(sketch.id);
    if (!Number.isInteger(sketch.order) || sketch.order < 1) errors.push(`${at}: order must be a whole number from 1`);
    if (orders.has(sketch.order)) errors.push(`${at}: order ${sketch.order} is used twice`);
    orders.add(sketch.order);
    if (sketch.title !== undefined && sketch.title.trim() === "") errors.push(`${at}: leave the title out rather than empty`);

    const { image } = sketch;
    if (!image.src.startsWith(SKETCH_DISPLAY_PREFIX)) {
      errors.push(`${at}: the image must be a display copy in ${SKETCH_DISPLAY_PREFIX} (run npm run artworks)`);
    }
    if (!(image.width > 0 && image.height > 0 && Number.isInteger(image.width) && Number.isInteger(image.height))) {
      errors.push(`${at}: the image needs its pixel size`);
    } else if (Math.abs(sketch.aspectRatio - image.width / image.height) > ASPECT_TOLERANCE) {
      errors.push(`${at}: aspectRatio ${sketch.aspectRatio} does not match the image (${image.width} x ${image.height})`);
    }
    if (image.alt.trim() === "") errors.push(`${at}: the image needs alt text describing the drawing`);

    if (sketch.creationDate !== undefined && !isCalendarDate(sketch.creationDate)) {
      errors.push(`${at}: creationDate must be a real date written YYYY-MM-DD`);
    }
    if (sketch.relatedPaintingId !== undefined && !paintings.has(sketch.relatedPaintingId)) {
      errors.push(`${at}: relatedPaintingId "${sketch.relatedPaintingId}" is not a painting in the gallery`);
    }
    if (sketch.relation !== undefined && sketch.relatedPaintingId === undefined) {
      errors.push(`${at}: a relation needs a relatedPaintingId`);
    }
  }
  return errors;
}
