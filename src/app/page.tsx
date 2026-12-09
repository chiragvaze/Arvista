import type { Metadata } from "next";
import { galleryLayout } from "@/lib/museum/galleryLayout";
import { MuseumExperience } from "@/components/museum/MuseumExperience";
import { ArtworkDetails } from "@/components/gallery/ArtworkDetails";
import { ArtistSection } from "@/components/gallery/ArtistSection";
import { STUDIO_ENTRANCE_OPEN } from "@/content/sketches";

export const metadata: Metadata = {
  alternates: { canonical: "/" },
};

export default function Home() {
  return (
    <>
      <a className="skip-link" href="#collection">
        Skip the 3D walkthrough
      </a>
      <main>
        <MuseumExperience studioOpen={STUDIO_ENTRANCE_OPEN} />
        <ArtworkDetails paintings={galleryLayout.map((l) => l.painting)} />
        <ArtistSection />
      </main>
    </>
  );
}
