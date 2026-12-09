// Page curvature. Run with `npm test` (Node's built-in test runner; no dependencies).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCurlPoint, deformLeaf, gutterLengthFor, GUTTER_ANGLE, turnAngle, turnShape } from "./pageCurl.ts";
import { BOOK, bookBody, wireHinge } from "./bookModel.ts";

const L = BOOK.length;
const W = BOOK.width;
const E = BOOK.holeMargin;
const SHEET = 0.00018;
const body = bookBody(51);

/** A leaf of the wire-bound book at `progress`, hanging on the wire. */
function wireInput(leaf, progress, extra = {}) {
  const [attachX, attachY] = wireHinge(body, leaf, turnAngle(progress));
  return { progress, direction: 1, tilt: 0, attachX, attachY, riseUnturned: 0, riseTurned: 0, length: L, width: W, ...extra };
}

/** A leaf bound into a sewn spine below its stacks (the gutter case): 30 leaves under it unturned, 10 turned. */
function gutterInput(progress, extra = {}) {
  return { progress, direction: 1, tilt: 0, attachX: 0, attachY: 0.0028, riseUnturned: 30 * SHEET, riseTurned: 10 * SHEET, length: 0.21, width: 0.297, ...extra };
}

const point = (u, v, shape) => deformLeaf(u, v, shape, createCurlPoint());

/** Length along the deformed leaf between samples of (u, v). */
function pathLength(samples, shape) {
  let total = 0;
  let previous = null;
  for (const [u, v] of samples) {
    const p = point(u, v, shape);
    if (previous) total += Math.hypot(p.x - previous.x, p.y - previous.y, p.z - previous.z);
    previous = p;
  }
  return total;
}

const across = (v, from, to, n = 400) => Array.from({ length: n + 1 }, (_, k) => [from + (k / n) * (to - from), v]);
const along = (u, width, n = 200) => Array.from({ length: n + 1 }, (_, k) => [u, -width / 2 + (k / n) * width]);
const PROGRESS = Array.from({ length: 21 }, (_, k) => k / 20);

test("on the wire, a resting leaf lies straight and flat from edge to foot, the strip beyond its holes included", () => {
  for (const leaf of [0, 1, 30]) {
    const unturned = turnShape(wireInput(leaf, 0));
    for (const u of [-E, 0, L / 2, L - E]) {
      const p = point(u, 0.02, unturned);
      assert.ok(Math.abs(p.y - body.unturnedTop[leaf]) < 1e-9, `unturned y at u=${u}`);
      assert.ok(Math.abs(p.x - (body.holeX + u)) < 1e-9, `unturned x at u=${u}`);
      assert.ok(Math.abs(p.ny - 1) < 1e-9, "front faces up");
    }
    const turned = turnShape(wireInput(leaf, 1));
    for (const u of [-E, 0, L / 2, L - E]) {
      const p = point(u, 0.02, turned);
      assert.ok(Math.abs(p.y - body.turnedTop[leaf]) < 1e-9, `turned y at u=${u}`);
      assert.ok(Math.abs(p.x - (-body.holeX - u)) < 1e-9, `turned x at u=${u}`);
      assert.ok(Math.abs(p.ny + 1) < 1e-9, "front faces down, so the back faces up");
    }
  }
});

test("bound into a spine below its stack, a leaf rises through a gutter arc exactly to the stack it rests on", () => {
  const rise = 12 * SHEET;
  const length = gutterLengthFor(rise);
  const shape = { ...turnShape(gutterInput(0)), gutterLength: length, attachY: 0 };
  assert.equal(shape.spineAngle, GUTTER_ANGLE);
  const p = point(length, 0, shape);
  assert.ok(Math.abs(p.y - rise) < 1e-9);
  assert.equal(gutterLengthFor(0), 0, "no gutter for a leaf bound level with its stack");
});

test("paper never stretches: every line across or along the leaf keeps its length throughout a turn", () => {
  for (const make of [(p, x) => wireInput(1, p, x), gutterInput]) {
    for (const tilt of [0, 1, -0.6]) {
      for (const direction of [1, -1]) {
        for (const progress of PROGRESS) {
          const input = make(progress, { tilt, direction });
          const shape = turnShape(input);
          const from = make === gutterInput ? 0 : -E;
          const to = make === gutterInput ? input.length : L - E;
          for (const v of [-input.width / 2, 0, input.width / 2]) {
            const length = pathLength(across(v, from, to), shape);
            assert.ok(Math.abs(length - (to - from)) / (to - from) < 0.002, `across v=${v} p=${progress} tilt=${tilt}: ${length}`);
          }
          if (tilt === 0) {
            for (const u of [0.02, input.length / 2]) {
              const length = pathLength(along(u, input.width), shape);
              assert.ok(Math.abs(length - input.width) / input.width < 1e-6, `along u=${u} p=${progress}`);
            }
          }
        }
      }
    }
  }
});

