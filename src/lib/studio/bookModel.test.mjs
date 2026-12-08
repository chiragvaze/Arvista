// Page order, page placement and the wire-bound book's construction. Run with `npm test` (no dependencies).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BOOK,
  COVER_FACE,
  FIRST_ENTRY_FACE,
  HOLE,
  INSIDE_COVER_FACE,
  PAGE_MARGINS,
  PERFORATION,
  WIRE,
  bookBody,
  isRecto,
  layoutBook,
  leafFaces,
  leafOfFace,
  placeOnPage,
  spreadFaces,
  spreadOfFace,
  wireHinge,
  wireLoopPositions,
} from "./bookModel.ts";

test("the cover is the first leaf: printed face outside, plain card inside; faces are numbered through the book", () => {
  const layout = layoutBook(5);
  assert.equal(layout.leafCount, BOOK.sheets + 1, "the cover plus every sheet");
  assert.equal(layout.faces.length, 2 * layout.leafCount + 1);
  assert.deepEqual(layout.faces[0], { kind: "none" });
  assert.deepEqual(leafFaces(0), { front: COVER_FACE, back: INSIDE_COVER_FACE });
  assert.deepEqual(layout.faces[COVER_FACE], { kind: "cover" });
  assert.deepEqual(layout.faces[INSIDE_COVER_FACE], { kind: "inside-cover" });
  for (let leaf = 0; leaf < layout.leafCount; leaf++) {
    const { front, back } = leafFaces(leaf);
    assert.equal(back, front + 1);
    assert.ok(isRecto(front) && !isRecto(back));
    assert.equal(leafOfFace(front, layout.leafCount), leaf);
    assert.equal(leafOfFace(back, layout.leafCount), leaf);
  }
  assert.equal(leafOfFace(0, layout.leafCount), null);
});

test("spread 0 is the closed book; spread s shows the back of the last turned leaf above the front of the next", () => {
  assert.deepEqual(spreadFaces(0), { upper: 0, lower: COVER_FACE });
  for (let spread = 1; spread < 12; spread++) {
    const { upper, lower } = spreadFaces(spread);
    assert.equal(upper, leafFaces(spread - 1).back);
    assert.equal(lower, leafFaces(spread).front);
    assert.equal(spreadOfFace(upper), spread);
    assert.equal(spreadOfFace(lower), spread);
  }
});

test("as in the real book, each drawing is on the front of its own sheet, in order, and the backs are blank", () => {
  const count = 9;
  const layout = layoutBook(count);
  assert.equal(layout.entryFaces[0], FIRST_ENTRY_FACE, "the first drawing is on the first sheet, under the cover");
  layout.entryFaces.forEach((face, entry) => {
    assert.ok(isRecto(face));
    assert.equal(leafOfFace(face, layout.leafCount), entry + 1);
    assert.deepEqual(layout.faces[face], { kind: "entry", entry });
    assert.deepEqual(layout.faces[face + 1], { kind: "blank" }, "its back is blank");
    assert.equal(spreadOfFace(face), entry + 1, "drawing n is shown at spread n");
  });
  assert.equal(layout.faces.filter((f) => f.kind === "entry").length, count);
  assert.equal(layout.lastSpread, count);
});

test("an empty sketchbook shows a page saying its drawings are still to come, and can only open to it", () => {
  const layout = layoutBook(0);
  assert.deepEqual(layout.faces[FIRST_ENTRY_FACE], { kind: "pending" });
  assert.equal(layout.entryFaces.length, 0);
  assert.equal(layout.lastSpread, 1);
});

test("a collection larger than the book gets more sheets", () => {
  const layout = layoutBook(70);
  assert.equal(layout.leafCount, 71);
  assert.equal(layout.faces.filter((f) => f.kind === "entry").length, 70);
});

test("a drawing is placed whole and undistorted inside the margins, clear of the holes and the perforation", () => {
  const page = { width: BOOK.width, length: BOOK.length };
  for (const aspect of [0.5, 0.707, 0.75, 1, 4 / 3, 16 / 9, 3]) {
    for (const recto of [true, false]) {
      const r = placeOnPage(aspect, recto);
      const metresAspect = (r.width * page.width) / (r.height * page.length);
      assert.ok(Math.abs(metresAspect - aspect) < 1e-9, `aspect ${aspect} preserved`);
      assert.ok(r.x >= PAGE_MARGINS.side - 1e-12 && r.x + r.width <= 1 - PAGE_MARGINS.side + 1e-12, "inside the side margins");
      const toBinding = recto ? 1 - (r.y + r.height) : r.y;
      const toFoot = recto ? r.y : 1 - (r.y + r.height);
      assert.ok(toBinding >= PAGE_MARGINS.binding - 1e-12, "clear of the wire end");
      assert.ok(toFoot >= PAGE_MARGINS.foot - 1e-12, "clear of the foot");
    }
  }
  // The binding margin keeps drawings below the tear-off perforation.
  assert.ok(PAGE_MARGINS.binding * BOOK.length > BOOK.holeMargin + PERFORATION + 0.002);
});

