import { CanvasTexture, NoColorSpace, RepeatWrapping, SRGBColorSpace } from "three";
import { BOOK } from "./bookModel";

/**
 * Procedural textures for the studio, drawn once in the browser from a seeded random source (like the museum's
 * textures.ts): paper grain, page edges, the desk's contact shadows, the daylight on the wall, and the two pages the
 * site prints into the sketchbook (the pending notice and "Image unavailable"). Nothing here depicts or imitates a
 * drawing; the cover is the photographed cover (scripts/prepare-sketchbook-cover.mjs).
 */

function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(width: number, height = width): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  // CPU-backed: these canvases are drawn once and uploaded to WebGL, which reads a GPU canvas back synchronously.
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("2D canvas is unavailable");
  return [canvas, ctx];
}

function texture(canvas: HTMLCanvasElement, color: boolean, repeat = false): CanvasTexture {
  const t = new CanvasTexture(canvas);
  t.colorSpace = color ? SRGBColorSpace : NoColorSpace;
  if (repeat) {
    t.wrapS = RepeatWrapping;
    t.wrapT = RepeatWrapping;
  }
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/** Tileable value noise: a random lattice of `cells` x `cells`, smoothly interpolated with wrap-around. */
function tileableNoise(size: number, cells: number, rand: () => number): Float32Array {
  const lattice = Float32Array.from({ length: cells * cells }, () => rand());
  const out = new Float32Array(size * size);
  const fade = (t: number) => t * t * (3 - 2 * t);
  for (let y = 0; y < size; y++) {
    const gy = (y / size) * cells;
    const y0 = Math.floor(gy);
    const ty = fade(gy - y0);
    const r0 = (y0 % cells) * cells;
    const r1 = ((y0 + 1) % cells) * cells;
    for (let x = 0; x < size; x++) {
      const gx = (x / size) * cells;
      const x0 = Math.floor(gx);
      const tx = fade(gx - x0);
      const c0 = x0 % cells;
      const c1 = (x0 + 1) % cells;
      const top = lattice[r0 + c0] + (lattice[r0 + c1] - lattice[r0 + c0]) * tx;
      const bottom = lattice[r1 + c0] + (lattice[r1 + c1] - lattice[r1 + c0]) * tx;
      out[y * size + x] = top + (bottom - top) * ty;
    }
  }
  return out;
}

/** Normal map (tangent space) from a tileable height field. */
function normalsFrom(height: Float32Array, size: number, strength: number): HTMLCanvasElement {
  const [canvas, ctx] = makeCanvas(size);
  const image = ctx.createImageData(size, size);
  const at = (x: number, y: number) => height[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const length = Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      image.data[i] = Math.round((0.5 - dx / length / 2) * 255);
      // Canvas rows run downward while texture v runs upward.
      image.data[i + 1] = Math.round((0.5 + dy / length / 2) * 255);
      image.data[i + 2] = Math.round((0.5 + 0.5 / length) * 255);
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

function grayscale(values: Float32Array, size: number): HTMLCanvasElement {
  const [canvas, ctx] = makeCanvas(size);
  const image = ctx.createImageData(size, size);
  for (let i = 0; i < values.length; i++) {
    const v = Math.round(Math.min(1, Math.max(0, values[i])) * 255);
    image.data.set([v, v, v, 255], i * 4);
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

export interface PaperTextures {
  /** Tooth of the paper (brightness in the red channel), tiled across each page. */
  grain: CanvasTexture;
  normal: CanvasTexture;
  /** Metres of paper covered by one tile of the grain. */
  tile: number;
  dispose(): void;
}

/** Cold-pressed drawing paper: a fine irregular tooth with a few longer fibres. */
export function createPaperTextures(): PaperTextures {
  const size = 256;
  const rand = seededRandom(1907);
  const fine = tileableNoise(size, 128, rand);
  const medium = tileableNoise(size, 48, rand);
  const broad = tileableNoise(size, 12, rand);
  const height = new Float32Array(size * size);
  for (let i = 0; i < height.length; i++) height[i] = 0.5 * fine[i] + 0.35 * medium[i] + 0.15 * broad[i];
  // Fibres: faint short strands pressed into the sheet.
  for (let f = 0; f < 70; f++) {
    let x = rand() * size;
    let y = rand() * size;
    const angle = rand() * Math.PI * 2;
    const length = 6 + rand() * 18;
    const lift = (rand() - 0.5) * 0.18;
    for (let k = 0; k < length; k++) {
      x += Math.cos(angle);
      y += Math.sin(angle);
      const i = (((Math.round(y) % size) + size) % size) * size + (((Math.round(x) % size) + size) % size);
      height[i] += lift;
    }
  }
  const grain = texture(grayscale(height, size), false, true);
  const normal = texture(normalsFrom(height, size, 1.6), false, true);
  return {
    grain,
    normal,
    tile: 0.025,
    dispose() {
      grain.dispose();
      normal.dispose();
    },
  };
}

/** Edges of the sheets in a page block: fine horizontal lines, 32 sheets per tile (repeat v by sheets / 32). */
export function createPageEdgeTexture(): CanvasTexture {
  const [canvas, ctx] = makeCanvas(16, 256);
  const rand = seededRandom(311);
  for (let sheet = 0; sheet < 32; sheet++) {
    const tone = 226 + Math.round(rand() * 14);
    ctx.fillStyle = `rgb(${tone + 8},${tone + 3},${tone - 9})`;
    ctx.fillRect(0, sheet * 8, 16, 7);
    ctx.fillStyle = `rgba(120,100,70,${0.18 + rand() * 0.12})`;
    ctx.fillRect(0, sheet * 8 + 7, 16, 1);
  }
  return texture(canvas, true, true);
}

/** A soft footprint for a multiply decal: white, with a blurred grey shape of the given darkness. */
export interface ShadowShape {
  /** Centre and half-size in the decal's own 0..1 space, rotation in radians. */
  x: number;
  y: number;
  halfWidth: number;
  halfHeight: number;
  rotation: number;
  darkness: number;
  blur: number;
  round?: boolean;
}

export function createContactShadowTexture(width: number, height: number, shapes: readonly ShadowShape[]): CanvasTexture {
  const [canvas, ctx] = makeCanvas(width, height);
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  for (const s of shapes) {
    const grey = Math.round(255 * (1 - s.darkness));
    ctx.save();
    // The shape is drawn off-canvas and only its blurred shadow lands here (shadowBlur works in every browser).
    ctx.shadowColor = `rgb(${grey},${grey},${grey})`;
    ctx.shadowBlur = s.blur;
    ctx.shadowOffsetX = width * 4;
    ctx.translate(s.x * width - width * 4, (1 - s.y) * height);
    ctx.rotate(-s.rotation);
    ctx.fillStyle = "#000";
    const w = s.halfWidth * width;
    const h = s.halfHeight * height;
    if (s.round) {
      ctx.beginPath();
      ctx.ellipse(0, 0, w, h, 0, 0, Math.PI * 2);
      ctx.fill();
    } else ctx.fillRect(-w, -h, 2 * w, 2 * h);
    ctx.restore();
  }
  const t = texture(canvas, true);
  t.anisotropy = 2;
  return t;
}

/**
 * Daylight falling on the wall through a window to the left: a soft, skewed rectangle of light divided by the
 * glazing bars' shadows, brightest at its centre. Drawn for an additive decal (black adds nothing).
 */
export function createWindowLightTexture(): CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 256);
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, 512, 256);
  // Each pane is drawn off-canvas and only its blurred shadow lands here (shadowBlur works in every browser,
  // unlike ctx.filter); the shear leans the patch as low sunlight would.
  ctx.save();
  ctx.setTransform(1, 0, -0.32, 1, 60, 0);
  ctx.shadowBlur = 18;
  ctx.shadowOffsetX = 2048;
  const panes = [
    [70, 40, 0.92],
    [190, 40, 1],
    [70, 140, 0.8],
    [190, 140, 0.88],
  ];
  for (const [x, y, strength] of panes) {
    ctx.shadowColor = `rgb(${Math.round(255 * strength)},${Math.round(244 * strength)},${Math.round(222 * strength)})`;
    ctx.fillStyle = "#fff";
    ctx.fillRect(x - 2048, y, 110, 90);
  }
  ctx.restore();
  // A wide, faint wash around the patch.
  const wash = ctx.createRadialGradient(220, 130, 20, 220, 130, 260);
  wash.addColorStop(0, "rgba(255,240,215,0.22)");
  wash.addColorStop(1, "rgba(255,240,215,0)");
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, 512, 256);
  return texture(canvas, true);
}

/** Font stacks of the site's typefaces (next/font sets them as CSS variables on <html>). */
export interface PageFonts {
  display: string;
  serif: string;
  sans: string;
}

const FALLBACK_FONTS: PageFonts = {
  display: 'Georgia, "Times New Roman", serif',
  serif: 'Georgia, "Times New Roman", serif',
  sans: "Arial, Helvetica, sans-serif",
};

export function readPageFonts(): PageFonts {
  if (typeof document === "undefined") return FALLBACK_FONTS;
  const style = getComputedStyle(document.documentElement);
  const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  return {
    display: read("--font-display", FALLBACK_FONTS.display),
    serif: read("--font-serif", FALLBACK_FONTS.serif),
    sans: read("--font-sans", FALLBACK_FONTS.sans),
  };
}

/** Pixel size of a printed page canvas, in the page's own proportions. */
const PAGE_PIXELS = { width: 1024, height: Math.round((1024 * BOOK.length) / BOOK.width) };
const INK = "rgba(52,48,43,0.88)";
const FADED_INK = "rgba(52,48,43,0.6)";

function pageCanvas(): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const [canvas, ctx] = makeCanvas(PAGE_PIXELS.width, PAGE_PIXELS.height);
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  return [canvas, ctx];
}

