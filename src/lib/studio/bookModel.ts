/**
 * The artist's sketchbook, as a sequence of pages and as a physical object: a PANTONIC "artist sketch book", A6,
 * 140 g/m², 100 pages (50 sheets), wire-o bound along its top edge, with a printed card cover and a thick back board.
 * Its pages flip upward over the wire and lie flat beyond it, like a reporter's pad (see reference/sketchbook).
 * Pure functions with no imports, shared by the 3D book, the page controls and the unit tests.
 *
 * Pages: the cover and every sheet are leaves that turn about the wire. Leaf 0 is the cover; leaves 1 onward are the
 * sheets. Each leaf has a front (recto) and a back (verso) face, numbered through the book: leaf i has faces 2i + 1
 * and 2i + 2, so face 1 is the printed cover and face 2 the inside of the cover. Spread s is the book after s leaves
 * have been turned: face 2s lies turned over above the wire, face 2s + 1 lies below it. Spread 0 is the closed book.
 * As in the real book, the drawings are on the fronts of the sheets; their backs are blank.
 *
 * Book space, in metres: the desk is y = 0, the wire runs along z (z = -v in a leaf's own coordinates), unturned
 * leaves lie toward +x and turned leaves lie flat beyond the wire toward -x. StudioScene turns the book so the wire
 * runs across the desk with the unturned pages toward the visitor.
 */

/**
 * Sizes of the real book. ESTIMATES (A6 and the photographs) until it is measured with a ruler: a change here,
 * together with COVER_MM in scripts/prepare-sketchbook-cover.mjs, is all a measured size needs.
 */
export const BOOK = {
  /** Along the wire (A6). */
  width: 0.105,
  /** From the wire edge to the foot (A6). */
  length: 0.148,
  /** "100 PGS", printed on the cover. */
  sheets: 50,
  /** 140 g/m² high-bulk drawing paper (estimate). */
  sheetThickness: 0.00018,
  /** Printed card cover (estimate). */
  coverThickness: 0.0004,
  /** "Extra thick and durable back board" (estimate). */
  boardThickness: 0.0018,
  /** From the top edge to the centre of the punched holes (measured on the cover photograph: 4.9 mm). */
  holeMargin: 0.0049,
  /** The cover's rounded corners (estimate from the photograph). */
  coverCornerRadius: 0.002,
} as const;

/**
 * The wire-o binding: 11 double loops of black wire (counted in both photographs). The pitch is the photographs'
 * ratio (219 px apart on a 2534 px wide cover), so it follows the book's width. The diameter is the size that fits
 * how far the closed wire reaches past the cover (below) with the holes where the cover photograph puts them and
 * the book's estimated thickness; a standard 1/2" wire-o.
 */
export const WIRE = {
  loops: 11,
  pitch: BOOK.width * (219 / 2534),
  /** Outer diameter of a loop (estimate, 1/2"). */
  diameter: 0.0127,
  /** Thickness of the wire (estimate; about 0.9 mm in the photograph of the open book). */
  gauge: 0.001,
  /** Centre to centre distance between a loop's two wires (measured: 54 px on the 2534 px cover). */
  pair: BOOK.width * (54 / 2534),
  /** How far the loops of the closed book reach beyond the cover's top edge (estimate from the video: 4.5 to 5 mm). */
  reach: 0.005,
} as const;

/** Rounded-rectangle holes punched under each loop (estimate from the photographs). */
export const HOLE = { width: 0.0042, depth: 0.0034, radius: 0.0009 } as const;

/**
 * Tear-off perforation across each sheet, measured from the hole centres (estimate from the photograph of the open
 * book: about 19 mm below the sheet's top edge).
 */
export const PERFORATION = 0.014;

/** Distance along the wire of each loop's centre from the middle of the book (v), first to last. */
export function wireLoopPositions(): number[] {
  return Array.from({ length: WIRE.loops }, (_, k) => (k - (WIRE.loops - 1) / 2) * WIRE.pitch);
}

// ---------- Pages ----------

export type FaceContent =
  | { kind: "none" }
  | { kind: "cover" }
  | { kind: "inside-cover" }
  | { kind: "pending" }
  | { kind: "blank" }
  | { kind: "entry"; entry: number };

export interface BookLayout {
  /** The cover and every sheet. */
  leafCount: number;
  faces: FaceContent[];
  /** The face each entry is on, in entry order. */
  entryFaces: number[];
  /** The furthest spread that can be opened: the one showing the last drawing (or the pending page). */
  lastSpread: number;
}

export const COVER_LEAF = 0;
export const COVER_FACE = 1;
export const INSIDE_COVER_FACE = 2;
/** The front of the first sheet. */
export const FIRST_ENTRY_FACE = 3;
/** The open book always shows at least the first sheet; spread 0 is the closed book. */
export const FIRST_SPREAD = 1;

export function spreadFaces(spread: number): { upper: number; lower: number } {
  return { upper: 2 * spread, lower: 2 * spread + 1 };
}

export function spreadOfFace(face: number): number {
  return Math.floor(face / 2);
}

export function leafFaces(leaf: number): { front: number; back: number } {
  return { front: 2 * leaf + 1, back: 2 * leaf + 2 };
}

/** The leaf a face belongs to, or null for face 0 (nothing: the desk above the closed book). */
export function leafOfFace(face: number, leafCount: number): number | null {
  return face >= 1 && face <= 2 * leafCount ? Math.floor((face - 1) / 2) : null;
}

/** Fronts (rectos) have odd face numbers. */
export function isRecto(face: number): boolean {
  return face % 2 === 1;
}

/**
 * Lays out a sketchbook holding `entryCount` drawings, one on the front of each sheet in order. With no drawings,
 * the first sheet holds a page saying they are still to come. A collection larger than the book gets more sheets.
 */
