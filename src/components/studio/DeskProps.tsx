"use client";

import {
  BufferGeometry,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  MeshBasicMaterial,
  MeshStandardMaterial,
  MultiplyBlending,
  PlaneGeometry,
  Vector2,
  type Texture,
} from "three";
import { bevelledBox } from "@/lib/museum/geometry";
import { useDisposable } from "@/components/museum/helpers";
import { createContactShadowTexture, type ShadowShape } from "@/lib/studio/studioTextures";
import { PAPER_COLOUR } from "./pageMaterial";

/**
 * The few things on the desk besides the sketchbook: three graphite pencils, a vinyl eraser, a brass sharpener
 * with two shavings, and a sheet torn from the sketchbook at its perforation. Their soft contact shadows are baked into one
 * multiply decal (the window light's shadow map adds their directional shadows on the high tier).
 */

const PENCIL = { length: 0.175, radius: 0.0037, cone: 0.021, tip: 0.0045 } as const;
/** Height of a hexagonal pencil's axis when it lies on a flat face. */
const PENCIL_AXIS_Y = PENCIL.radius * Math.cos(Math.PI / 6);

interface PencilSpec {
  x: number;
  z: number;
  /** Direction of the point, radians about the vertical (0 = toward +x). */
  angle: number;
  lacquer: string;
  /** Length of the pencil after sharpening, as a share of a new one. */
  worn: number;
}

// Around the sketchbook, which lies across x = ±0.053 and, open, from z = -0.19 to 0.11 (see BOOK_PLACEMENT).
const PENCILS: PencilSpec[] = [
  { x: 0.17, z: -0.115, angle: -0.2, lacquer: "#2e4a3b", worn: 1 },
  { x: 0.185, z: -0.083, angle: -0.12, lacquer: "#1d1d1f", worn: 0.82 },
  { x: 0.235, z: 0.035, angle: 2.62, lacquer: "#c79a68", worn: 0.64 },
];
const ERASER = { x: -0.135, z: 0.08, angle: 0.38, size: [0.044, 0.011, 0.021] as const };
const SHARPENER = { x: -0.15, z: -0.12, angle: -0.5, size: [0.026, 0.012, 0.017] as const };
const SHAVINGS = [
  { x: -0.12, z: -0.092, angle: 0.4, radius: 0.0085 },
  { x: -0.136, z: -0.077, angle: 2.2, radius: 0.0072 },
];
/** A sheet torn from the sketchbook: A6 across, cut short at the tear-off perforation. */
const SHEET = { x: 0.245, z: 0.02, angle: -0.32, width: 0.105, length: 0.1246 } as const;

/** Area of the desk covered by the contact-shadow decal: x from -0.8 to 0.8, z from -0.55 to 0.5. */
const DECAL = { x: 0, z: -0.025, width: 1.6, depth: 1.05 } as const;
const toDecal = (x: number, z: number) => ({ x: (x - DECAL.x) / DECAL.width + 0.5, y: 0.5 - (z - DECAL.z) / DECAL.depth });

function shadowShapes(): ShadowShape[] {
  const shapes: ShadowShape[] = [];
  for (const p of PENCILS) {
    const length = PENCIL.length * p.worn;
    const centre = toDecal(p.x, p.z);
    shapes.push({ ...centre, halfWidth: length / 2 / DECAL.width, halfHeight: 0.004 / DECAL.depth, rotation: p.angle, darkness: 0.5, blur: 5 });
  }
  shapes.push({ ...toDecal(ERASER.x, ERASER.z), halfWidth: 0.022 / DECAL.width, halfHeight: 0.0105 / DECAL.depth, rotation: ERASER.angle, darkness: 0.5, blur: 7 });
  shapes.push({ ...toDecal(SHARPENER.x, SHARPENER.z), halfWidth: 0.013 / DECAL.width, halfHeight: 0.0085 / DECAL.depth, rotation: SHARPENER.angle, darkness: 0.5, blur: 7 });
  shapes.push({ ...toDecal(SHEET.x, SHEET.z), halfWidth: SHEET.width / 2 / DECAL.width, halfHeight: SHEET.length / 2 / DECAL.depth, rotation: SHEET.angle, darkness: 0.12, blur: 6 });
  return shapes;
}

/** A sharpened hexagonal pencil, its point toward +x, lying on a flat face with its axis at y = 0. */
function pencilGeometries(worn: number) {
  const body = PENCIL.length * worn - PENCIL.cone;
  const shaft = new CylinderGeometry(PENCIL.radius, PENCIL.radius, body, 6, 1);
  // Laid along x, the hexagon rests on a flat face (its corners are at 0°, 60°, … about the axis).
  shaft.rotateZ(-Math.PI / 2).translate(-PENCIL.cone / 2, 0, 0);
  const wood = new CylinderGeometry(PENCIL.tip * 0.42, PENCIL.radius * 0.98, PENCIL.cone - PENCIL.tip, 12, 1);
  wood.rotateZ(-Math.PI / 2).translate((body - PENCIL.cone) / 2 + (PENCIL.cone - PENCIL.tip) / 2 + 0.0002, 0, 0);
  const graphite = new CylinderGeometry(0.0002, PENCIL.tip * 0.42, PENCIL.tip, 10, 1);
  graphite.rotateZ(-Math.PI / 2).translate((body - PENCIL.cone) / 2 + PENCIL.cone - PENCIL.tip / 2, 0, 0);
  return { shaft, wood, graphite };
}

