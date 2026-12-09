/**
 * Builds the studio sketchbook's cover texture from the photograph of the real book (PANTONIC artist sketch book, A6).
 *
 *   source:  reference/sketchbook/cover-reference.jpg   (untouched)
 *   output:  public/textures/sketchbook-cover.webp
 *
 * The printed cover is taken from the photograph as it is: nothing is redrawn, retyped or generated. The script
 *  1. maps the cover's own outline, measured in the photograph (CORNERS below), onto a front-facing rectangle of the
 *     cover's physical proportions (a perspective transform, so the print keeps its true shape and position);
 *  2. replaces the strip under the photographed wire binding with plain card (it holds no print; the wire and the
 *     punched holes are modelled in 3D);
 *  3. evens out the lighting: the colour of the blank card is estimated across the cover (a high percentile of each
 *     channel in small blocks, smoothed) and divided out, so the card is uniformly white, without the shadow and the
 *     pink cast the cloth it lay on left under the wire, while the ink keeps its tone relative to the card around it;
 *  4. sets the card's colour: the photograph's whites are clipped to pure white, so they are mapped to the off-white
 *     of the card (every colour is multiplied by CARD, which leaves the black ink and the red "T" as they are);
 *  5. lifts the narrow shadow the photographed wire cast just below its strip (finer than step 3 can follow): row by
 *     row, blank card there is brought back to the card's colour; stretches that are mostly ink are left alone.
 * Any part of the cover outside the photograph (its bottom edge and the bottom of its left edge are just out of frame)
 * is filled with plain card. Run with `npm run sketchbook-cover`.
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const ROOT = path.resolve(import.meta.dirname, "..");
const SOURCE = path.join(ROOT, "reference/sketchbook/cover-reference.jpg");
const OUTPUT = path.join(ROOT, "public/textures/sketchbook-cover.webp");

/**
 * Physical size of the cover in millimetres. A6 until the book is measured; keep in step with BOOK in
 * src/lib/studio/bookModel.ts. A taller measured cover only adds plain card below the print.
 */
const COVER_MM = { width: 105, height: 148 };

/**
 * The cover's corners in the photograph (pixels), fitted to its straight edges away from the rounded corners:
 * the top edge between the wire loops (y ≈ 12.9 to 12.3), the left edge on rows where its margin is blank, and on the
 * right the cover's own edge (a faint line that runs from x ≈ 2548 at the top to ≈ 2523 at the foot, inside the page
 * block's edge). The bottom edge is out of frame; its position follows from the width and COVER_MM.
 */
const TOP_LEFT = [4.0, 12.9];
const TOP_RIGHT = [2552.0, 12.3];
const LEFT_SLOPE = -0.0008; // dx/dy of the left edge (x ≈ 3.6 at y = 300, 1.2 at y = 3300)
/**
 * The left edge is not straight in the photograph: it bows inward by up to ~18 px (0.7 mm) at mid-height, from the
 * card's slight bow or the phone's lens. Fitted on the rows where that edge is a blank margin (rms 1.15 px), as
 * x = a + b (y / 1000) + c (y / 1000)^2; the warp maps this curve, not the straight line, onto the texture's edge.
 */
const LEFT_CURVE = [-4.577, 26.349, -7.545];
const RIGHT_SLOPE = -0.0086; // dx/dy of the right edge (x ≈ 2548 at y = 600, 2523 at y = 3500)

/** Card colour of the cover (sRGB). An estimate: the photograph's whites are clipped. */
const CARD = [243, 240, 232];
/**
 * The strip from the top edge under the wire binding, its holes and their slightly torn lower edges (down to ~9.4 mm),
 * in mm. The print begins at ~10.7 mm (the top of the black PANTONIC band).
 */
const WIRE_STRIP_MM = 10.3;
/** Output size: 1024 px across, the height in the cover's proportion. */
const OUT_WIDTH = 1024;

const outHeight = Math.round((OUT_WIDTH * COVER_MM.height) / COVER_MM.width);
const widthPx = Math.hypot(TOP_RIGHT[0] - TOP_LEFT[0], TOP_RIGHT[1] - TOP_LEFT[1]);
const heightPx = (widthPx * COVER_MM.height) / COVER_MM.width;
const bottomY = TOP_LEFT[1] + heightPx;
const corners = [
  TOP_LEFT,
  TOP_RIGHT,
  [TOP_RIGHT[0] + RIGHT_SLOPE * (bottomY - TOP_RIGHT[1]), bottomY],
  [TOP_LEFT[0] + LEFT_SLOPE * (bottomY - TOP_LEFT[1]), bottomY],
];

