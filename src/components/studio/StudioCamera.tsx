"use client";

import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { PerspectiveCamera, Vector3 } from "three";
import type { BookController, CameraMode } from "@/lib/studio/bookController";
import { BOOK, bookBody } from "@/lib/studio/bookModel";
import { BOOK_PLACEMENT } from "./Sketchbook";

/** Insets (CSS px) of the controls drawn over the canvas; the book is framed in the space between them. */
export interface SafeArea {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

interface Framing {
  target: [number, number, number];
  /** Angle above the desk and turn about the vertical (radians) from which the camera looks at the target. */
  elevation: number;
  azimuth: number;
  /** Half the width (across the desk) and depth (m) of the area that must fit on screen. */
  half: [number, number];
  fov: number;
  /** A fixed distance instead of fitting (the establishing shot), on a landscape screen. */
  distance?: number;
}

const W = BOOK.width;
const L = BOOK.length;
const deg = Math.PI / 180;

/**
 * The framings, in world space. The book lies with its wire across the desk (along x): the current page below the
 * wire toward the visitor (+z), turned pages beyond it.
 */
function framing(mode: CameraMode, leafCount: number): Framing {
  const body = bookBody(leafCount);
  const [x, , wire] = BOOK_PLACEMENT.position;
  const middle = (body.edgeX + body.footX) / 2;
  const lower = wire + middle;
  const upper = wire - middle;
  switch (mode) {
    case "establishing":
      // The desk around the book, which is small (A6): close enough that it stays the subject.
      return { target: [x + 0.015, 0, lower - 0.005], elevation: 36 * deg, azimuth: 14 * deg, half: [0.3, 0.2], fov: 34, distance: 0.5 };
    case "closed":
      return { target: [x, body.total, lower], elevation: 54 * deg, azimuth: 9 * deg, half: [W / 2 + 0.03, L / 2 + 0.025], fov: 32 };
    case "reading": {
      // The current page whole, the wire, and the turned page lying beyond it, foreshortened.
      const near = wire + body.footX + 0.006;
      const far = wire - 0.62 * L;
      return { target: [x, body.total * 0.6, (near + far) / 2], elevation: 64 * deg, azimuth: 0, half: [W / 2 + 0.012, (near - far) / 2], fov: 30 };
    }
    case "inspect-lower":
      return { target: [x, body.total, lower], elevation: 78 * deg, azimuth: 0, half: [W / 2 + 0.005, L / 2 + 0.005], fov: 30 };
    case "inspect-upper":
      return { target: [x, body.total / 2, upper], elevation: 70 * deg, azimuth: 0, half: [W / 2 + 0.005, L / 2 + 0.005], fov: 30 };
  }
}

const probe = new PerspectiveCamera();
const corner = new Vector3();

/** Direction from the target toward the camera. */
function viewDirection(f: Framing, out: Vector3): Vector3 {
  return out.set(Math.cos(f.elevation) * Math.sin(f.azimuth), Math.sin(f.elevation), Math.cos(f.elevation) * Math.cos(f.azimuth));
}

/** The nearest distance at which the framing's area fits the view (with the given aspect), found by bisection. */
function fitDistance(f: Framing, aspect: number): number {
  const direction = viewDirection(f, new Vector3());
  const target = new Vector3(...f.target);
  probe.fov = f.fov;
  probe.aspect = aspect;
  probe.updateProjectionMatrix();
  const fits = (distance: number) => {
    probe.position.copy(target).addScaledVector(direction, distance);
    probe.lookAt(target);
    probe.updateMatrixWorld();
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        corner.set(target.x + sx * f.half[0], f.target[1], target.z + sz * f.half[1]).project(probe);
        if (Math.abs(corner.x) > 1 || Math.abs(corner.y) > 1 || corner.z > 1) return false;
      }
    }
    return true;
  };
  let near = 0.05;
  let far = 12;
  for (let k = 0; k < 32; k++) {
    const mid = (near + far) / 2;
    if (fits(mid)) far = mid;
    else near = mid;
  }
  return far;
}

interface Pose {
  position: Vector3;
  target: Vector3;
  fov: number;
}

function poseFor(mode: CameraMode, aspect: number, leafCount: number, out: Pose): Pose {
  const f = framing(mode, leafCount);
  // The establishing shot keeps its composition; on narrow screens it steps back to keep the desk's width.
  const distance = f.distance !== undefined ? f.distance * Math.max(1, (1.35 / aspect) ** 0.75) : fitDistance(f, aspect);
  out.target.set(...f.target);
  out.position.copy(out.target).addScaledVector(viewDirection(f, new Vector3()), distance);
  out.fov = f.fov;
  return out;
}

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/**
 * Places the camera for the controller's framing: the establishing shot of the desk, the closed book, the open
 * book (the current page with the turned one beyond the wire), or one page. Moves between framings follow an eased path with a slight rise, so the approach feels like
 * leaning in rather than sliding. The book is framed in the part of the canvas the controls leave free (a view
 * offset of the projection), so they never cover the pages.
 */
export function StudioCamera({ controller, leafCount, safeArea }: { controller: BookController; leafCount: number; safeArea: { current: SafeArea } }) {
  const from = useRef<Pose | null>(null);
  const to = useRef<Pose>({ position: new Vector3(), target: new Vector3(), fov: 30 });
  const current = useRef<Pose>({ position: new Vector3(), target: new Vector3(), fov: 30 });
  const mode = useRef<CameraMode | null>(null);
  const cached = useRef("");

  useFrame(({ camera, size }) => {
    if (!(camera instanceof PerspectiveCamera)) return;
    const safe = safeArea.current;
    const width = Math.max(120, size.width - safe.left - safe.right);
    const height = Math.max(120, size.height - safe.top - safe.bottom);
    const aspect = width / height;

    const key = `${controller.cameraMode}:${aspect.toFixed(3)}`;
    if (controller.cameraMode !== mode.current) {
      // A new framing: move from wherever the camera is now (the first framing is taken as is).
      from.current = mode.current === null ? null : { position: current.current.position.clone(), target: current.current.target.clone(), fov: current.current.fov };
      mode.current = controller.cameraMode;
    }
    if (key !== cached.current) {
      cached.current = key;
      poseFor(controller.cameraMode, aspect, leafCount, to.current);
    }

    const t = from.current ? easeInOut(controller.cameraProgress) : 1;
    const a = from.current ?? to.current;
    const b = to.current;
    const pose = current.current;
    pose.position.lerpVectors(a.position, b.position, t);
    pose.target.lerpVectors(a.target, b.target, t);
    pose.fov = a.fov + (b.fov - a.fov) * t;
    // A slight rise in the middle of a move.
    pose.position.y += Math.sin(Math.PI * t) * 0.06 * a.position.distanceTo(b.position);
    if (t >= 1) from.current = null;

    camera.position.copy(pose.position);
    camera.lookAt(pose.target);
    camera.fov = pose.fov;
    camera.near = 0.02;
    camera.far = 20;
    camera.setViewOffset(width, height, -safe.left, -safe.top, size.width, size.height);
  });

  return null;
}
