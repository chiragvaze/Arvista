// Page navigation, dragging, spring-back, and opening and closing the cover. Run with `npm test` (no dependencies).
import { test } from "node:test";
import assert from "node:assert/strict";
import { BookController, MAX_FLYING } from "./bookController.ts";

const FRAME = 1 / 60;
const LEAVES = 51; // the cover and 50 sheets

function openBook(options = {}) {
  const book = new BookController({ leafCount: LEAVES, lastSpread: 8, ...options });
  book.startIntro({ skip: true });
  return book;
}

/** Steps until nothing moves; returns the frames taken. Calls `check` on every frame. */
function settle(book, check = () => {}) {
  for (let frame = 0; frame < 60 * 20; frame++) {
    const animating = book.step(FRAME);
    check(book);
    if (!animating) return frame;
  }
  throw new Error("still moving after 20 s");
}

function inOrder(book) {
  for (let i = 1; i < book.leaves.length; i++) {
    assert.ok(book.leaves[i].progress <= book.leaves[i - 1].progress + 1e-12, `leaf ${i} passed leaf ${i - 1}`);
  }
}

const progressOf = (book) => book.leaves.map((l) => l.progress);
const turned = (n) => [...Array(n).fill(1), ...Array(LEAVES - n).fill(0)];

test("the introduction opens the cover over the wire onto the first drawing, and can be skipped", () => {
  const book = new BookController({ leafCount: LEAVES, lastSpread: 8 });
  book.startIntro();
  assert.equal(book.phase, "intro");
  assert.equal(book.spread, 0, "it starts closed");
  assert.equal(book.next(), false, "pages cannot be turned during the introduction");
  book.step(0.5);
  book.skipIntro();
  assert.equal(book.phase, "open");
  assert.equal(book.spread, 1);
  assert.equal(book.coverProgress, 1);
  assert.equal(book.cameraMode, "reading");

  const played = new BookController({ leafCount: LEAVES, lastSpread: 8 });
  played.startIntro();
  const frames = settle(played, inOrder);
  assert.equal(played.phase, "open");
  assert.deepEqual(progressOf(played), turned(1));
  assert.ok(frames / 60 < 6, `the introduction is short (${(frames / 60).toFixed(1)} s)`);
});

test("the card cover turns more slowly than a sheet of paper", () => {
  const timeToTurn = (leafIndex) => {
    const book = openBook();
    if (leafIndex === 0) {
      book.close();
      settle(book);
      book.open();
    } else book.next();
    let t = 0;
    while (book.leaves[leafIndex].progress < 1 && t < 10) {
      book.step(FRAME);
      t += FRAME;
    }
    return t;
  };
  assert.ok(timeToTurn(0) > timeToTurn(1) * 1.5);
});

test("next and previous turn one sheet each way; the open book stops at the first and last drawings", () => {
  const book = openBook();
  assert.equal(book.previous(), false, "the cover is closed with Close, not Previous");
  assert.equal(book.next(), true);
  assert.equal(book.spread, 2);
  settle(book, inOrder);
  assert.deepEqual(progressOf(book), turned(2));
  assert.equal(book.previous(), true);
  settle(book, inOrder);
  assert.deepEqual(progressOf(book), turned(1));

  book.goToSpread(8);
  settle(book);
  assert.equal(book.next(), false, "nothing after the last drawing");
  book.goToSpread(0);
  assert.equal(book.spread, 1, "a jump never closes the book");
});

test("a jump turns the leaves in order, shows at most a few in the air, and lands exactly", () => {
  const book = openBook();
  book.goToSpread(8);
  let mostFlying = 0;
  settle(book, (b) => {
    inOrder(b);
    mostFlying = Math.max(mostFlying, b.leaves.filter((l) => l.progress > 0 && l.progress < 1).length);
  });
  assert.ok(mostFlying <= MAX_FLYING);
  assert.deepEqual(progressOf(book), turned(8));
  book.goToSpread(2);
  settle(book, inOrder);
  assert.deepEqual(progressOf(book), turned(2));
});

test("pressing next repeatedly queues turns that follow one another", () => {
  const book = openBook();
  book.next();
  book.step(FRAME * 3);
  book.next();
  book.next();
  assert.equal(book.spread, 4);
  settle(book, inOrder);
  assert.deepEqual(progressOf(book).slice(0, 5), [1, 1, 1, 1, 0]);
});

