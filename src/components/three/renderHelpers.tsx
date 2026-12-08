"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import {
  BufferAttribute,
  BufferGeometry,
  Mesh,
  PMREMGenerator,
  WebGLRenderTarget,
  type Camera,
  type Material,
  type Scene,
  type Texture,
  type WebGLRenderer,
} from "three";

/**
 * Rendering helpers shared by the museum (MuseumCanvas) and the studio (StudioCanvas): background shader and
 * texture warmup, the reduced resolution drawn while the camera moves, and the ready signal. Moved here unchanged
 * from MuseumCanvas so the studio can use them without loading the museum scene.
 */

/** A change signal: anything that notifies its listeners when the scene is about to move (e.g. MotionStore). */
export interface ChangeSignal {
  subscribe(listener: () => void): () => void;
}

/** three's WebGLProgram reports whether the browser has finished compiling it; missing from three's type declarations. */
type CompilingProgram = { isReady(): boolean };

/** Whether every program the renderer holds has finished compiling (compileAsync's test, across all materials). */
export function programsCompiled(gl: WebGLRenderer): boolean {
  return ((gl.info.programs ?? []) as unknown as CompilingProgram[]).every((program) => program.isReady());
}

/** A texture used by a material in the scene that has not been uploaded yet (render targets need no upload). */
export function nextTextureToUpload(scene: Scene, uploaded: Set<Texture>): Texture | null {
  let found: Texture | null = null;
  scene.traverse((object) => {
    const material = (object as Mesh).material;
    if (found || !material || Array.isArray(material)) return;
    for (const value of Object.values(material)) {
      const texture = value as Texture | null;
      if (texture?.isTexture && !texture.isRenderTargetTexture && !uploaded.has(texture)) {
        found = texture;
        return;
      }
    }
  });
  return found;
}

/** Cube size of every environment the scene renders (MuseumScene's Environment and ReflectionProbe's panels). */
export const ENVIRONMENT_SIZE = 64;

/** PMREMGenerator internals used to build its GGX filter material ahead of its first use (three 0.186). */
interface PMREMInternals {
  _setSize(cubeSize: number): void;
  _allocateTargets(): WebGLRenderTarget;
  _ggxMaterial: Material | null;
}

/**
 * three converts each cube-map environment into its prefiltered (PMREM) form the
 * first time a material uses it, compiling its large GGX filter shader and
 * drawing with it at once: on a cold ANGLE shader cache that stalls the main
 * thread for two to three seconds. Compiling the same shader in the background
 * as soon as the canvas exists, while the scene's textures load, lets that first
 * use find it compiled. Mounted outside the scene's Suspense boundary so it
 * starts first; its material is kept until unmount so the program stays cached
 * for the renderer's own converter, which builds an identical material.
 *
 * The filter has no public compile method (and PMREMGenerator's own compile
 * helper uses an empty geometry, which yields a different program), so this
 * reaches into PMREMGenerator. If its internals change, only the head start is lost.
 */
export function PMREMWarmup() {
  const get = useThree((s) => s.get);
  const warmup = useRef<(() => void) | null>(null);
  const pendingDispose = useRef(0);
  useLayoutEffect(() => {
    window.clearTimeout(pendingDispose.current);
    warmup.current ??= compilePMREMFilter(get());
    // Freed a moment after unmount rather than at once: React's development checks unmount and remount effects
    // straight away, and freeing the program then would delete it while it is still compiling.
    return () => {
      pendingDispose.current = window.setTimeout(() => {
        warmup.current?.();
        warmup.current = null;
      });
    };
  }, [get]);
  return null;
}

/** Starts compiling PMREMGenerator's GGX filter shader (see PMREMWarmup); returns the cleanup. */
function compilePMREMFilter({ gl, camera }: { gl: WebGLRenderer; camera: Camera }): () => void {
  const pmrem = new PMREMGenerator(gl);
  const internals = pmrem as unknown as Partial<PMREMInternals>;
  // Like the converter's own geometry: positions, no normals (both are part of a program's identity).
  const geometry = new BufferGeometry().setAttribute("position", new BufferAttribute(new Float32Array(9), 3));
  let target: WebGLRenderTarget | null = null;
  const previous = gl.getRenderTarget();
  try {
    if (internals._setSize && internals._allocateTargets) {
      internals._setSize(ENVIRONMENT_SIZE);
      target = internals._allocateTargets();
      // The converter draws into a render target, which is part of a program's identity too.
      gl.setRenderTarget(target);
      if (internals._ggxMaterial) gl.compile(new Mesh(geometry, internals._ggxMaterial), camera);
    }
  } catch {
    // Nothing is lost: the shader compiles on first use, as it would have anyway.
  } finally {
    gl.setRenderTarget(previous);
  }
  return () => {
    target?.dispose();
    geometry.dispose();
    pmrem.dispose();
  };
}

/**
 * Share of the pixel ratio drawn while the camera moves. Measured on an Intel UHD 620 at 1280x720 and 1366x657,
 * 0.75 cuts the main pass's GPU time by a quarter to a third and the walk runs at 50 rather than 33 fps; 0.5
 * gained more but visibly blurred the inscription, the pilasters' fluting and the palm fronds.
 */
const MOTION_RESOLUTION = 0.90;
/** How long after the walk's last change the full resolution returns. */
const MOTION_SETTLE_MS = 150;

/**
 * Draws at a lower resolution while the scroll timeline moves the camera, and at the full resolution again
 * once it has stopped, so every stop is drawn exactly as before. Movement is the motion store's own change
 * signal (the one that requests on-demand frames). The pixel ratio changes inside the frame that is about to be
 * drawn, so the resized (cleared) drawing buffer is never shown; only the drawing buffer changes, not the
 * canvas's CSS size or the camera's aspect. Render targets (the floor reflection, shadow map and environment
 * maps) have sizes of their own and are unaffected.
 */
export function MotionResolution({ store, range }: { store: ChangeSignal; range: [number, number] }) {
  const get = useThree((s) => s.get);
  const lastChange = useRef(-Infinity);
  useEffect(() => {
    let restore = 0;
    const unsubscribe = store.subscribe(() => {
      lastChange.current = performance.now();
      window.clearTimeout(restore);
      restore = window.setTimeout(() => get().invalidate(), MOTION_SETTLE_MS);
    });
    return () => {
      unsubscribe();
      window.clearTimeout(restore);
    };
  }, [get, store]);
  useFrame(() => {
    const { viewport, setDpr } = get();
    // The tier's pixel ratio for this display, as the Canvas resolves its dpr range.
    const full = Math.min(Math.max(range[0], window.devicePixelRatio), range[1]);
    const dpr = performance.now() - lastChange.current < MOTION_SETTLE_MS ? full * MOTION_RESOLUTION : full;
    if (viewport.dpr !== dpr) setDpr(dpr);
  });
  return null;
}

/** Fires once the scene has mounted and two frames have been drawn. */
export function ReadySignal({ onReady }: { onReady: () => void }) {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    let second = 0;
    invalidate();
    const first = requestAnimationFrame(() => {
      invalidate();
      second = requestAnimationFrame(() => onReady());
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [invalidate, onReady]);
  return null;
}
