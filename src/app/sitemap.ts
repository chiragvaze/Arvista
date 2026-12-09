import type { MetadataRoute } from "next";
import { SITE_URL } from "@/content/site";
import { SKETCHBOOK_PENDING } from "@/content/sketches";

/**
 * The gallery, whose collection and artist sections are anchors within it, and the studio once its sketchbook
 * holds the artist's drawings.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  return [{ url: `${SITE_URL}/` }, ...(SKETCHBOOK_PENDING ? [] : [{ url: `${SITE_URL}/studio` }])];
}
