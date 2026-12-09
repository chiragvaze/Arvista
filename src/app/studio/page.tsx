import type { Metadata } from "next";
import { StudioExperience } from "@/components/studio/StudioExperience";
import { SketchCollection } from "@/components/studio/SketchCollection";
import { ARTIST, GALLERY } from "@/content/site";
import { SKETCHBOOK_PENDING, SKETCHBOOK_TEST_PATTERNS, sketchbookEntries, sketches } from "@/content/sketches";

const title = `The Studio — ${GALLERY.name} · Sketches by ${ARTIST.name}`;
const description = `Behind the canvas: the artist's desk and sketchbook, with pencil sketches by ${ARTIST.name}.`;

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/studio" },
  openGraph: { title, description, url: "/studio" },
  // Not listed by search engines until the sketchbook holds the artist's drawings.
  robots: SKETCHBOOK_PENDING ? { index: false, follow: true } : undefined,
};

export default function Studio() {
  return (
    <>
      <a className="skip-link" href="#sketches">
        Skip the 3D sketchbook
      </a>
      <main>
        <StudioExperience entries={sketchbookEntries} pending={SKETCHBOOK_PENDING} testPatterns={SKETCHBOOK_TEST_PATTERNS} />
        <SketchCollection sketches={sketches} />
      </main>
    </>
  );
}