test("a turning leaf stays clear of both stacks of the wire-bound book", () => {
  for (const leaf of [0, 1, 25]) {
    const below = body.unturnedTop[leaf] - body.thickness[leaf];
    const beyond = body.turnedTop[leaf] - body.thickness[leaf];
    for (const tilt of [0, 1, -1]) {
      for (const direction of [1, -1]) {
        for (const progress of PROGRESS) {
          const shape = turnShape(wireInput(leaf, progress, { tilt, direction, stiffness: leaf === 0 ? 0.15 : 1 }));
          for (let k = 0; k <= 40; k++) {
            const u = 0.01 + (k / 40) * (L - E - 0.01);
            for (const v of [-W / 2, 0, W / 2]) {
              const p = point(u, v, shape);
              if (p.x > body.edgeX) assert.ok(p.y >= below - 1e-6, `leaf ${leaf} p=${progress} over the unturned stack: y=${p.y}`);
              if (p.x < -body.edgeX) assert.ok(p.y >= beyond - 1e-6, `leaf ${leaf} p=${progress} over the turned stack: y=${p.y}`);
            }
          }
        }
      }
    }
  }
});

test("normals are unit length and perpendicular to the leaf", () => {
  for (const progress of [0.1, 0.35, 0.5, 0.8]) {
    const shape = turnShape(wireInput(3, progress, { tilt: 0.7 }));
    for (const [u, v] of [
      [0.03, 0],
      [0.08, -0.03],
      [0.12, 0.04],
    ]) {
      const p = point(u, v, shape);
      assert.ok(Math.abs(Math.hypot(p.nx, p.ny, p.nz) - 1) < 1e-9);
      const e = 1e-5;
      const du = point(u + e, v, shape);
      const dv = point(u, v + e, shape);
      const dot = (a) => (a[0] * p.nx + a[1] * p.ny + a[2] * p.nz) / Math.hypot(...a);
      assert.ok(Math.abs(dot([du.x - p.x, du.y - p.y, du.z - p.z])) < 1e-3, `normal not perpendicular across at p=${progress}`);
      assert.ok(Math.abs(dot([dv.x - p.x, dv.y - p.y, dv.z - p.z])) < 1e-3, `normal not perpendicular along at p=${progress}`);
    }
  }
});

test("the free edge leads while the leaf lifts and trails as it falls, in both directions; flat at rest", () => {
  assert.ok(turnShape(wireInput(2, 0.25)).curlAngle > 0);
  assert.ok(turnShape(wireInput(2, 0.85)).curlAngle < 0);
  assert.ok(turnShape(wireInput(2, 0.75, { direction: -1 })).curlAngle < 0);
  for (const progress of [0, 1]) assert.equal(turnShape(wireInput(2, progress)).curlAngle, 0);
});

test("the card cover bends far less than a sheet of paper", () => {
  const sheet = Math.abs(turnShape(wireInput(1, 0.3)).curlAngle);
  const cover = Math.abs(turnShape(wireInput(0, 0.3, { stiffness: 0.15 })).curlAngle);
  assert.ok(cover < sheet * 0.2, `cover ${cover} vs sheet ${sheet}`);
});

test("a lifted corner peels first: the held corner rises before the opposite one", () => {
  const shape = turnShape(wireInput(2, 0.06, { tilt: -1 }));
  const held = point(L - E, -W / 2, shape);
  const other = point(L - E, W / 2, shape);
  assert.ok(held.y > other.y + 0.003, `held corner ${held.y} should be lifted above ${other.y}`);
});

test("seen from the visitor's side of the desk, both faces read upright and unmirrored", () => {
  // StudioScene turns the book a quarter turn: world x = -z (= v), world z = x; the visitor looks toward -z, so
  // screen right is world +x and screen up is world -z. Face images: s = (v + W/2) / W across; t runs up the image,
  // 1 at the wire on a front (t = 1 - (u + E) / L) and 1 at the foot on a back (t = (u + E) / L).
  const world = (u, v, shape) => {
    const p = point(u, v, shape);
    return { right: -p.z, up: -p.x };
  };
  const front = turnShape(wireInput(5, 0));
  assert.ok(world(0.05, 0.03, front).right > world(0.05, -0.03, front).right, "front: image right is screen right");
  assert.ok(world(0.01, 0, front).up > world(0.12, 0, front).up, "front: the wire end (image top) is screen up");
  const back = turnShape(wireInput(5, 1));
  assert.ok(world(0.05, 0.03, back).right > world(0.05, -0.03, back).right, "back: image right is screen right");
  assert.ok(world(0.12, 0, back).up > world(0.01, 0, back).up, "back: the foot (image top) is screen up");
});
