# Architecture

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