test("the current page dragged up and let go before halfway springs back; past halfway it turns over", () => {
  const book = openBook();
  let t = 0;
  assert.equal(book.beginDrag("lower", -1, t), 1);
  for (const p of [0.1, 0.2, 0.3]) book.dragTo(p, (t += 100));
  book.dragTo(0.3, (t += 200));
  book.endDrag();
  assert.equal(book.spread, 1);
  settle(book, inOrder);
  assert.equal(book.leaves[1].progress, 0, "sprang back");

  book.beginDrag("lower", 0.5, (t += 1000));
  for (const p of [0.3, 0.5, 0.65]) book.dragTo(p, (t += 100));
  book.dragTo(0.65, (t += 200));
  book.endDrag();
  assert.equal(book.spread, 2);
  settle(book, inOrder);
  assert.equal(book.leaves[1].progress, 1, "turned over");
});

test("a quick flick turns the page even when let go early", () => {
  const book = openBook();
  let t = 0;
  book.beginDrag("lower", 0, t);
  book.dragTo(0.12, (t += 30));
  book.dragTo(0.28, (t += 30));
  book.endDrag();
  assert.equal(book.spread, 2);
  settle(book);
  assert.equal(book.leaves[1].progress, 1);
});

test("the turned page above the wire can be dragged back, and springs back if let go early", () => {
  const book = openBook();
  book.goToSpread(3);
  settle(book);
  let t = 0;
  assert.equal(book.beginDrag("upper", 0, t), 2);
  book.dragTo(0.8, (t += 100));
  book.dragTo(0.8, (t += 200));
  book.endDrag();
  assert.equal(book.spread, 3);
  settle(book, inOrder);
  assert.equal(book.leaves[2].progress, 1);

  book.beginDrag("upper", 0, (t += 1000));
  book.dragTo(0.3, (t += 100));
  book.dragTo(0.3, (t += 200));
  book.endDrag();
  assert.equal(book.spread, 2);
  settle(book, inOrder);
  assert.equal(book.leaves[2].progress, 0);
});

test("the cover cannot be dragged shut, nothing turns past the last drawing, and a cancelled drag returns", () => {
  const book = openBook();
  assert.equal(book.beginDrag("upper", 0, 0), null, "at the first drawing the turned leaf above is the cover");
  book.goToSpread(8);
  settle(book);
  assert.equal(book.beginDrag("lower", 0, 0), null);
  assert.equal(book.beginDrag("upper", 0, 0), 7);
  book.dragTo(0.2, 50);
  book.cancelDrag();
  settle(book);
  assert.equal(book.leaves[7].progress, 1);
  assert.equal(book.spread, 8);
});

test("a corner of the current page lifts under the pointer and settles back", () => {
  const book = openBook();
  book.peek("lower", -1);
  settle(book);
  assert.ok(book.leaves[1].progress > 0 && book.leaves[1].progress < 0.1);
  assert.equal(book.spread, 1, "a peek does not turn the page");
  book.endPeek();
  settle(book);
  assert.equal(book.leaves[1].progress, 0);
});

test("closing turns everything back and lays the cover over the wire; opening returns to the first drawing", () => {
  const book = openBook();
  book.goToSpread(5);
  settle(book);
  book.close();
  assert.equal(book.phase, "closing");
  settle(book, inOrder);
  assert.equal(book.phase, "closed");
  assert.equal(book.coverProgress, 0);
  assert.equal(book.cameraMode, "establishing");
  assert.deepEqual(progressOf(book), turned(0));
  book.open();
  settle(book);
  assert.equal(book.phase, "open");
  assert.equal(book.spread, 1);
  assert.deepEqual(progressOf(book), turned(1));
});

test("with reduced motion every change is immediate", () => {
  const book = openBook({ reducedMotion: true });
  book.next();
  assert.equal(book.leaves[1].progress, 1);
  assert.equal(book.step(FRAME), false);
  book.close();
  assert.equal(book.phase, "closed");
  assert.equal(book.coverProgress, 0);

  const intro = new BookController({ leafCount: LEAVES, lastSpread: 8, reducedMotion: true });
  intro.startIntro();
  assert.equal(intro.phase, "open");
  assert.equal(intro.coverProgress, 1);
});

test("the page controls are told about spreads and phases, not about every frame", () => {
  const book = openBook();
  let updates = 0;
  book.subscribeUi(() => updates++);
  book.next();
  settle(book);
  assert.equal(updates, 1);
  assert.equal(book.getUiState().spread, 2);
});
