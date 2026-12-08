"use client";

import { Suspense, useEffect, useMemo, useRef, type RefObject } from "react";
import { useFrame, useLoader, useThree } from "@react-three/fiber";
import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  Color,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  MultiplyBlending,
  Plane,
  Raycaster,
  SRGBColorSpace,
  TextureLoader,
  Vector2,
  Vector3,
  type Texture,
  type WebGLRenderer,
} from "three";
import type { QualityTier } from "@/lib/museum/deviceTier";
import { bevelledBox } from "@/lib/museum/geometry";
import { ErrorBoundary } from "@/components/museum/ErrorBoundary";
import { useDisposable } from "@/components/museum/helpers";
import type { BookController, LeafMotion, PageSide } from "@/lib/studio/bookController";
import {
  BOOK,
  COVER_FACE,
  COVER_LEAF,
  HOLE,
  bookBody,
  leafFaces,
  spreadFaces,
  wireHinge,
  wireLoopPositions,
  type BookBody,
  type BookLayout,
} from "@/lib/studio/bookModel";
import { createCurlPoint, deformLeaf, turnAngle, turnShape, type LeafShape, type TurnInput } from "@/lib/studio/pageCurl";
import type { FaceTextureStore } from "@/lib/studio/faceTextures";
import { getBlankTexture } from "@/lib/studio/faceTextures";
import { createContactShadowTexture, createPageEdgeTexture, createPaperTextures, type PaperTextures } from "@/lib/studio/studioTextures";
import { createLeafMaterials, PAPER_COLOUR, type LeafMaterials } from "./pageMaterial";
import { WireBinding } from "./WireBinding";

/**
 * Where the book lies on the desk (world space): turned a quarter turn so the wire runs across the desk, the
 * unturned pages toward the visitor and the turned ones lying beyond the wire.
 */
export const BOOK_PLACEMENT = { position: [0, 0, -0.04] as [number, number, number], rotationY: -Math.PI / 2 };

/** The photographed cover, rectified and cleaned (scripts/prepare-sketchbook-cover.mjs). */
const COVER_IMAGE = "/textures/sketchbook-cover.webp";
/** The cover's card, as the photograph's (sRGB; see CARD in the cover script). Also the plain inside of the cover. */
const COVER_CARD = new Color("#f3f0e8");
const SHEET_PAPER = new Color(PAPER_COLOUR);
/** The card cover bends far less than a sheet of paper as it turns (see TurnInput.stiffness). */
const COVER_STIFFNESS = 0.15;

const W = BOOK.width;
const L = BOOK.length;
const E = BOOK.holeMargin;
/** Leaves drawn at once: the top leaf of each stack, the few in the air, and a peeking corner. */
const LEAF_POOL = 6;
/** Grid of each leaf: finer from the wire to the foot, where it bends. */
const LEAF_SEGMENTS: Record<QualityTier, [number, number]> = { high: [48, 14], low: [32, 9] };
/** Stack tops sit this far under the leaf lying on them, so the two never fight for the same depth. */
const UNDER_LEAF = 0.00003;
const corner = new Vector3();

/**
 * A leaf's flat grid in its own coordinates: x = u (from -holeMargin at its top edge, through the holes at 0, to the
 * foot), y = v (across, along the wire). UVs are those of the face images: s across, t = 1 at the wire end.
 */