/** Homography mapping output (u, v) to source (x, y), from four point pairs (solved as an 8 x 8 linear system). */
function homography(from, to) {
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const [u, v] = from[i];
    const [x, y] = to[i];
    A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]);
    b.push(x);
    A.push([0, 0, 0, u, v, 1, -u * y, -v * y]);
    b.push(y);
  }
  // Gaussian elimination with partial pivoting.
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    [b[c], b[p]] = [b[p], b[c]];
    for (let r = c + 1; r < 8; r++) {
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  const h = new Array(8);
  for (let r = 7; r >= 0; r--) {
    let s = b[r];
    for (let k = r + 1; k < 8; k++) s -= A[r][k] * h[k];
    h[r] = s / A[r][r];
  }
  return (u, v) => {
    const w = h[6] * u + h[7] * v + 1;
    return [(h[0] * u + h[1] * v + h[2]) / w, (h[3] * u + h[4] * v + h[5]) / w];
  };
}

const { data: src, info } = await sharp(SOURCE).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const SW = info.width;
const SH = info.height;
const map = homography(
  [
    [0, 0],
    [OUT_WIDTH, 0],
    [OUT_WIDTH, outHeight],
    [0, outHeight],
  ],
  corners,
);

// 1–2. The cover, front-facing, with the wire strip as blank card (255) fading into the photograph below it.
const photo = new Float32Array(OUT_WIDTH * outHeight * 3);
const stripRows = Math.round(((WIRE_STRIP_MM - 1) / COVER_MM.height) * outHeight);
const FEATHER_ROWS = (1 / COVER_MM.height) * outHeight;
let outside = 0;
for (let v = 0; v < outHeight; v++) {
  for (let u = 0; u < OUT_WIDTH; u++) {
    const o = (v * OUT_WIDTH + u) * 3;
    const [xLine, y] = map(u + 0.5, v + 0.5);
    // Bend the left edge onto the measured curve, fading to no change at the right edge.
    const straight = TOP_LEFT[0] + LEFT_SLOPE * (y - TOP_LEFT[1]);
    const curved = LEFT_CURVE[0] + LEFT_CURVE[1] * (y / 1000) + LEFT_CURVE[2] * (y / 1000) ** 2;
    const x = xLine + (1 - (u + 0.5) / OUT_WIDTH) * (curved - straight);
    if (v < stripRows || x < 0 || y < 0 || x > SW - 1 || y > SH - 1) {
      if (v >= stripRows) outside++;
      photo.fill(255, o, o + 3);
      continue;
    }
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    const x1 = Math.min(x0 + 1, SW - 1);
    const y1 = Math.min(y0 + 1, SH - 1);
    const fade = Math.min(1, (v - stripRows) / FEATHER_ROWS);
    for (let c = 0; c < 3; c++) {
      const a = src[(y0 * SW + x0) * 3 + c];
      const bb = src[(y0 * SW + x1) * 3 + c];
      const cc = src[(y1 * SW + x0) * 3 + c];
      const d = src[(y1 * SW + x1) * 3 + c];
      const value = a * (1 - fx) * (1 - fy) + bb * fx * (1 - fy) + cc * (1 - fx) * fy + d * fx * fy;
      photo[o + c] = value * fade + 255 * (1 - fade);
    }
  }
}

// 3. The card's colour across the cover: the 95th percentile of each channel in 32 px blocks (most of each block is
// card), never below 215 (blocks of solid ink would otherwise be lifted; ink is neutral, so all three stop there
// together), smoothed, then divided out channel by channel.
const BLOCK = 32;
const gw = Math.ceil(OUT_WIDTH / BLOCK);
const gh = Math.ceil(outHeight / BLOCK);
const grids = [0, 1, 2].map((c) => {
  let grid = new Float32Array(gw * gh);
  for (let by = 0; by < gh; by++) {
    for (let bx = 0; bx < gw; bx++) {
      const values = [];
      for (let v = by * BLOCK; v < Math.min(outHeight, (by + 1) * BLOCK); v++) {
        for (let u = bx * BLOCK; u < Math.min(OUT_WIDTH, (bx + 1) * BLOCK); u++) values.push(photo[(v * OUT_WIDTH + u) * 3 + c]);
      }
      values.sort((a, b) => a - b);
      grid[by * gw + bx] = Math.max(215, values[Math.floor(values.length * 0.95)]);
    }
  }
  for (let pass = 0; pass < 3; pass++) {
    const next = new Float32Array(grid.length);
    for (let by = 0; by < gh; by++) {
      for (let bx = 0; bx < gw; bx++) {
        let sum = 0;
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const yy = by + dy;
            const xx = bx + dx;
            if (yy < 0 || xx < 0 || yy >= gh || xx >= gw) continue;
            sum += grid[yy * gw + xx];
            n++;
          }
        }
        next[by * gw + bx] = sum / n;
      }
    }
    grid = next;
  }
  return grid;
});
const lightAt = (u, v, c) => {
  const gx = Math.min(gw - 1.001, Math.max(0, (u + 0.5) / BLOCK - 0.5));
  const gy = Math.min(gh - 1.001, Math.max(0, (v + 0.5) / BLOCK - 0.5));
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const fx = gx - x0;
  const fy = gy - y0;
  const g = (x, y) => grids[c][y * gw + x];
  return g(x0, y0) * (1 - fx) * (1 - fy) + g(x0 + 1, y0) * fx * (1 - fy) + g(x0, y0 + 1) * (1 - fx) * fy + g(x0 + 1, y0 + 1) * fx * fy;
};

