// Sketchbook manifest validation. Run with `npm test` (Node's built-in test runner; no dependencies).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isCalendarDate, validateSketches } from "./sketchManifest.ts";

const PAINTINGS = ["the-silent-ruler", "breath-of-the-arctic"];

function sketch(overrides = {}) {
  return {
    id: "eagle-study",
    title: "Eagle study",
    image: { src: "/artworks/display/sketches/eagle-study-2048-0123456789.webp", width: 1500, height: 2000, alt: "Pencil drawing of an eagle's head" },
    aspectRatio: 0.75,
    order: 1,
    ...overrides,
  };
}

test("a complete entry, and one with only the required details, are valid", () => {
  assert.deepEqual(
    validateSketches(
      [
        sketch({ medium: "Graphite on paper", creationDate: "2025-11-02", relatedPaintingId: "the-silent-ruler", relation: "Study for" }),
        sketch({ id: "untitled-1", title: undefined, order: 2 }),
      ],
      PAINTINGS,
    ),
    [],
  );
});

test("ids must be unique slugs and orders unique", () => {
  const errors = validateSketches([sketch(), sketch({ order: 2 }), sketch({ id: "Bad Id", order: 2 })], PAINTINGS);
  assert.ok(errors.some((e) => e.includes("used twice") && e.includes("eagle-study")));
  assert.ok(errors.some((e) => e.includes("order 2 is used twice")));
  assert.ok(errors.some((e) => e.includes("lowercase words")));
});

test("the aspect ratio must be the image's own, so a drawing can never be shown distorted", () => {
  const errors = validateSketches([sketch({ aspectRatio: 1 })], PAINTINGS);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /does not match the image/);
});

test("a related painting must exist, and a relation needs one", () => {
  assert.match(validateSketches([sketch({ relatedPaintingId: "no-such-painting" })], PAINTINGS)[0], /not a painting/);
  assert.match(validateSketches([sketch({ relation: "Study for" })], PAINTINGS)[0], /needs a relatedPaintingId/);
});

test("images must be processed display copies with alt text", () => {
  const raw = sketch({ image: { ...sketch().image, src: "/artworks/sketches/eagle-study.jpeg" } });
  assert.match(validateSketches([raw], PAINTINGS)[0], /display copy/);
  const noAlt = sketch({ image: { ...sketch().image, alt: " " } });
  assert.match(validateSketches([noAlt], PAINTINGS)[0], /alt text/);
});

test("unknown details are left out, not left empty or invented", () => {
  assert.match(validateSketches([sketch({ title: "" })], PAINTINGS)[0], /leave the title out/);
  assert.match(validateSketches([sketch({ creationDate: "2025-02-30" })], PAINTINGS)[0], /real date/);
  assert.equal(isCalendarDate("2024-02-29"), true);
  assert.equal(isCalendarDate("2025-02-29"), false);
  assert.equal(isCalendarDate("29-02-2024"), false);
});

test("the generated image manifest lists only processed sketch display copies", () => {
  const generated = JSON.parse(readFileSync(new URL("../../content/sketch-images.generated.json", import.meta.url), "utf8"));
  for (const [id, image] of Object.entries(generated)) {
    assert.ok(image.src.startsWith("/artworks/display/sketches/"), `${id}: ${image.src}`);
    assert.ok(image.width > 0 && image.height > 0);
  }
});
