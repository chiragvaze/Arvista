import { Color, DoubleSide, MeshDepthMaterial, MeshStandardMaterial, Vector2, Vector4, type Texture } from "three";
import { PAGE_CURL_GLSL } from "@/lib/studio/pageCurl";
import { BOOK, HOLE, PERFORATION, WIRE } from "@/lib/studio/bookModel";
import type { PaperTextures } from "@/lib/studio/studioTextures";

/**
 * Warm natural off-white drawing paper ("nature shade", printed on the cover), sRGB. An estimate: the reference
 * photographs were taken under tinted indoor light.
 */
export const PAPER_COLOUR = "#f2ede3";

/**
 * Uniforms of one leaf: its shape (see pageCurl), what is printed on each face, the paper's grain, its outline
 * (rounded corners on the cover, holes for the wire on every leaf, the tear-off perforation on sheets) and the
 * shading it receives (from the wire beside it and from a leaf turning above it).
 */
export interface LeafUniforms {
  uLeafA: { value: Vector4 };
  uLeafB: { value: Vector4 };
  uCurlLength: { value: number };
  uFrontMap: { value: Texture };
  uBackMap: { value: Texture };
  uFrontRect: { value: Vector4 };
  uBackRect: { value: Vector4 };
  uBlend: { value: Vector2 };
  uGrain: { value: Texture };
  uGrainScale: { value: Vector2 };
  /** Half width, half length and centre (u) of the leaf, then the radius of its corners. */
  uOutline: { value: Vector4 };
  /** Half width (v), half depth (u) and corner radius of each hole, then the spacing of the loops. */
  uHoles: { value: Vector4 };
  /** Position (u) of the tear-off perforation and its strength (0 for none, as on the cover). */
  uPerforation: { value: Vector2 };
  /** Shading near the wire (strength and reach, m), then the turning leaf's shadow: its edge (u) and strength. */
  uShade: { value: Vector4 };
}

/** GLSL float literals for the loop index arithmetic (the middle loop and the last). */
const LOOP_MIDDLE = ((WIRE.loops - 1) / 2).toFixed(1);
const LOOP_LAST = (WIRE.loops - 1).toFixed(1);

const VERTEX_DECLARATIONS = `${PAGE_CURL_GLSL}
varying vec2 vPageUv;
varying vec2 vPage;
`;

const FRAGMENT_DECLARATIONS = /* glsl */ `
uniform sampler2D uFrontMap;
uniform sampler2D uBackMap;
uniform vec4 uFrontRect;
uniform vec4 uBackRect;
uniform vec2 uBlend;
uniform sampler2D uGrain;
uniform vec2 uGrainScale;
uniform vec4 uOutline;
uniform vec4 uHoles;
uniform vec2 uPerforation;
uniform vec4 uShade;
varying vec2 vPageUv;
varying vec2 vPage;

float roundedBox(vec2 p, vec2 halfSize, float radius) {
  vec2 q = abs(p) - halfSize + radius;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
}
`;

/**
 * Replaces the material's colour with the printed paper. A front is read with the wire at its top; a back, seen turned
 * over beyond the wire, with the wire at its foot. Images are sampled whole inside their rectangle (with an
 * anti-aliased edge) and never stretched: the rectangle has the image's own proportions (see placeOnPage). The
 * holes and the cover's rounded corners are cut out of the leaf here, after the last derivative is taken.
 */
const PAPER_FRAGMENT = /* glsl */ `
vec2 faceUv = gl_FrontFacing ? vPageUv : vec2(vPageUv.x, 1.0 - vPageUv.y);
vec2 frontLocal = (faceUv - uFrontRect.xy) / uFrontRect.zw;
vec2 backLocal = (faceUv - uBackRect.xy) / uBackRect.zw;
vec4 frontArt = texture2D(uFrontMap, clamp(frontLocal, 0.0, 1.0));
vec4 backArt = texture2D(uBackMap, clamp(backLocal, 0.0, 1.0));
vec2 artLocal = gl_FrontFacing ? frontLocal : backLocal;
vec4 art = gl_FrontFacing ? frontArt : backArt;
float artBlend = gl_FrontFacing ? uBlend.x : uBlend.y;
vec2 edge = fwidth(artLocal) * 0.75;
vec2 inside = smoothstep(-edge, edge, artLocal) * smoothstep(-edge, edge, 1.0 - artLocal);
float cover = art.a * inside.x * inside.y;
float tooth = texture2D(uGrain, vPageUv * uGrainScale).r;
diffuseColor.rgb *= 0.96 + 0.08 * tooth;
diffuseColor.rgb = mix(diffuseColor.rgb, mix(art.rgb, diffuseColor.rgb * art.rgb, artBlend), cover);

// The tear-off perforation: a faint dashed line across the sheet, faded out where it would shimmer at a distance.
float pixel = fwidth(vPage.x);
float perforationLine = 1.0 - smoothstep(0.0, max(pixel, 0.00012), abs(vPage.x - uPerforation.x));
float dashPhase = fract(vPage.y / 0.0011);
float dash = smoothstep(0.3, 0.42, dashPhase) * (1.0 - smoothstep(0.82, 0.94, dashPhase));
diffuseColor.rgb *= 1.0 - uPerforation.y * perforationLine * dash * clamp(0.0005 / max(pixel, 1e-6), 0.0, 1.0);

// Shade near the wire and under a leaf turning above.
float pageShade = 1.0 - uShade.x * exp(-max(vPage.x, 0.0) / uShade.y);
pageShade *= 1.0 - uShade.w * (1.0 - smoothstep(uShade.z - 0.02, uShade.z + 0.006, vPage.x));
diffuseColor.rgb *= pageShade;

// Outline: the cover's rounded corners, and the holes punched for each loop of the wire.
if (roundedBox(vec2(vPage.y, vPage.x - uOutline.z), uOutline.xy, uOutline.w) > 0.0) discard;
float loop = clamp(floor(vPage.y / uHoles.w + ${LOOP_MIDDLE} + 0.5), 0.0, ${LOOP_LAST});
vec2 fromHole = vec2(vPage.y - (loop - ${LOOP_MIDDLE}) * uHoles.w, vPage.x);
if (roundedBox(fromHole, uHoles.xy, uHoles.z) < 0.0) discard;
`;