// 4. The card's colour.
const out = Buffer.alloc(OUT_WIDTH * outHeight * 3);
for (let v = 0; v < outHeight; v++) {
  for (let u = 0; u < OUT_WIDTH; u++) {
    const o = (v * OUT_WIDTH + u) * 3;
    for (let c = 0; c < 3; c++) out[o + c] = Math.round((Math.min(255, (photo[o + c] * 255) / lightAt(u, v, c)) * CARD[c]) / 255);
  }
}

// 5. The wire's shadow below the strip: per row (over 5 rows) and per 64 px stretch, the median of each channel is
// taken as the card there and raised to the card's median elsewhere (CARD less 1; never darkened, at most by 12 %).
// Stretches whose median is far below the card are mostly ink and keep their tone. Fades out over the last 2 mm.
const SHADOW_MM = 5;
const SEGMENT = 64;
const shadowEnd = stripRows + Math.round((SHADOW_MM / COVER_MM.height) * outHeight);
const fadeRows = Math.round((2 / COVER_MM.height) * outHeight);
const segments = Math.ceil(OUT_WIDTH / SEGMENT);
const percentile = (v, s, c) => {
  const values = [];
  for (let vv = Math.max(stripRows, v - 2); vv <= Math.min(outHeight - 1, v + 2); vv++) {
    for (let u = s * SEGMENT; u < Math.min(OUT_WIDTH, (s + 1) * SEGMENT); u++) values.push(out[(vv * OUT_WIDTH + u) * 3 + c]);
  }
  values.sort((a, b) => a - b);
  return values[Math.floor(values.length * 0.5)];
};
const shadowGains = [];
for (let v = stripRows; v < shadowEnd; v++) {
  const row = [];
  for (let s = 0; s < segments; s++) {
    const card = [0, 1, 2].map((c) => percentile(v, s, c));
    const ink = card.some((value, c) => value < CARD[c] * 0.85);
    row.push(card.map((value, c) => (ink ? 1 : Math.min(1.12, Math.max(1, (CARD[c] - 1) / value)))));
  }
  shadowGains.push(row);
}
for (let v = stripRows; v < shadowEnd; v++) {
  const weight = Math.min(1, (shadowEnd - v) / fadeRows);
  for (let u = 0; u < OUT_WIDTH; u++) {
    const g = (u + 0.5) / SEGMENT - 0.5;
    const s0 = Math.max(0, Math.min(segments - 1, Math.floor(g)));
    const s1 = Math.min(segments - 1, s0 + 1);
    const f = Math.max(0, Math.min(1, g - s0));
    const o = (v * OUT_WIDTH + u) * 3;
    for (let c = 0; c < 3; c++) {
      const gain = shadowGains[v - stripRows][s0][c] * (1 - f) + shadowGains[v - stripRows][s1][c] * f;
      out[o + c] = Math.round(Math.min(255, out[o + c] * (1 + (gain - 1) * weight)));
    }
  }
}

await mkdir(path.dirname(OUTPUT), { recursive: true });
const webp = await sharp(out, { raw: { width: OUT_WIDTH, height: outHeight, channels: 3 } })
  .webp({ quality: 90, smartSubsample: true, effort: 6 })
  .toBuffer();
await writeFile(OUTPUT, webp);
console.log(`Cover corners in the photograph: ${corners.map(([x, y]) => `(${x.toFixed(1)}, ${y.toFixed(1)})`).join(" ")}`);
console.log(`Wrote ${path.relative(ROOT, OUTPUT)} (${OUT_WIDTH}x${outHeight}, ${Math.round(webp.length / 1024)} KB); ${outside} px outside the photograph filled with card`);