function trackedText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, tracking: number) {
  const chars = [...text];
  const advances = chars.map((c) => ctx.measureText(c).width + tracking);
  const total = advances.reduce((a, b) => a + b, 0) - tracking;
  let cursor = x - total / 2;
  ctx.textAlign = "left";
  chars.forEach((c, i) => {
    ctx.fillText(c, cursor, y);
    cursor += advances[i];
  });
  ctx.textAlign = "center";
}

function rule(ctx: CanvasRenderingContext2D, y: number, half: number) {
  ctx.fillStyle = FADED_INK;
  ctx.fillRect(PAGE_PIXELS.width / 2 - half, y, half * 2, 2);
}

/** The page that stands in for the drawings until the artist's scans are added. */
export function drawPendingPage(fonts: PageFonts): HTMLCanvasElement {
  const [canvas, ctx] = pageCanvas();
  const cx = PAGE_PIXELS.width / 2;
  ctx.fillStyle = FADED_INK;
  ctx.font = `400 28px ${fonts.display}`;
  trackedText(ctx, "PENDING", cx, 560, 12);
  rule(ctx, 600, 40);
  ctx.fillStyle = INK;
  ctx.font = `italic 400 52px ${fonts.serif}`;
  ctx.fillText("The drawings for this", cx, 700);
  ctx.fillText("sketchbook are being prepared.", cx, 770);
  ctx.fillStyle = FADED_INK;
  ctx.font = `400 30px ${fonts.sans}`;
  ctx.fillText("The artist's own pencil sketches", cx, 870);
  ctx.fillText("will appear on these pages.", cx, 914);
  return canvas;
}

/** Shown on a page whose drawing could not be loaded, so a missing image is never mistaken for a blank page. */
export function drawUnavailablePage(fonts: PageFonts, title: string): HTMLCanvasElement {
  const [canvas, ctx] = pageCanvas();
  const cx = PAGE_PIXELS.width / 2;
  ctx.strokeStyle = FADED_INK;
  ctx.lineWidth = 2;
  ctx.setLineDash([10, 10]);
  // Clear of the holes and the tear-off perforation at the top (the wire end) of the page.
  ctx.strokeRect(110, 300, PAGE_PIXELS.width - 220, PAGE_PIXELS.height - 420);
  ctx.fillStyle = INK;
  ctx.font = `italic 400 64px ${fonts.serif}`;
  ctx.fillText(title, cx, PAGE_PIXELS.height / 2 - 24, PAGE_PIXELS.width - 300);
  ctx.fillStyle = INK;
  ctx.font = `400 42px ${fonts.sans}`;
  ctx.fillText("Image unavailable", cx, PAGE_PIXELS.height / 2 + 52);
  return canvas;
}

export function canvasTexture(canvas: HTMLCanvasElement): CanvasTexture {
  const t = texture(canvas, true);
  t.anisotropy = 8;
  return t;
}