/**
 * Paper is thin: daylight falling on one side of a leaf glows through to the other. Seen mostly on a leaf lifted
 * against the window, whose shaded side would otherwise look flat and grey.
 */
const PAPER_TRANSLUCENCY = /* glsl */ `
#if NUM_DIR_LIGHTS > 0
  float throughLight = max(0.0, -dot(normal, directionalLights[0].direction));
  reflectedLight.indirectDiffuse += diffuseColor.rgb * directionalLights[0].color * throughLight * 0.28;
#endif
`;

export interface LeafMaterials {
  material: MeshStandardMaterial;
  /** Draws the leaf, bent the same way, into the shadow map. */
  depth: MeshDepthMaterial;
  uniforms: LeafUniforms;
  dispose(): void;
}

/**
 * The material of one leaf. Every leaf has its own instance (its own uniforms) but all share one shader program,
 * and its depth material bends the leaf identically so its shadow matches. Sheets and the cover differ only in
 * uniforms (the cover's printed face, rounded corners and no perforation), so neither needs a program of its own.
 */
export function createLeafMaterials(paper: PaperTextures, blank: Texture): LeafMaterials {
  const uniforms: LeafUniforms = {
    uLeafA: { value: new Vector4() },
    uLeafB: { value: new Vector4(0.01, 1, 0, 0) },
    uCurlLength: { value: 0.1 },
    uFrontMap: { value: blank },
    uBackMap: { value: blank },
    uFrontRect: { value: new Vector4(0, 0, 1, 1) },
    uBackRect: { value: new Vector4(0, 0, 1, 1) },
    uBlend: { value: new Vector2() },
    uGrain: { value: paper.grain },
    uGrainScale: { value: new Vector2(BOOK.width / paper.tile, BOOK.length / paper.tile) },
    uOutline: { value: new Vector4(BOOK.width / 2, BOOK.length / 2, BOOK.length / 2 - BOOK.holeMargin, 0) },
    uHoles: { value: new Vector4(HOLE.width / 2, HOLE.depth / 2, HOLE.radius, WIRE.pitch) },
    uPerforation: { value: new Vector2(PERFORATION, 0.3) },
    uShade: { value: new Vector4(0.16, 0.006, 0, 0) },
  };

  const material = new MeshStandardMaterial({
    color: new Color(PAPER_COLOUR),
    roughness: 0.92,
    metalness: 0,
    side: DoubleSide,
    normalMap: paper.normal,
    normalScale: new Vector2(0.25, 0.25),
  });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${VERTEX_DECLARATIONS}`)
      .replace(
        "#include <beginnormal_vertex>",
        "vec3 leafPosition;\nvec3 objectNormal;\ndeformLeaf(position.xy, leafPosition, objectNormal);\nvPageUv = uv;\nvPage = position.xy;",
      )
      .replace("#include <begin_vertex>", "vec3 transformed = leafPosition;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${FRAGMENT_DECLARATIONS}`)
      .replace("#include <map_fragment>", `#include <map_fragment>\n${PAPER_FRAGMENT}`)
      .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>\n${PAPER_TRANSLUCENCY}`);
  };
  material.customProgramCacheKey = () => "sketchbook-leaf";

  const depth = new MeshDepthMaterial({ side: DoubleSide });
  depth.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uLeafA: uniforms.uLeafA, uLeafB: uniforms.uLeafB, uCurlLength: uniforms.uCurlLength });
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${PAGE_CURL_GLSL}`)
      .replace("#include <begin_vertex>", "vec3 leafPosition;\nvec3 leafNormal;\ndeformLeaf(position.xy, leafPosition, leafNormal);\nvec3 transformed = leafPosition;");
  };
  depth.customProgramCacheKey = () => "sketchbook-leaf-depth";

  return {
    material,
    depth,
    uniforms,
    dispose() {
      material.dispose();
      depth.dispose();
    },
  };
}