test("the stacks: unturned leaves on the back board, turned leaves on the desk beyond the wire, cover outermost", () => {
  const body = bookBody(51);
  assert.ok(Math.abs(body.total - (BOOK.boardThickness + BOOK.coverThickness + 50 * BOOK.sheetThickness)) < 1e-12);
  assert.ok(Math.abs(body.unturnedTop[0] - body.total) < 1e-12, "closed, the cover is on top");
  for (let i = 1; i < 51; i++) {
    assert.ok(body.unturnedTop[i] < body.unturnedTop[i - 1], "the unturned stack thins as leaves are turned");
    assert.ok(body.turnedTop[i] > body.turnedTop[i - 1], "the turned stack thickens");
  }
  assert.ok(Math.abs(body.turnedTop[0] - BOOK.coverThickness) < 1e-12, "turned, the cover lies at the bottom, on the desk");
});

test("the wire: 11 double loops spaced evenly along the edge, large enough to hold the closed book", () => {
  const loops = wireLoopPositions();
  assert.equal(loops.length, 11);
  assert.ok(Math.abs(loops[0] + loops.at(-1)) < 1e-12, "centred on the book");
  for (let k = 1; k < loops.length; k++) assert.ok(Math.abs(loops[k] - loops[k - 1] - WIRE.pitch) < 1e-12);
  assert.ok(loops.at(-1) + HOLE.width / 2 < BOOK.width / 2, "the last hole is inside the edge");
  assert.ok(WIRE.pitch - HOLE.width > 0.003, "a strip of paper between neighbouring holes");
  assert.ok(WIRE.pair + WIRE.gauge < HOLE.width, "both wires of a loop pass through one hole");
  const body = bookBody(51);
  assert.ok(body.ring.r > body.total / 2, "the loops enclose the closed book");
  assert.ok(body.ring.y - body.ring.r >= -1e-12, "the loops rest on the desk, not in it");
  assert.ok(body.ring.y + body.ring.r > body.total, "and rise above the closed cover");
  assert.ok(body.holeX > 0 && body.holeX < body.ring.r, "the holes lie inside the loops");
  assert.ok(Math.abs(body.edgeX) < body.ring.r, "each leaf's top edge lies inside the loops");
  assert.ok(Math.abs(-body.ring.r - body.edgeX + WIRE.reach) < 1e-12, "the loops reach just beyond the closed cover");
  // The wire passes through the holes: where its centre line crosses the closed cover and the last sheet, it is inside
  // the hole. A round loop bows out a little at mid-height, so the holes of the sheets in the middle of the stack
  // come within a millimetre of it; the first few leaves turned over lie just under the loops' lowest point.
  const centreLine = body.ring.r - WIRE.gauge / 2;
  const crossing = (height) => Math.sqrt(centreLine ** 2 - (height - body.ring.y) ** 2);
  const sheet = (leaf, top) => top[leaf] - body.thickness[leaf] / 2;
  for (const height of [sheet(0, body.unturnedTop), sheet(50, body.unturnedTop)]) {
    assert.ok(Math.abs(crossing(height) - body.holeX) < HOLE.depth / 2, `wire at ${crossing(height)}, hole at ${body.holeX}`);
  }
  for (let leaf = 0; leaf < 51; leaf++) {
    for (const top of [body.unturnedTop, body.turnedTop]) {
      const height = sheet(leaf, top);
      if (height < body.ring.y - centreLine) continue;
      assert.ok(Math.abs(crossing(height) - body.holeX) < HOLE.depth / 2 + 0.001, `leaf ${leaf}: the wire is near its hole`);
    }
  }
});

test("a leaf's holes ride up over the crest of the wire as it turns, from one stack to the other", () => {
  const body = bookBody(51);
  for (const leaf of [0, 1, 25, 50]) {
    const [x0, y0] = wireHinge(body, leaf, 0);
    assert.ok(Math.abs(x0 - body.holeX) < 1e-12 && Math.abs(y0 - body.unturnedTop[leaf]) < 1e-12, "starts at rest unturned");
    const [x1, y1] = wireHinge(body, leaf, Math.PI);
    assert.ok(Math.abs(x1 + body.holeX) < 1e-12 && Math.abs(y1 - body.turnedTop[leaf]) < 1e-12, "ends at rest turned");
    const [xm, ym] = wireHinge(body, leaf, Math.PI / 2);
    assert.ok(Math.abs(xm) < 1e-12, "upright, it hangs above the wire's centre");
    assert.ok(ym > body.ring.y + body.ring.r * 0.6 && ym < body.ring.y + body.ring.r, "near the crest of the loops");
  }
});
