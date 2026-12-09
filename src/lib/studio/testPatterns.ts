import type { SketchbookEntry } from "./entries";

/**
 * DEVELOPMENT ONLY. Procedural test patterns that stand in for the artist's scans while the sketchbook is built:
 * they exercise page order, front and back orientation, aspect-ratio fitting and texture loading. Each is plainly
 * a test card (grid, circle, orientation marks and the words "Test pattern — not artwork"), never a drawing.
 * StudioExperience imports this module only in development builds (or a local test build with
 * NEXT_PUBLIC_SKETCHBOOK_TEST_PATTERNS=1), and never once real drawings are in the manifest.
 */

/** Shown above the book while it holds test patterns. */
export const TEST_PATTERN_NOTICE = "Development preview: the pages show generated test patterns, not artwork.";

/** A spread of proportions, including extremes, so fitting can be checked on both page sides. */
const ASPECTS: [string, number][] = [
  ["3:4", 3 / 4],
  ["A4 portrait", 210 / 297],
  ["1:1", 1],
  ["4:3", 4 / 3],
  ["2:3", 2 / 3],
  ["16:9", 16 / 9],
  ["3:5", 3 / 5],
  ["5:4", 5 / 4],
  ["1:2", 1 / 2],
];

/**
 * Two entries load image files the way real drawings will (fetched and decoded off the main thread). Neither file
 * exists: in development they show the "Image unavailable" page a failed drawing gets, and the browser checks serve
 * a generated test card for the first to exercise a successful load.
 */
const IMAGE_ENTRIES: SketchbookEntry[] = [
  {
    id: "test-image-loading",
    title: "Test pattern (image file)",
    medium: "Development test pattern, not artwork",
    aspectRatio: 3 / 4,
    image: { src: "/artworks/display/sketches/test-pattern-image.webp", width: 768, height: 1024, alt: "Test pattern" },
  },
  {
    id: "test-image-missing",
    title: "Test pattern (missing file)",
    medium: "Development test pattern, not artwork",
    aspectRatio: 3 / 4,
    image: { src: "/artworks/display/sketches/test-pattern-missing.webp", width: 768, height: 1024, alt: "Test pattern" },
  },
];

export function testPatternEntries(): SketchbookEntry[] {
  return [
    ...ASPECTS.map(([label, aspect], index) => ({
      id: `test-pattern-${String(index + 1).padStart(2, "0")}`,
      title: `Test pattern ${index + 1} (${label})`,
      medium: "Development test pattern, not artwork",
      aspectRatio: aspect,
      testPattern: { index },
    })),
    ...IMAGE_ENTRIES,
  ];
}

/** Draws test pattern `index` with its long side `size` pixels. */
export function drawTestPattern(index: number, size = 1024): HTMLCanvasElement {
  const [label, aspect] = ASPECTS[index % ASPECTS.length];
  const width = Math.round(aspect >= 1 ? size : size * aspect);
  const height = Math.round(aspect >= 1 ? size / aspect : size);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  // CPU-backed: these canvases are drawn once and uploaded to WebGL, which reads a GPU canvas back synchronously.
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("2D canvas is unavailable");
  const unit = Math.min(width, height) / 100;

  ctx.fillStyle = "#f3f0e9";
  ctx.fillRect(0, 0, width, height);
  // Grid every tenth of each side.
  ctx.strokeStyle = "rgba(70,110,160,0.35)";
  ctx.lineWidth = Math.max(1, unit * 0.2);
  for (let k = 1; k < 10; k++) {
    ctx.beginPath();
    ctx.moveTo((width * k) / 10, 0);
    ctx.lineTo((width * k) / 10, height);
    ctx.moveTo(0, (height * k) / 10);
    ctx.lineTo(width, (height * k) / 10);
    ctx.stroke();
  }
  // Diagonals and a circle: a stretched image shows an ellipse.
  ctx.strokeStyle = "rgba(70,110,160,0.6)";
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(width, height);
  ctx.moveTo(width, 0);
  ctx.lineTo(0, height);
  ctx.stroke();
  ctx.strokeStyle = "#b8452f";
  ctx.lineWidth = unit * 0.8;
  ctx.beginPath();
  ctx.arc(width / 2, height / 2, Math.min(width, height) * 0.3, 0, Math.PI * 2);
  ctx.stroke();
  // Border.
  ctx.strokeStyle = "#1c2a3a";
  ctx.lineWidth = unit * 1.2;
  ctx.strokeRect(unit * 0.6, unit * 0.6, width - unit * 1.2, height - unit * 1.2);

  ctx.fillStyle = "#1c2a3a";
  ctx.textBaseline = "top";
  // Orientation: an "F" (mirrored if the image is) at the top left, and an arrow to the top.
  ctx.font = `700 ${Math.round(unit * 16)}px Arial, Helvetica, sans-serif`;
  ctx.textAlign = "left";
  ctx.fillText("F", unit * 5, unit * 4);
  ctx.textAlign = "center";
  ctx.font = `700 ${Math.round(unit * 5)}px Arial, Helvetica, sans-serif`;
  ctx.fillText("▲ TOP", width / 2, unit * 4);
  ctx.textBaseline = "middle";
  ctx.font = `700 ${Math.round(unit * 7)}px Arial, Helvetica, sans-serif`;
  ctx.fillText(`TEST PATTERN ${index + 1}`, width / 2, height / 2 - unit * 6);
  ctx.font = `${Math.round(unit * 4.6)}px Arial, Helvetica, sans-serif`;
  ctx.fillText("NOT ARTWORK · DEVELOPMENT ONLY", width / 2, height / 2 + unit * 3);
  ctx.fillText(`${label} · ${aspect.toFixed(3)}`, width / 2, height / 2 + unit * 10);
  // Colour swatches at the foot: red, green, blue, black.
  const swatch = unit * 6;
  ["#c0392b", "#2e8b57", "#2c5fa8", "#111"].forEach((colour, k) => {
    ctx.fillStyle = colour;
    ctx.fillRect(width / 2 + (k - 2) * swatch * 1.2, height - unit * 6 - swatch, swatch, swatch);
  });
  return canvas;
}

/** A small data URL of a test pattern, for the sketchbook's index. */
export function testPatternThumbnail(index: number): string {
  return drawTestPattern(index, 240).toDataURL("image/png");
}
