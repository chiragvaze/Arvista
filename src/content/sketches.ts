import type { Sketch, SketchImage } from "@/types/artwork";
import type { SketchbookEntry } from "@/lib/studio/entries";
import { validateSketches } from "@/lib/studio/sketchManifest";
import { paintings } from "./paintings";
import generatedImages from "./sketch-images.generated.json";

type GeneratedImage = Omit<SketchImage, "alt">;
const images: Record<string, GeneratedImage> = generatedImages;

/**
 * Display image for a drawing, produced by `npm run artworks` from the scan in
 * public/artworks/sketches/<id>.jpeg. Fails loudly if the scan has not been processed.
 */
export function sketchImage(id: string, alt: string): SketchImage {
  const image = images[id];
  if (!image) {
    throw new Error(`No display image for sketch "${id}". Add public/artworks/sketches/${id}.jpeg and run \`npm run artworks\`.`);
  }
  return { ...image, alt };
}

/**
 * The drawings in the studio sketchbook, in page order.
 *
 * PENDING: the artist's scans have not been added yet, so the sketchbook is empty and shows a page saying so.
 * To add a drawing, put the scan in public/artworks/sketches/<id>.jpeg, run `npm run artworks`, then add an
 * entry here with only the details that are known:
 *
 *   {
 *     id: "<id>",
 *     title: "…",                         // omit if untitled
 *     image: sketchImage("<id>", "Pencil drawing of …"),
 *     medium: "Graphite on paper",        // omit if unknown
 *     creationDate: "YYYY-MM-DD",         // omit if unknown
 *     relatedPaintingId: "<painting id>", // only for a documented relationship
 *     relation: "Study for the painting",
 *     order: 1,
 *   },
 */
const manifest: Omit<Sketch, "aspectRatio">[] = [];

/** Every drawing's aspect ratio is the display image's own, so it can never disagree with the picture. */
export const sketches: Sketch[] = manifest
  .map((sketch) => ({ ...sketch, aspectRatio: sketch.image.width / sketch.image.height }))
  .sort((a, b) => a.order - b.order);

const errors = validateSketches(
  sketches,
  paintings.map((p) => p.id),
);
if (errors.length) throw new Error(`Invalid sketchbook manifest:\n${errors.join("\n")}`);

/** True until the artist's scans are in the manifest. The sketchbook then says its drawings are still to come. */
export const SKETCHBOOK_PENDING = sketches.length === 0;

/**
 * Procedural test patterns (drawn in the browser, labelled "Test pattern — not artwork") fill an empty sketchbook
 * during development so the pages can be built and checked. They are never part of a production build unless
 * NEXT_PUBLIC_SKETCHBOOK_TEST_PATTERNS=1 is set for a local test build, and never once real drawings exist.
 */
export const SKETCHBOOK_TEST_PATTERNS =
  SKETCHBOOK_PENDING && (process.env.NODE_ENV === "development" || process.env.NEXT_PUBLIC_SKETCHBOOK_TEST_PATTERNS === "1");

/**
 * Whether the gallery leads visitors to the studio. Kept closed in production while the sketchbook is pending, so
 * the closing card never advertises an empty book; the /studio page itself stays reachable and says it is pending.
 */
export const STUDIO_ENTRANCE_OPEN = !SKETCHBOOK_PENDING || SKETCHBOOK_TEST_PATTERNS;

/** The drawings as the sketchbook shows them (plain data, passed to the client). */
export const sketchbookEntries: SketchbookEntry[] = sketches.map((sketch) => {
  const painting = sketch.relatedPaintingId ? paintings.find((p) => p.id === sketch.relatedPaintingId) : undefined;
  const { src, srcSmall, srcThumbnail, width, height, alt } = sketch.image;
  return {
    id: sketch.id,
    title: sketch.title ?? "Untitled",
    medium: sketch.medium,
    creationDate: sketch.creationDate,
    description: sketch.description,
    aspectRatio: sketch.aspectRatio,
    image: { src, srcSmall, srcThumbnail, width, height, alt },
    related: painting ? { paintingId: painting.id, title: painting.title, relation: sketch.relation } : undefined,
  };
});
