# ARVISTA — The Art Gallery

A scroll-driven 3D museum presenting an artistic collection by Chirag Vaze. Visitors stand before a grand arched entrance, scroll to open the doors, walk into a barrel-vaulted gallery and turn to face each painting.

Built with Next.js (App Router), React Three Fiber, drei, three.js and GSAP ScrollTrigger.

## Run locally

```bash
npm install
npm run dev        # http://localhost:3000
npm run lint
npm run typecheck
npm run build
npm run artworks   # regenerate display images after adding or replacing a photograph
```

## Paintings

Paintings are defined in [`src/content/paintings.ts`](src/content/paintings.ts) and hang in `order`, alternating left and right walls unless `wall` is set. The gallery layout, camera route, scroll timeline, chapter navigation and information panels are all generated from that list, and the corridor grows a bay per painting.

To add a painting:

1. Put the original photograph in `public/artworks/paintings/<id>.jpeg` (it is never modified, and `.vercelignore` keeps it out of deployments).
2. Run `npm run artworks`. This writes resized WebP display copies to `public/artworks/display/` (2048 px and 1024 px, content-hashed file names so caches never serve an outdated image) and their sizes to `src/content/artwork-images.generated.json`. Images are only resized and converted to sRGB: no colour changes, sharpening or upscaling.
   - To remove unpainted canvas from a photograph, add a measured crop for that painting to `CROPS` in `scripts/optimize-artworks.mjs`. Crops are never detected automatically. *The Silent Ruler* uses one (see the comment there).
3. Add an entry to `paintings.ts` with the same `id`: title, medium, `creationDate` (YYYY-MM-DD), `dimensions` as written, `physicalSize` in cm, description and order.

Physical size sets each painting's size relative to the others (all share one display scale). Mats are a share of each painting's height, a little more for smaller canvases, so a small work reads as deliberately presented rather than enlarged, and the camera views each painting from a distance derived from its frame size, so a small work still fills the screen.

## The studio and sketchbook (`/studio`)

*Behind the canvas*: the artist's desk with their own sketchbook, a PANTONIC A6 artist sketch book bound with black wire-o along its top edge, modelled from photographs of the real book (`reference/sketchbook/`). Its pages flip up over the wire with a custom page-curl shader (paper bends without stretching), by dragging a page up (best from a lower corner), a tap, the Previous/Next buttons, the arrow keys, or the index. As in the real book, each drawing is on the front of its own sheet. The drawings are also listed in plain HTML below the 3D studio.

The cover is the photograph of the real cover, rectified and cleaned by `npm run sketchbook-cover` (`scripts/prepare-sketchbook-cover.mjs`: perspective correction, the wire strip replaced with plain card, lighting and the wire's shadow evened out; nothing redrawn). It writes `public/textures/sketchbook-cover.webp`. The book's sizes are estimates from the photographs until it is measured: to apply measurements, change `BOOK`, `WIRE`, `HOLE` and `PERFORATION` in `src/lib/studio/bookModel.ts` and, for the cover's size, `COVER_MM` in the script, then run `npm run sketchbook-cover`.

**Pending:** the sketchbook holds no drawings yet. Until it does, it shows a page saying they are being prepared, `/studio` is marked `noindex` and left out of the sitemap, and the gallery's closing card does not lead to it. To add drawings:

1. Put each original scan in `public/artworks/sketches/<id>.jpeg` (never modified; `.vercelignore` keeps it out of deployments).
2. Run `npm run artworks`. It writes WebP display copies (2048, 1024 and 480 px) to `public/artworks/display/sketches/` and their sizes to `src/content/sketch-images.generated.json`. Painting outputs are unaffected.
3. Add an entry to the manifest in `src/content/sketches.ts` with only the details that are known (an untitled drawing shows "Untitled"). Set `relatedPaintingId` only for a documented relationship; the sketchbook then offers "View related painting". The manifest is validated when it loads, so a mistake fails the build.

The studio entrance on the closing card, the sitemap entry and indexing switch on automatically once the manifest has drawings.

In development (`npm run dev`) an empty sketchbook is filled with generated test patterns, labelled "Test pattern, not artwork", to check page order, orientation and fitting. They are never in a production build; to see them in one locally, build with `NEXT_PUBLIC_SKETCHBOOK_TEST_PATTERNS=1`.

## Material textures

The limestone, marble and walnut textures in `public/textures/` come from [ambientCG](https://ambientcg.com), licensed CC0 1.0 (no attribution required; credited here anyway):

| Texture | ambientCG asset | Used for |
| --- | --- | --- |
| `marble-ivory-*` | [Marble014](https://ambientcg.com/a/Marble014) | pale floor marble |
| `marble-nero-*` | [Marble016](https://ambientcg.com/a/Marble016) | dark border, baseboards and plinths |
| `walnut-*` | [Wood051](https://ambientcg.com/a/Wood051) | doors, frames and bench |
| `limestone-*` | [Plaster001](https://ambientcg.com/a/Plaster001) | walls and stone mouldings (tinted ivory) |

To regenerate them, download each asset's `1K-JPG` pack, extract each into a folder named after the asset, and run `node scripts/optimize-textures.mjs <folder containing them>`. The script keeps only the colour, normal and roughness maps the scene uses and writes WebP (about 1.3 MB in total). The palms, fluting, linen, inscription and skylight glazing are still drawn procedurally.

## Structure

```
src/
  app/                      layout (metadata), page, global styles, robots, sitemap, share image (opengraph-image.jpg)
  content/site.ts           production URL (SITE_URL), gallery name, tagline, artist name and (draft) artist statement
  content/paintings.ts      artwork data
  content/artwork-images.generated.json  display image paths and sizes (npm run artworks)
  content/sketches.ts, sketch-images.generated.json  sketchbook manifest (pending) and its display images
  types/artwork.ts          Painting and Sketch types
  lib/museum/
    layout.ts               architectural dimensions; corridor length from painting count
    galleryLayout.ts        wall, bay, position and frame/mat size for every painting
    cameraWaypoints.ts      camera route generated from the layout; spline/slerp camera rig
    scrollTimeline.ts       timeline plan, chapters and the GSAP timeline built from the route
    motion.ts               shared animation values (scroll → scene)
    geometry.ts, textures.ts  arch/frame builders; procedural textures (palm fronds, fluting, linen, glazing, inscription)
    lightmaps.ts            baked light and contact shadows (canvas light/AO maps) for walls, vault, facades and floor
    deviceTier.ts, clientEnvironment.ts  WebGL, quality tier, reduced motion
  components/museum/        3D scene (canvas, entrance, doors, corridor, planters, floor inlay, painting, camera, reflection probe)
  components/museum/overlay HTML overlays (attribution, painting labels, closing card, chapter nav, loader)
  components/gallery/       static, accessible collection and the closing artist section
  components/three/         rendering helpers shared by the museum and studio canvases (shader warmup, ready signal)
  lib/studio/
    pageCurl.ts             page bending (CPU and GLSL); bookModel.ts page order, page placement, sizes, stacks and wire
    bookController.ts       spreads, page springs, dragging, cover, camera framing and the introduction
    faceTextures.ts, studioTextures.ts  page images (loaded off the main thread) and procedural paper and printed pages
    sketchManifest.ts       manifest validation; testPatterns.ts development-only test patterns
  components/studio/        studio scene (desk, props, sketchbook, wire binding, page material, camera) and its controls
```
