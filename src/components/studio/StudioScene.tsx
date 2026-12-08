"use client";

import { useEffect, useState } from "react";
import { flushSync, useFrame, useLoader, useThree } from "@react-three/fiber";
import { Environment, Lightformer } from "@react-three/drei";
import {
  AdditiveBlending,
  Color,
  DirectionalLight,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NoColorSpace,
  Object3D,
  RepeatWrapping,
  SRGBColorSpace,
  TextureLoader,
  type Texture,
} from "three";
import type { QualityTier } from "@/lib/museum/deviceTier";
import { bevelledBox } from "@/lib/museum/geometry";
import { useDisposable } from "@/components/museum/helpers";
import type { BookController } from "@/lib/studio/bookController";
import type { BookLayout } from "@/lib/studio/bookModel";
import type { SketchbookEntry } from "@/lib/studio/entries";
import { FaceTextureStore } from "@/lib/studio/faceTextures";
import { createPaperTextures, createWindowLightTexture } from "@/lib/studio/studioTextures";
import { Sketchbook } from "./Sketchbook";
import { DeskProps } from "./DeskProps";
import { StudioCamera, type SafeArea } from "./StudioCamera";

/** The walnut maps the gallery's doors and frames use (already in the browser's cache after a visit there). */
const WALNUT = ["/textures/walnut-color.webp", "/textures/walnut-normal.webp", "/textures/walnut-roughness.webp"];

const DESK = { width: 1.7, depth: 1.05, thickness: 0.045, centreZ: -0.04 } as const;
const WALL_Z = DESK.centreZ - DESK.depth / 2 - 0.01;
/** Daylight from a window to the left of the desk, a little behind it. */
const SUN = { position: [-1.35, 1.45, -0.42] as const, target: [0.05, 0, 0] as const };

export interface StudioSceneProps {
  controller: BookController;
  layout: BookLayout;
  entries: readonly SketchbookEntry[];
  quality: QualityTier;
  drawTestPattern?: (index: number) => HTMLCanvasElement;
  safeArea: { current: SafeArea };
}

/**
 * The artist's studio: a walnut desk against a plaster wall, lit by daylight from a window to the left (one
 * directional light, with a shadow map on the high tier) and a soft image-based fill drawn once from a few light
 * panels (no HDR download), with the sketchbook and a few drawing tools on the desk.
 */
export function StudioScene({ controller, layout, entries, quality, drawTestPattern, safeArea }: StudioSceneProps) {
  const gl = useThree((s) => s.gl);
  const invalidate = useThree((s) => s.invalidate);
  const restorations = useContextRestorations();
  const shadows = quality === "high";
  const paper = useDisposable(() => {
    const textures = createPaperTextures();
    // The torn-out sheet on the desk (see DeskProps).
    textures.normal.repeat.set(0.105 / textures.tile, 0.1246 / textures.tile);
    return textures;
  });
  const store = useDisposable(
    () =>
      new FaceTextureStore({
        layout,
        entries,
        small: quality === "low",
        drawTestPattern,
        onChange: () => invalidate(),
        isBusy: () => controller.isTurning() || controller.cameraProgress < 1,
      }),
  );
  useEffect(() => store.attach(gl), [gl, store]);

  return (
    <>
      <color attach="background" args={["#cfc5b6"]} />
      <Environment key={restorations} resolution={64} frames={1} environmentIntensity={0.5}>
        {/* The window: a tall, bright panel to the left. */}
        <Lightformer form="rect" intensity={3.2} color="#fff6ea" scale={[1.6, 1.4, 1]} position={[-3, 1.4, -0.4]} rotation={[0, Math.PI / 2, 0]} />
        {/* Ceiling and the room behind the visitor. */}
        <Lightformer form="rect" intensity={0.9} color="#f4ede2" scale={[6, 6, 1]} position={[0, 3, 0]} rotation={[Math.PI / 2, 0, 0]} />
        <Lightformer form="rect" intensity={0.45} color="#e8dccb" scale={[6, 3, 1]} position={[0, 1, 3]} />
        {/* Warm light bounced from the desk. */}
        <Lightformer form="rect" intensity={0.35} color="#b98f6a" scale={[6, 6, 1]} position={[0, -2, 0]} rotation={[-Math.PI / 2, 0, 0]} />
      </Environment>
      <hemisphereLight args={["#f3eee6", "#6e5644", 0.45]} />
      <WindowLight shadows={shadows} />

      <Room />
      <Desk shadows={shadows} />
      <DeskProps shadows={shadows} paperNormal={paper.normal} />
      <Sketchbook controller={controller} layout={layout} store={store} quality={quality} />
      <StudioCamera controller={controller} leafCount={layout.leafCount} safeArea={safeArea} />
      <BookDriver controller={controller} />
    </>
  );
}

