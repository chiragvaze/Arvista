"use client";

import {
  BufferGeometry,
  Curve,
  LineCurve3,
  MeshStandardMaterial,
  QuadraticBezierCurve3,
  TubeGeometry,
  Vector3,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { QualityTier } from "@/lib/museum/deviceTier";
import { useDisposable } from "@/components/museum/helpers";
import { WIRE, wireLoopPositions, type BookBody } from "@/lib/studio/bookModel";

/** An arc of a loop: a circle about the binding's axis (z) in the x–y plane, at depth z. */
class LoopArc extends Curve<Vector3> {
  constructor(
    private readonly cx: number,
    private readonly cy: number,
    private readonly radius: number,
    private readonly z: number,
    private readonly from: number,
    private readonly to: number,
  ) {
    super();
  }

  getPoint(t: number, target = new Vector3()): Vector3 {
    const a = this.from + (this.to - this.from) * t;
    return target.set(this.cx + this.radius * Math.cos(a), this.cy + this.radius * Math.sin(a), this.z);
  }
}

/** Where the loops close: their hairpin tips and the spine joining neighbouring loops, under and behind the wire. */
const SPINE_ANGLE = -0.62 * Math.PI;
/** The small opening at the spine left between a loop's two ends. */
const SPINE_GAP = 0.34;
const DETAIL: Record<QualityTier, { arc: number; radial: number }> = {
  high: { arc: 40, radial: 8 },
  low: { arc: 24, radial: 5 },
};

/**
 * The wire-o binding as real geometry: for each of its loops, a pair of wires running round the loop's circle
 * through the leaves' holes, joined by a hairpin bend at one end, with short straight runs of the spine linking each
 * loop to the next, as a wire-o comb is formed. All loops are merged into one mesh (one draw call).
 */
export function createWireGeometry(body: BookBody, quality: QualityTier): BufferGeometry {
  const { arc, radial } = DETAIL[quality];
  const radius = body.ring.r - WIRE.gauge / 2;
  const tube = WIRE.gauge / 2;
  const { x: cx, y: cy } = body.ring;
  const from = SPINE_ANGLE + SPINE_GAP / 2;
  const to = SPINE_ANGLE + 2 * Math.PI - SPINE_GAP / 2;
  const at = (angle: number, z: number) => new Vector3(cx + radius * Math.cos(angle), cy + radius * Math.sin(angle), z);
  const parts: BufferGeometry[] = [];
  const loops = wireLoopPositions();
  loops.forEach((v, k) => {
    // In book space z = -v; a loop's two wires lie either side of its centre.
    const near = -v + WIRE.pair / 2;
    const far = -v - WIRE.pair / 2;
    for (const z of [near, far]) parts.push(new TubeGeometry(new LoopArc(cx, cy, radius, z, from, to), arc, tube, radial, false));
    // The hairpin: the two wires meet at the end of the loop, bending round just past it.
    const tip = to + SPINE_GAP * 0.45;
    const bend = new QuadraticBezierCurve3(at(to, near), at(tip, (near + far) / 2), at(to, far));
    parts.push(new TubeGeometry(bend, 6, tube, radial, false));
    // The spine: from this loop's far wire to the next loop's near wire.
    if (k < loops.length - 1) {
      const nextNear = -loops[k + 1] + WIRE.pair / 2;
      parts.push(new TubeGeometry(new LineCurve3(at(from, far), at(from, nextNear)), 2, tube, radial, false));
    }
  });
  const merged = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  if (!merged) throw new Error("Could not build the wire binding");
  return merged;
}

/** Black plastic-coated steel wire: a dark, fairly glossy finish. */
export function createWireMaterial(): MeshStandardMaterial {
  return new MeshStandardMaterial({ color: "#141414", roughness: 0.32, metalness: 0.25 });
}

/** The binding, in book space. */
export function WireBinding({ body, quality, shadows }: { body: BookBody; quality: QualityTier; shadows: boolean }) {
  const r = useDisposable(() => {
    const geometry = createWireGeometry(body, quality);
    const material = createWireMaterial();
    return {
      geometry,
      material,
      dispose() {
        geometry.dispose();
        material.dispose();
      },
    };
  });
  return <mesh geometry={r.geometry} material={r.material} castShadow={shadows} receiveShadow={shadows} />;
}