/** A pencil shaving: a ruffled fan of cedar with a rim of lacquer. */
function shavingGeometry(radius: number): BufferGeometry {
  const g = new CircleGeometry(radius, 22, 0, Math.PI * 1.45);
  const position = g.getAttribute("position");
  const colours: number[] = [];
  const wood = new Color("#d6ad83");
  const lacquer = new Color("#2e4a3b");
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const r = Math.hypot(x, y) / radius;
    const a = Math.atan2(y, x);
    position.setZ(i, r * (0.0011 + 0.0009 * Math.sin(a * 7)));
    const c = r > 0.8 ? lacquer : wood;
    colours.push(c.r, c.g, c.b);
  }
  g.setAttribute("color", new Float32BufferAttribute(colours, 3));
  g.rotateX(-Math.PI / 2);
  g.computeVertexNormals();
  return g;
}

/** A loose sheet whose far corner lifts a few millimetres off the desk. */
function sheetGeometry(): PlaneGeometry {
  const g = new PlaneGeometry(SHEET.width, SHEET.length, 10, 12);
  const position = g.getAttribute("position");
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i) / (SHEET.width / 2);
    const y = position.getY(i) / (SHEET.length / 2);
    const lift = Math.max(0, x * 0.5 + y * 0.5) ** 3;
    position.setZ(i, 0.003 * lift);
  }
  g.rotateX(-Math.PI / 2);
  g.computeVertexNormals();
  return g;
}

export function DeskProps({ shadows, paperNormal }: { shadows: boolean; paperNormal: Texture }) {
  const r = useDisposable(() => {
    const pencils = PENCILS.map((p) => ({
      spec: p,
      geometry: pencilGeometries(p.worn),
      lacquer: new MeshStandardMaterial({ color: p.lacquer, roughness: p.lacquer === "#c79a68" ? 0.6 : 0.32 }),
    }));
    const wood = new MeshStandardMaterial({ color: "#d9b183", roughness: 0.75 });
    const graphite = new MeshStandardMaterial({ color: "#2b2b2e", roughness: 0.38, metalness: 0.35 });
    const eraser = new MeshStandardMaterial({ color: "#f1efe9", roughness: 0.6 });
    const brass = new MeshStandardMaterial({ color: "#b38d4c", roughness: 0.35, metalness: 0.85 });
    const shaving = new MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: DoubleSide });
    const sheetMaterial = new MeshStandardMaterial({
      color: PAPER_COLOUR,
      roughness: 0.92,
      normalMap: paperNormal,
      normalScale: new Vector2(0.3, 0.3),
      side: DoubleSide,
    });
    const eraserGeometry = bevelledBox(...ERASER.size, 0.0025);
    const sharpenerGeometry = bevelledBox(...SHARPENER.size, 0.0012);
    const shavings = SHAVINGS.map((s) => shavingGeometry(s.radius));
    const sheet = sheetGeometry();
    const decalMap = createContactShadowTexture(1024, Math.round((1024 * DECAL.depth) / DECAL.width), shadowShapes());
    const decal = new MeshBasicMaterial({
      map: decalMap,
      blending: MultiplyBlending,
      premultipliedAlpha: true,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    });
    const materials = [wood, graphite, eraser, brass, shaving, sheetMaterial, decal, ...pencils.map((p) => p.lacquer)];
    const geometries = [eraserGeometry, sharpenerGeometry, sheet, ...shavings, ...pencils.flatMap((p) => Object.values(p.geometry))];
    return {
      pencils,
      wood,
      graphite,
      eraser,
      brass,
      shaving,
      sheetMaterial,
      eraserGeometry,
      sharpenerGeometry,
      shavings,
      sheet,
      decal,
      dispose() {
        materials.forEach((m) => m.dispose());
        geometries.forEach((g) => g.dispose());
        decalMap.dispose();
      },
    };
  });

  return (
    <group>
      <mesh material={r.decal} position={[DECAL.x, 0.00025, DECAL.z]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={-1}>
        <planeGeometry args={[DECAL.width, DECAL.depth]} />
      </mesh>
      <mesh geometry={r.sheet} material={r.sheetMaterial} position={[SHEET.x, 0.0004, SHEET.z]} rotation={[0, SHEET.angle, 0]} receiveShadow={shadows} />
      {r.pencils.map(({ spec, geometry, lacquer }) => (
        <group key={spec.lacquer} position={[spec.x, PENCIL_AXIS_Y + (spec.z > 0 ? 0.0006 : 0), spec.z]} rotation={[0, spec.angle, 0]}>
          <mesh geometry={geometry.shaft} material={lacquer} castShadow={shadows} receiveShadow={shadows} />
          <mesh geometry={geometry.wood} material={r.wood} castShadow={shadows} />
          <mesh geometry={geometry.graphite} material={r.graphite} />
        </group>
      ))}
      <mesh geometry={r.eraserGeometry} material={r.eraser} position={[ERASER.x, ERASER.size[1] / 2, ERASER.z]} rotation={[0, ERASER.angle, 0]} castShadow={shadows} receiveShadow={shadows} />
      <mesh geometry={r.sharpenerGeometry} material={r.brass} position={[SHARPENER.x, SHARPENER.size[1] / 2, SHARPENER.z]} rotation={[0, SHARPENER.angle, 0]} castShadow={shadows} />
      {SHAVINGS.map((s, i) => (
        <mesh key={i} geometry={r.shavings[i]} material={r.shaving} position={[s.x, 0.0003, s.z]} rotation={[0, s.angle, 0]} />
      ))}
    </group>
  );
}