function WindowLight({ shadows }: { shadows: boolean }) {
  const r = useDisposable(() => {
    const target = new Object3D();
    target.position.set(...SUN.target);
    const light = new DirectionalLight("#fff7ee", 2.7);
    light.position.set(...SUN.position);
    light.target = target;
    light.castShadow = shadows;
    if (shadows) {
      light.shadow.mapSize.set(1024, 1024);
      const camera = light.shadow.camera;
      camera.left = -0.62;
      camera.right = 0.62;
      camera.top = 0.5;
      camera.bottom = -0.5;
      camera.near = 0.6;
      camera.far = 3.6;
      camera.updateProjectionMatrix();
      light.shadow.bias = -0.0002;
      light.shadow.normalBias = 0.0012;
      light.shadow.radius = 4;
    }
    return { light, target, dispose: () => light.dispose() };
  });
  return (
    <>
      <primitive object={r.target} />
      <primitive object={r.light} />
    </>
  );
}

/** The wall behind the desk with the window's light on it, and the floor far below. */
function Room() {
  const r = useDisposable(() => {
    const wall = new MeshStandardMaterial({ color: "#e4dccd", roughness: 0.96 });
    const floor = new MeshStandardMaterial({ color: "#4d3f34", roughness: 0.9 });
    const lightMap = createWindowLightTexture();
    const patch = new MeshBasicMaterial({ map: lightMap, blending: AdditiveBlending, transparent: true, depthWrite: false, opacity: 0.5, toneMapped: false });
    return {
      wall,
      floor,
      patch,
      dispose() {
        [wall, floor, patch].forEach((m) => m.dispose());
        lightMap.dispose();
      },
    };
  });
  return (
    <group>
      <mesh material={r.wall} position={[0, 0.4, WALL_Z]} receiveShadow>
        <planeGeometry args={[5, 2.6]} />
      </mesh>
      <mesh material={r.patch} position={[0.2, 0.42, WALL_Z + 0.002]}>
        <planeGeometry args={[1.5, 0.75]} />
      </mesh>
      <mesh material={r.floor} position={[0, -0.76, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[6, 6]} />
      </mesh>
    </group>
  );
}

/** Tiled copy of a loaded map, every `metres` on metric UVs (as the museum's walnut). */
function tiled(source: Texture, metres: number, colour: boolean): Texture {
  const t = source.clone();
  t.wrapS = RepeatWrapping;
  t.wrapT = RepeatWrapping;
  t.colorSpace = colour ? SRGBColorSpace : NoColorSpace;
  t.anisotropy = 8;
  t.repeat.set(1 / metres, 1 / metres);
  t.needsUpdate = true;
  return t;
}

/** An oiled walnut desk top, its grain running along its length. */
function Desk({ shadows }: { shadows: boolean }) {
  const [colour, normal, roughness] = useLoader(TextureLoader, WALNUT);
  const r = useDisposable(() => {
    const maps = [tiled(colour, 0.8, true), tiled(normal, 0.8, false), tiled(roughness, 0.8, false)];
    const material = new MeshStandardMaterial({
      map: maps[0],
      normalMap: maps[1],
      roughnessMap: maps[2],
      // Lifted slightly: the desk is lit by daylight, not the gallery's lamps.
      color: new Color().setRGB(1.25, 1.18, 1.1),
    });
    const geometry = bevelledBox(DESK.width, DESK.thickness, DESK.depth, 0.006);
    return {
      material,
      geometry,
      dispose() {
        material.dispose();
        geometry.dispose();
        maps.forEach((m) => m.dispose());
      },
    };
  });
  return <mesh geometry={r.geometry} material={r.material} position={[0, -DESK.thickness / 2, DESK.centreZ]} receiveShadow={shadows} />;
}

/** Steps the book's motion before each frame and keeps frames coming while anything moves (the canvas renders on demand). */
function BookDriver({ controller }: { controller: BookController }) {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => controller.subscribe(() => invalidate()), [controller, invalidate]);
  useFrame((state, delta) => {
    if (controller.step(delta)) state.invalidate();
  }, -1);
  return null;
}

/**
 * Counts WebGL context restorations, as the museum does: the environment is drawn only once, so it is mounted
 * afresh (and drawn again) after a restore, and the shadow map is asked for again.
 */
function useContextRestorations(): number {
  const gl = useThree((s) => s.gl);
  const invalidate = useThree((s) => s.invalidate);
  const [restorations, setRestorations] = useState(0);
  useEffect(() => {
    const canvas = gl.domElement;
    const onRestored = () => {
      flushSync(() => setRestorations((n) => n + 1));
      gl.shadowMap.needsUpdate = true;
      invalidate();
    };
    canvas.addEventListener("webglcontextrestored", onRestored);
    return () => canvas.removeEventListener("webglcontextrestored", onRestored);
  }, [gl, invalidate]);
  return restorations;
}