function leafGeometry([across, along]: [number, number]): BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const normals: number[] = [];
  const index: number[] = [];
  for (let j = 0; j <= along; j++) {
    for (let i = 0; i <= across; i++) {
      const u = -E + (i / across) * L;
      const v = -W / 2 + (j / along) * W;
      positions.push(u, v, 0);
      uvs.push((v + W / 2) / W, 1 - (u + E) / L);
      normals.push(0, 0, 1);
    }
  }
  const row = across + 1;
  for (let j = 0; j < along; j++) {
    for (let i = 0; i < across; i++) {
      const a = j * row + i;
      index.push(a, a + 1, a + row, a + 1, a + row + 1, a + row);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("normal", new Float32BufferAttribute(normals, 3));
  geometry.setIndex(index);
  return geometry;
}

/**
 * The top of a page block as seen through the holes of the leaf lying on it: paper, with each hole a dark shaft
 * down through the block. Laid on a block's upper face (u across from its top edge, v down its width).
 */
function createStackTopTexture(): CanvasTexture {
  const scale = 4000; // px per metre
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(L * scale);
  canvas.height = Math.round(W * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#e9e3d7";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const hw = (HOLE.depth / 2) * scale;
  const hh = (HOLE.width / 2) * scale;
  const radius = HOLE.radius * scale;
  for (const v of wireLoopPositions()) {
    const cx = E * scale;
    const cy = (v + W / 2) * scale;
    const shaft = ctx.createLinearGradient(cx - hw, 0, cx + hw, 0);
    shaft.addColorStop(0, "#2e2a25");
    shaft.addColorStop(1, "#4a443c");
    ctx.fillStyle = shaft;
    ctx.beginPath();
    ctx.roundRect(cx - hw, cy - hh, hw * 2, hh * 2, radius);
    ctx.fill();
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

interface BookResources {
  paper: PaperTextures;
  leafGeometry: BufferGeometry;
  leaves: LeafMaterials[];
  /** A page block: a unit box from its own origin, with paper edges on its sides and the holes on top. */
  block: BoxGeometry;
  blockMaterials: { unturned: MeshStandardMaterial[]; turned: MeshStandardMaterial[] };
  board: BufferGeometry;
  boardMaterial: MeshStandardMaterial;
  contact: MeshBasicMaterial;
  dispose(): void;
}

function createResources(quality: QualityTier): BookResources {
  const paper = createPaperTextures();
  paper.normal.repeat.set(W / paper.tile, L / paper.tile);
  const blank = getBlankTexture();
  const leaves = Array.from({ length: LEAF_POOL }, () => createLeafMaterials(paper, blank));
  const edgeUnturned = createPageEdgeTexture();
  const edgeTurned = edgeUnturned.clone();
  const top = createStackTopTexture();
  const blockMaterials = (edge: Texture) => {
    const side = new MeshStandardMaterial({ map: edge, color: "#ffffff", roughness: 0.95 });
    const upper = new MeshStandardMaterial({ map: top, color: "#ffffff", roughness: 0.95 });
    // BoxGeometry's groups: +x, -x, +y, -y, +z, -z.
    return [side, side, upper, side, side, side];
  };
  const unturned = blockMaterials(edgeUnturned);
  const turned = blockMaterials(edgeTurned);
  // The back board: thick grey-white card, a little warmer and duller than the cover.
  const board = bevelledBox(L, BOOK.boardThickness, W, 0.0005);
  const boardMaterial = new MeshStandardMaterial({ color: "#e6e1d6", roughness: 0.86 });
  // A soft contact shadow under the book (a multiply decal).
  const contactMap = createContactShadowTexture(256, 256, [
    { x: 0.5, y: 0.5, halfWidth: 0.4, halfHeight: 0.4, rotation: 0, darkness: 0.4, blur: 20 },
  ]);
  const contact = new MeshBasicMaterial({
    map: contactMap,
    blending: MultiplyBlending,
    premultipliedAlpha: true,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  });
  return {
    paper,
    leafGeometry: leafGeometry(LEAF_SEGMENTS[quality]),
    leaves,
    block: new BoxGeometry(1, 1, 1).translate(0.5, 0.5, 0.5),
    blockMaterials: { unturned, turned },
    board,
    boardMaterial,
    contact,
    dispose() {
      paper.dispose();
      leaves.forEach((l) => l.dispose());
      new Set([...unturned, ...turned, boardMaterial, contact]).forEach((m) => m.dispose());
      [edgeUnturned, edgeTurned, top, contactMap].forEach((t) => t.dispose());
      [this.block, board, this.leafGeometry].forEach((g) => g.dispose());
    },
  };
}

/** The shape of leaf `leaf` at `progress` through its turn, hanging on the wire. Writes into `out`. */
function shapeLeaf(body: BookBody, leaf: number, progress: number, motion: LeafMotion, input: TurnInput, out: LeafShape): LeafShape {
  const [x, y] = wireHinge(body, leaf, turnAngle(progress));
  input.progress = progress;
  input.direction = motion.direction;
  input.tilt = motion.tilt;
  input.attachX = x;
  input.attachY = y;
  input.riseUnturned = 0;
  input.riseTurned = 0;
  input.length = L;
  input.width = W;
  input.stiffness = leaf === COVER_LEAF ? COVER_STIFFNESS : 1;
  return turnShape(input, out);
}

/**
 * The artist's wire-o sketchbook, bound along its top edge: the thick back board, the page blocks of unturned
 * sheets (on the board) and turned ones (lying beyond the wire), the black wire through the punched holes, and the
 * leaves that are seen (the top leaf of each block and any in the air, the printed card cover among them), each
 * bent by the page shader. Every value comes from the BookController in one useFrame; nothing here re-renders while
 * pages turn.
 */
export function Sketchbook({
  controller,
  layout,
  store,
  quality,
}: {
  controller: BookController;
  layout: BookLayout;
  store: FaceTextureStore;
  quality: QualityTier;
}) {
  const shadows = quality === "high";
  const leafCount = layout.leafCount;
  const body = useMemo(() => bookBody(leafCount), [leafCount]);
  const r = useDisposable(() => createResources(quality));
  const book = useRef<Group>(null);
  const unturnedBlock = useRef<Mesh>(null);
  const turnedBlock = useRef<Mesh>(null);
  const contact = useRef<Mesh>(null);
  const leafMeshes = useRef<(Mesh | null)[]>([]);
  const slotIsCover = useRef<(boolean | null)[]>([]);
  const lastSpread = useRef(-1);
  const wasMoving = useRef(true);
  /** Frames left in which every leaf of the pool is drawn (behind the loading screen; see below). */
  const warmFrames = useRef(2);
  const scratch = useRef({ input: {} as TurnInput, shape: {} as LeafShape, point: createCurlPoint() });
  const touchZoneRef = useRef<HTMLElement | null>(null);
  const zoneStyle = useRef("");

  useBookPointer(controller, body, book, touchZoneRef);

  useFrame(({ gl, invalidate, camera, size }) => {
    const { input, shape } = scratch.current;
    store.beginFrame();
    const leaves = controller.leaves;
    const cover = controller.coverProgress;

    // Which leaves are seen: the top of each stack and any in the air (progress never increases with the index).
    let upperTop = -1;
    let lowerTop = leafCount;
    const flying: number[] = [];
    for (let i = 0; i < leafCount; i++) {
      const leaf = leaves[i];
      const resting = !leaf.moving && !leaf.held;
      if (resting && leaf.progress >= 1) upperTop = i;
      else if (resting && leaf.progress <= 0) {
        lowerTop = i;
        break;
      } else flying.push(i);
    }
    const shapeOf = (i: number, progress: number) => shapeLeaf(body, i, progress, leaves[i], input, shape);

    // A leaf in the air shades the page beneath it (as well as the shadow map, which is softer).
    let lowest = Math.PI;
    let highest = 0;
    for (const i of flying) {
      const angle = turnAngle(leaves[i].progress);
      lowest = Math.min(lowest, angle);
      highest = Math.max(highest, angle);
    }
    const shade = shadows ? 0.6 : 1;
    const occlusion = (angle: number) => {
      const lift = Math.min(1, angle / (Math.PI / 2));
      return [L * Math.max(0, Math.cos(Math.min(angle, Math.PI / 2))) + 0.015, 0.3 * shade * (1 - lift * lift)] as const;
    };

    const shown: [number, number, number][] = [];
    if (upperTop >= 0) shown.push([upperTop, 1, flying.length ? occlusion(Math.PI - highest)[1] : 0]);
    for (const i of flying) shown.push([i, leaves[i].progress, 0]);
    if (lowerTop < leafCount) shown.push([lowerTop, 0, flying.length ? occlusion(lowest)[1] : 0]);

    // In a riffle (several leaves in the air) only the spread being opened loads its pages; the leaves flying past
    // show what is already on the GPU, so a long jump never queues uploads for pages that are gone in a moment.
    const riffling = flying.length > 1;
    const destination = spreadFaces(controller.spread);
    const loads = (face: number) => !riffling || face === destination.upper || face === destination.lower;

    // The first frames (behind the loading screen) draw every leaf of the pool, in the main pass and the shadow map,
    // so the first riffle, which is the first time more than three leaves are seen, has nothing left to set up.
    if (warmFrames.current > 0) {
      warmFrames.current--;
      if (shadows) gl.shadowMap.needsUpdate = true;
      while (shown.length < LEAF_POOL) shown.push([lowerTop < leafCount ? lowerTop : 0, 0, 0]);
    }

    leafMeshes.current.forEach((mesh, slot) => {
      if (!mesh) return;
      const entry = shown[slot];
      mesh.visible = entry !== undefined;
      if (!entry) return;
      const [i, progress, occluded] = entry;
      const s = shapeOf(i, progress);
      const leaf = r.leaves[slot];
      const u = leaf.uniforms;
      u.uLeafA.value.set(s.attachX, s.attachY, s.spineAngle, s.pageAngle);
      u.uLeafB.value.set(s.gutterLength, s.foldU, s.foldSlope, s.curlAngle);
      u.uCurlLength.value = s.curlLength;
      const { front, back } = leafFaces(i);
      const recto = store.get(front, loads(front));
      const verso = store.get(back, loads(back));
      u.uFrontMap.value = recto.texture;
      u.uBackMap.value = verso.texture;
      u.uFrontRect.value.set(recto.rect.x, recto.rect.y, recto.rect.width, recto.rect.height);
      u.uBackRect.value.set(verso.rect.x, verso.rect.y, verso.rect.width, verso.rect.height);
      u.uBlend.value.set(recto.blend, verso.blend);
      const edge = i === upperTop ? occlusion(Math.PI - highest)[0] : occlusion(lowest)[0];
      u.uShade.value.set(0.14, 0.005, edge, occluded);
      // The cover is smooth printed card with rounded corners; the sheets are toothy paper with a tear-off line.
      const isCover = i === COVER_LEAF;
      if (slotIsCover.current[slot] !== isCover) {
        slotIsCover.current[slot] = isCover;
        leaf.material.color.copy(isCover ? COVER_CARD : SHEET_PAPER);
        leaf.material.roughness = isCover ? 0.62 : 0.92;
        leaf.material.normalScale.setScalar(isCover ? 0.08 : 0.25);
        u.uOutline.value.w = isCover ? BOOK.coverCornerRadius : 0.0004;
        u.uPerforation.value.y = isCover ? 0 : 0.3;
      }
    });

    // Page blocks under the top leaves, up to just beneath each.
    const unturned = unturnedBlock.current;
    if (unturned) {
      const below = leafCount - lowerTop - 1;
      unturned.visible = lowerTop < leafCount && below > 0;
      if (unturned.visible) {
        const height = body.unturnedTop[lowerTop] - UNDER_LEAF - BOOK.boardThickness;
        unturned.position.set(body.edgeX, BOOK.boardThickness, -W / 2);
        unturned.scale.set(L, height, W);
        r.blockMaterials.unturned[0].map!.repeat.set(1, below / 32);
      }
    }
    const turned = turnedBlock.current;
    if (turned) {
      turned.visible = upperTop > 0;
      if (turned.visible) {
        // Turned half a turn about the vertical, so its holes (and paper edges) face the wire too.
        turned.position.set(-body.edgeX, 0, W / 2);
        turned.scale.set(L, body.turnedTop[upperTop] - UNDER_LEAF, W);
        r.blockMaterials.turned[0].map!.repeat.set(1, upperTop / 32);
      }
    }

    if (contact.current) {
      // Under the closed book, spreading beyond the wire as the cover opens.
      const left = body.edgeX - (body.edgeX + body.footX) * Math.min(1, cover);
      const right = body.footX;
      contact.current.position.set((left + right) / 2, 0.0003, 0);
      contact.current.scale.set((right - left) * 1.22, W * 1.24, 1);
    }

    // Load the faces around the open spread ahead of need, and free the rest.
    if (controller.spread !== lastSpread.current) {
      lastSpread.current = controller.spread;
      const from = Math.max(0, 2 * (controller.spread - 1));
      const faces = Array.from({ length: 8 }, (_, k) => from + k);
      store.prepare(faces);
      store.trim(new Set(faces));
    }

    // A page still waiting for its texture is filled in on the next frame.
    if (store.hasDeferred) invalidate();

    // The shadow map is drawn only when something casting a shadow has moved (and once more as it comes to rest).
    const moving = flying.length > 0;
    if (shadows && (moving || wasMoving.current)) gl.shadowMap.needsUpdate = true;
    wasMoving.current = moving;

    // Touch input: the area over the book takes drags (turning pages); elsewhere a swipe still scrolls the page.
    const zone = touchZoneRef.current;
    const group = book.current;
    if (zone && group) {
      let style = "display:none";
      if (controller.phase === "open") {
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const x of [-body.footX, body.footX]) {
          for (const z of [-W / 2, W / 2]) {
            for (const y of [0, body.total]) {
              const p = corner.set(x, y, z);
              group.localToWorld(p).project(camera);
              const sx = ((p.x + 1) / 2) * size.width;
              const sy = ((1 - p.y) / 2) * size.height;
              minX = Math.min(minX, sx);
              maxX = Math.max(maxX, sx);
              minY = Math.min(minY, sy);
              maxY = Math.max(maxY, sy);
            }
          }
        }
        const pad = 12;
        const left = Math.max(0, Math.floor(minX - pad));
        const top = Math.max(0, Math.floor(minY - pad));
        const width = Math.max(0, Math.min(size.width, Math.ceil(maxX + pad)) - left);
        const height = Math.max(0, Math.min(size.height, Math.ceil(maxY + pad)) - top);
        style = `left:${left}px;top:${top}px;width:${width}px;height:${height}px`;
      }
      if (style !== zoneStyle.current) {
        zoneStyle.current = style;
        zone.style.cssText = style;
      }
    }
  });

  return (
    <group ref={book} position={BOOK_PLACEMENT.position} rotation={[0, BOOK_PLACEMENT.rotationY, 0]}>
      <mesh ref={contact} material={r.contact} rotation={[-Math.PI / 2, 0, 0]} renderOrder={-1}>
        <planeGeometry args={[1, 1]} />
      </mesh>
      <mesh
        geometry={r.board}
        material={r.boardMaterial}
        position={[body.edgeX + L / 2, BOOK.boardThickness / 2, 0]}
        castShadow={shadows}
        receiveShadow={shadows}
      />
      <mesh ref={unturnedBlock} geometry={r.block} material={r.blockMaterials.unturned} castShadow={shadows} receiveShadow={shadows} />
      <mesh
        ref={turnedBlock}
        geometry={r.block}
        material={r.blockMaterials.turned}
        rotation={[0, Math.PI, 0]}
        castShadow={shadows}
        receiveShadow={shadows}
      />
      <WireBinding body={body} quality={quality} shadows={shadows} />
      {r.leaves.map((leaf, slot) => (
        <mesh
          key={slot}
          ref={(mesh) => {
            leafMeshes.current[slot] = mesh;
            if (mesh) mesh.customDepthMaterial = leaf.depth;
          }}
          geometry={r.leafGeometry}
          material={leaf.material}
          frustumCulled={false}
          castShadow={shadows}
          receiveShadow={shadows}
        />
      ))}
      <ErrorBoundary fallback={null} onError={(error) => console.warn("[ARVISTA] Sketchbook cover image unavailable:", error.message)}>
        <Suspense fallback={null}>
          <CoverImage store={store} />
        </Suspense>
      </ErrorBoundary>
    </group>
  );
}

/** Loads the photographed cover and gives it to the store for the cover's face (bare card until it arrives). */
function CoverImage({ store }: { store: FaceTextureStore }) {
  const texture = useLoader(TextureLoader, COVER_IMAGE);
  const gl = useThree((s) => s.gl);
  useEffect(() => showCover(texture, gl, store), [gl, store, texture]);
  return null;
}

function showCover(texture: Texture, gl: WebGLRenderer, store: FaceTextureStore): void {
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = Math.min(8, gl.capabilities.getMaxAnisotropy());
  texture.needsUpdate = true;
  // Uploaded now, behind the loading screen, rather than in the first frame that shows the cover.
  gl.initTexture(texture);
  store.provide(COVER_FACE, texture);
}

/** Pixels a press must travel before it becomes a drag rather than a tap. */
const DRAG_THRESHOLD = 6;
/** Near this distance (m) from a page's lower corners, the corner lifts under the mouse. */
const CORNER_ZONE = 0.03;
const PROGRESS_SAMPLES = 40;

/**
 * Pointer and touch input over the book: a tap on the current page turns it over the wire and a tap on the turned
 * page above brings it back; dragging a page (best by a lower corner) turns it under the finger and lets go with a
 * spring; the mouse lifts a corner slightly when it comes near one. Listens on the element marked
 * data-book-input (the canvas's container) so that the touch area over the book (data-book-touch, which takes
 * vertical drags from the browser) and the canvas both reach it.
 */
function useBookPointer(controller: BookController, body: BookBody, book: RefObject<Group | null>, touchZoneRef: RefObject<HTMLElement | null>) {
  const get = useThree((s) => s.get);
  useEffect(() => {
    const canvas = get().gl.domElement;
    const target = canvas.closest<HTMLElement>("[data-book-input]") ?? canvas;
    touchZoneRef.current = target.querySelector<HTMLElement>("[data-book-touch]");
    const raycaster = new Raycaster();
    // Halfway up the closed book: between the stack tops, which differ by millimetres.
    const plane = new Plane(new Vector3(0, 1, 0), -body.total / 2);
    const hit = new Vector3();
    const ndc = new Vector2();
    const point = createCurlPoint();
    const input = {} as TurnInput;
    const shape = {} as LeafShape;

    /** Where the pointer meets the book, in book space. */
    const locate = (event: PointerEvent): Vector3 | null => {
      const group = book.current;
      if (!group) return null;
      const rect = canvas.getBoundingClientRect();
      ndc.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(ndc, get().camera);
      const p = raycaster.ray.intersectPlane(plane, hit);
      return p ? group.worldToLocal(p) : null;
    };
    const onPage = (p: Vector3 | null): { side: PageSide; u: number; v: number } | null => {
      if (!p) return null;
      const v = -p.z;
      const u = Math.abs(p.x) - body.holeX;
      if (Math.abs(v) > W / 2 + 0.006 || u > L - E + 0.01 || u < 0.004) return null;
      return { side: p.x >= 0 ? "lower" : "upper", u: Math.min(u, L - E), v: Math.max(-W / 2, Math.min(W / 2, v)) };
    };
    /** -1 and 1 held at the lower corners, 0 at the middle of the foot: corners tilt the fold. */
    const tiltAt = (v: number) => {
      const t = Math.min(1, Math.max(0, (Math.abs(v) / (W / 2) - 0.3) / 0.65));
      return Math.sign(v) * t * t * (3 - 2 * t);
    };

    let press: {
      id: number;
      x: number;
      y: number;
      at: { side: PageSide; u: number; v: number };
      dragging: boolean;
      samples: Float32Array | null;
    } | null = null;

    /** x of the held point at evenly spaced progress through the turn, for following the pointer. */
    const sampleTurn = (leaf: number, u: number, v: number): Float32Array => {
      const samples = new Float32Array(PROGRESS_SAMPLES + 1);
      for (let k = 0; k <= PROGRESS_SAMPLES; k++) {
        samples[k] = deformLeaf(u, v, shapeLeaf(body, leaf, k / PROGRESS_SAMPLES, controller.leaves[leaf], input, shape), point).x;
      }
      return samples;
    };
    /** The progress at which the held point is nearest the pointer's x. */
    const progressAt = (samples: Float32Array, x: number): number => {
      let best = 0;
      let bestDistance = Infinity;
      for (let k = 0; k < samples.length - 1; k++) {
        const a = samples[k];
        const b = samples[k + 1];
        const t = a === b ? 0 : Math.min(1, Math.max(0, (x - a) / (b - a)));
        const distance = Math.abs(a + (b - a) * t - x);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = (k + t) / PROGRESS_SAMPLES;
        }
      }
      return best;
    };

    const setCursor = (cursor: string) => {
      if (target.style.cursor !== cursor) target.style.cursor = cursor;
    };

    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 || controller.phase !== "open") return;
      const at = onPage(locate(event));
      if (!at) return;
      press = { id: event.pointerId, x: event.clientX, y: event.clientY, at, dragging: false, samples: null };
    };

    const onMove = (event: PointerEvent) => {
      if (press && event.pointerId === press.id) {
        if (!press.dragging) {
          if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < DRAG_THRESHOLD) return;
          const leaf = controller.beginDrag(press.at.side, tiltAt(press.at.v), event.timeStamp);
          if (leaf === null) {
            press = null;
            return;
          }
          press.dragging = true;
          press.samples = sampleTurn(leaf, press.at.u, press.at.v);
          target.setPointerCapture(event.pointerId);
          setCursor("grabbing");
        }
        const p = locate(event);
        if (p && press.samples) controller.dragTo(progressAt(press.samples, p.x), event.timeStamp);
        return;
      }
      if (event.pointerType !== "mouse" || controller.phase !== "open") return;
      const at = onPage(locate(event));
      if (!at || !controller.canTurn(at.side)) {
        controller.endPeek();
        setCursor("");
        return;
      }
      setCursor("grab");
      if (L - E - at.u < CORNER_ZONE && W / 2 - Math.abs(at.v) < CORNER_ZONE) controller.peek(at.side, Math.sign(at.v));
      else controller.endPeek();
    };

    const onUp = (event: PointerEvent) => {
      if (!press || event.pointerId !== press.id) return;
      if (press.dragging) {
        controller.endDrag();
        setCursor("grab");
      } else if (press.at.side === "lower") controller.next();
      else controller.previous();
      press = null;
    };

    const onCancel = (event: PointerEvent) => {
      if (!press || event.pointerId !== press.id) return;
      if (press.dragging) controller.cancelDrag();
      press = null;
    };

    const onLeave = (event: PointerEvent) => {
      if (event.target !== target) return;
      if (!press) {
        controller.endPeek();
        setCursor("");
      }
    };

    target.addEventListener("pointerdown", onDown);
    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", onUp);
    target.addEventListener("pointercancel", onCancel);
    target.addEventListener("pointerleave", onLeave);
    return () => {
      target.removeEventListener("pointerdown", onDown);
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", onUp);
      target.removeEventListener("pointercancel", onCancel);
      target.removeEventListener("pointerleave", onLeave);
      target.style.cursor = "";
      if (touchZoneRef.current) touchZoneRef.current.style.cssText = "display:none";
      touchZoneRef.current = null;
      controller.cancelDrag();
    };
  }, [book, body, controller, get, touchZoneRef]);
}
