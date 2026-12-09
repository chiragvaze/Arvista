"use client";

import { Suspense, memo, useCallback, useEffect, useState } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import {
  BackSide,
  DoubleSide,
  FrontSide,
  Group,
  Mesh,
  MeshDepthMaterial,
  NeutralToneMapping,
  type Material,
  type Scene,
  type Side,
  type Texture,
} from "three";
import type { QualityTier } from "@/lib/museum/deviceTier";
import { ErrorBoundary } from "@/components/museum/ErrorBoundary";
import { PMREMWarmup, ReadySignal, nextTextureToUpload, programsCompiled } from "@/components/three/renderHelpers";
import type { BookController } from "@/lib/studio/bookController";
import type { BookLayout } from "@/lib/studio/bookModel";
import type { SketchbookEntry } from "@/lib/studio/entries";
import { StudioScene } from "./StudioScene";
import type { SafeArea } from "./StudioCamera";

export interface StudioCanvasProps {
  controller: BookController;
  layout: BookLayout;
  entries: readonly SketchbookEntry[];
  quality: QualityTier;
  drawTestPattern?: (index: number) => HTMLCanvasElement;
  safeArea: { current: SafeArea };
  onReady: () => void;
  onError: (error: Error) => void;
}

const CONTEXT_RESTORE_GRACE_MS = 2500;

/** The same pixel-ratio caps as the museum: the studio is lighter, so it never needs less. */
const DPR_RANGE: Record<QualityTier, [number, number]> = {
  high: [1, 1.75],
  low: [1, 1.4],
};

/**
 * WebGL canvas for the studio, loaded only on /studio. Like the museum's canvas it renders on demand (an idle
 * studio costs nothing), compiles every shader behind the loading screen before the first frame, and reports a
 * lost context or failure so the page can show the drawings without 3D. Unlike the museum it always draws at full
 * resolution: the scene is light (30 to 40 draw calls; page turns run at the display's rate on an Intel UHD 620),
 * and changing the drawing buffer's size when the camera starts moving stalled that frame for 100–200 ms there. Tone mapping is the neutral (Khronos PBR Neutral) curve, which keeps paper and
 * graphite close to their true tones.
 */
function StudioCanvas({ controller, layout, entries, quality, drawTestPattern, safeArea, onReady, onError }: StudioCanvasProps) {
  const [compiled, setCompiled] = useState(false);
  const onCompiled = useCallback(() => setCompiled(true), []);

  return (
    <ErrorBoundary fallback={null} onError={onError}>
      <Canvas
        frameloop={compiled ? "demand" : "never"}
        dpr={DPR_RANGE[quality]}
        shadows={quality === "high" ? "percentage" : false}
        gl={{ antialias: true, powerPreference: "high-performance", stencil: false }}
        camera={{ fov: 34, near: 0.02, far: 20, position: [0.5, 0.6, 1.2] }}
        onCreated={({ gl }) => {
          gl.toneMapping = NeutralToneMapping;
          gl.toneMappingExposure = 1;
          // Shadows are drawn only when a page or the cover moves (see Sketchbook).
          gl.shadowMap.autoUpdate = false;
          gl.shadowMap.needsUpdate = true;
          const canvas = gl.domElement;
          canvas.addEventListener("webglcontextlost", (event) => {
            event.preventDefault();
            window.setTimeout(() => {
              if (canvas.isConnected && gl.getContext().isContextLost()) onError(new Error("WebGL context lost"));
            }, CONTEXT_RESTORE_GRACE_MS);
          });
        }}
        aria-hidden="true"
      >
        <PMREMWarmup />
        <Suspense fallback={null}>
          <StudioScene
            controller={controller}
            layout={layout}
            entries={entries}
            quality={quality}
            drawTestPattern={drawTestPattern}
            safeArea={safeArea}
          />
          <StudioWarmup shadows={quality === "high"} onCompiled={onCompiled} />
          {compiled && <ReadySignal onReady={onReady} />}
        </Suspense>
      </Canvas>
    </ErrorBoundary>
  );
}

export default memo(StudioCanvas);

/** The face three's shadow map draws for each material side (WebGLShadowMap; VSM shadows are not used). */
const SHADOW_SIDE: Record<Side, Side> = { [FrontSide]: BackSide, [BackSide]: FrontSide, [DoubleSide]: DoubleSide };

/**
 * Compiles every shader program before the first frame (in the background where the browser supports parallel
 * compilation), uploads the scene's textures one per task, and reports when all are ready; the same approach as
 * the museum's ShaderWarmup. The leaves' shadow uses its own depth material (the page bend), compiled here too.
 */
function StudioWarmup({ shadows, onCompiled }: { shadows: boolean; onCompiled: () => void }) {
  const get = useThree((s) => s.get);
  useEffect(() => {
    let cancelled = false;
    const created: Material[] = [];
    const start = window.setTimeout(() => {
      const { gl, scene, camera } = get();
      try {
        gl.compile(scene, camera);
        if (shadows) gl.compile(depthStandIns(scene, created), camera, scene);
      } catch (error) {
        console.warn("[ARVISTA] Studio shader warmup incomplete:", error);
      }
      const uploaded = new Set<Texture>();
      const step = () => {
        if (cancelled) return;
        const texture = nextTextureToUpload(scene, uploaded);
        if (texture) {
          gl.initTexture(texture);
          uploaded.add(texture);
          window.setTimeout(step);
        } else if (programsCompiled(gl)) {
          onCompiled();
        } else {
          window.setTimeout(step, 10);
        }
      };
      step();
    });
    return () => {
      cancelled = true;
      window.clearTimeout(start);
      created.forEach((material) => material.dispose());
    };
  }, [get, onCompiled, shadows]);
  return null;
}

/** One mesh per kind of shadow caster, carrying the depth material the shadow map will draw it with. */
function depthStandIns(scene: Scene, created: Material[]): Group {
  const group = new Group();
  const seen = new Set<string>();
  scene.traverse((object) => {
    const mesh = object as Mesh;
    if (!mesh.isMesh || !mesh.castShadow || Array.isArray(mesh.material)) return;
    if (mesh.customDepthMaterial) {
      if (seen.has("custom")) return;
      seen.add("custom");
      group.add(new Mesh(mesh.geometry, mesh.customDepthMaterial));
      return;
    }
    const side = mesh.material.shadowSide ?? SHADOW_SIDE[mesh.material.side];
    if (seen.has(`${side}`)) return;
    seen.add(`${side}`);
    const depth = new MeshDepthMaterial({ side });
    created.push(depth);
    group.add(new Mesh(mesh.geometry, depth));
  });
  return group;
}