export function layoutBook(entryCount: number, sheets: number = BOOK.sheets): BookLayout {
  const count = Math.max(0, Math.floor(entryCount));
  const leafCount = Math.max(sheets, count) + 1;
  const faces: FaceContent[] = Array.from({ length: 2 * leafCount + 1 }, () => ({ kind: "blank" }));
  faces[0] = { kind: "none" };
  faces[COVER_FACE] = { kind: "cover" };
  faces[INSIDE_COVER_FACE] = { kind: "inside-cover" };
  const entryFaces: number[] = [];
  if (count === 0) faces[FIRST_ENTRY_FACE] = { kind: "pending" };
  for (let entry = 0; entry < count; entry++) {
    const face = leafFaces(entry + 1).front;
    faces[face] = { kind: "entry", entry };
    entryFaces.push(face);
  }
  return { leafCount, faces, entryFaces, lastSpread: Math.max(FIRST_SPREAD, count) };
}

/** A rectangle on a face, in that face's own image coordinates: 0..1 from its left edge and from its foot. */
export interface FaceRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Margins around a drawing, as shares of the page: at the wire (the holes, the perforated stub and a little more),
 * at the foot, and at each side.
 */
export const PAGE_MARGINS = {
  binding: (BOOK.holeMargin + PERFORATION + 0.0035) / BOOK.length,
  foot: 0.06,
  side: 0.075,
} as const;

/**
 * Where an image of the given aspect ratio (width / height) sits on a page: as large as the margins allow, never
 * cropped or stretched, centred between them. A front is read with the wire at its top; a back (seen turned over,
 * beyond the wire) with the wire at its foot.
 */
export function placeOnPage(
  aspect: number,
  recto: boolean,
  margins: typeof PAGE_MARGINS = PAGE_MARGINS,
  page: { width: number; length: number } = { width: BOOK.width, length: BOOK.length },
): FaceRect {
  const availableWidth = page.width * (1 - 2 * margins.side);
  const availableHeight = page.length * (1 - margins.binding - margins.foot);
  const fitsWidth = aspect >= availableWidth / availableHeight;
  const width = fitsWidth ? availableWidth : availableHeight * aspect;
  const height = fitsWidth ? availableWidth / aspect : availableHeight;
  const left = margins.side * page.width + (availableWidth - width) / 2;
  const bottom = (recto ? margins.foot : margins.binding) * page.length + (availableHeight - height) / 2;
  return { x: left / page.width, y: bottom / page.length, width: width / page.width, height: height / page.length };
}

/** The whole face, for images drawn to the page's own proportions (the cover, printed pages, test patterns). */
export const FULL_FACE: FaceRect = { x: 0, y: 0, width: 1, height: 1 };

// ---------- The physical book ----------

export interface BookBody {
  leafCount: number;
  /** Thickness of each leaf (the cover, then the sheets). */
  thickness: number[];
  /** Height of each leaf's upper surface when it is the top of the unturned stack (on the back board). */
  unturnedTop: number[];
  /** Height of each leaf's upper surface when it is the top of the turned stack (on the desk beyond the wire). */
  turnedTop: number[];
  /** Total thickness of the closed book (back board, sheets and cover). */
  total: number;
  /** Centre and radius of the wire loops (in x, y; the loops run along z). */
  ring: { x: number; y: number; r: number };
  /** x of the hole centres of an unturned leaf (mirrored when turned). */
  holeX: number;
  /** x of an unturned leaf's top edge and of its foot. */
  edgeX: number;
  footX: number;
}

/** The book's stack and binding for `leafCount` leaves. */
export function bookBody(leafCount: number): BookBody {
  const thickness = Array.from({ length: leafCount }, (_, i) => (i === COVER_LEAF ? BOOK.coverThickness : BOOK.sheetThickness));
  const unturnedTop = new Array<number>(leafCount);
  let height = BOOK.boardThickness;
  for (let i = leafCount - 1; i >= 0; i--) {
    height += thickness[i];
    unturnedTop[i] = height;
  }
  const turnedTop = new Array<number>(leafCount);
  let turned = 0;
  for (let i = 0; i < leafCount; i++) {
    turned += thickness[i];
    turnedTop[i] = turned;
  }
  const total = height;
  const r = WIRE.diameter / 2;
  // The book's top edge lies inside the loops, just past their centre, so they reach WIRE.reach beyond it.
  const edgeX = WIRE.reach - r;
  const holeX = edgeX + BOOK.holeMargin;
  // Loops wider than the book is thick rest on the desk, centred as high as that needs, not sunk into it.
  const ring = { x: 0, y: Math.max(total / 2, r), r };
  return { leafCount, thickness, unturnedTop, turnedTop, total, ring, holeX, edgeX, footX: edgeX + BOOK.length };
}

/**
 * Where leaf `leaf` hangs on the wire when it has turned through `angle` (0 unturned, π turned over; see
 * turnAngle in pageCurl). Its holes ride up and over the crest of the loops: the path runs from where the leaf
 * lies unturned (on its stack, holes at +holeX) over the top of the wire to where it lies turned (on the desk beyond,
 * holes at -holeX).
 */
export function wireHinge(body: BookBody, leaf: number, angle: number): [number, number] {
  const unturned = body.unturnedTop[leaf];
  const turned = body.turnedTop[leaf];
  const middle = (unturned + turned) / 2;
  const half = (unturned - turned) / 2;
  const crest = body.ring.y + body.ring.r - WIRE.gauge * 1.5;
  const lift = Math.max(0, crest - middle);
  return [body.holeX * Math.cos(angle), middle + half * Math.cos(angle) + lift * Math.sin(angle)];
}
