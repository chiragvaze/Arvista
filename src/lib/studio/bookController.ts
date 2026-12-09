/**
 * State and motion of the sketchbook: which spread is open, how far each leaf (the cover is leaf 0) has turned over
 * the wire, the camera's framing and the introduction. Plain numbers in a mutable object, advanced by step() from the
 * canvas's frame loop, so turning pages never re-renders React; the page controls subscribe to the few discrete
 * changes (spread, phase, camera framing) through subscribeUi / getUiState.
 *
 * Motion is a critically damped spring per leaf: it starts from rest, never overshoots, and continues smoothly from
 * wherever a dragged leaf is let go. No imports beyond types, so Node's test runner can load it directly.
 */

export type BookPhase = "intro" | "open" | "closing" | "closed" | "opening";
export type CameraMode = "establishing" | "closed" | "reading" | "inspect-upper" | "inspect-lower";
/** The page lying turned over beyond the wire, or the current page below it. */
export type PageSide = "upper" | "lower";

export interface LeafMotion {
  /** 0 = unturned (below the wire), 1 = turned over (beyond the wire). */
  progress: number;
  velocity: number;
  target: number;
  /** 1 while turning (or last turned) over, -1 while turning back. */
  direction: 1 | -1;
  /** Where the leaf is held along its free edge: -1 and 1 at its corners, 0 for a straight turn. */
  tilt: number;
  moving: boolean;
  held: boolean;
}

export interface BookUiState {
  phase: BookPhase;
  spread: number;
  lastSpread: number;
  cameraMode: CameraMode;
  dragging: boolean;
}

export interface BookControllerOptions {
  /** The cover and every sheet. */
  leafCount: number;
  lastSpread: number;
  reducedMotion?: boolean;
}

/** The cover. */
const COVER = 0;
/** The open book shows at least the first sheet; spread 0 is the closed book. */
export const OPEN_SPREAD = 1;
/** Angular frequency (1/s) of the springs: a sheet settles in about 0.9 s, the card cover in about 1.8 s. */
export const SPRING = { leaf: 6.8, cover: 3.4 } as const;
/** A leaf follows the one turning ahead of it once that one is this far over. */
export const STAGGER = 0.16;
/** At most this many leaves are seen turning; a longer jump lays the others down at once. */
export const MAX_FLYING = 3;
/** Released past halfway, or flicked hard enough to get there within this many seconds, a leaf turns over. */
const FLICK_LOOKAHEAD = 0.22;
const REST = { position: 0.0015, velocity: 0.02 };
/** A lifted corner when the pointer rests near it, and the tilt of button turns (alternating, for variety). */
const PEEK = 0.075;
const BUTTON_TILT = 0.12;

/** Timing of the introduction, in seconds: establishing shot, approach, cover opening, reading position. */
export const INTRO = {
  approachAt: 0.35,
  approachDuration: 1.8,
  coverAt: 1.55,
  readingAt: 1.85,
  readingDuration: 1.9,
} as const;

export class BookController {
  readonly leafCount: number;
  readonly lastSpread: number;
  readonly leaves: LeafMotion[];
  /** The spread being opened (the target of any turns in progress). */
  spread = 0;
  phase: BookPhase = "closed";
  cameraMode: CameraMode = "establishing";
  /** 0..1 through the move into cameraMode. */
  cameraProgress = 1;
  cameraDuration = 1;
  reducedMotion: boolean;

  private clock = 0;
  private scheduled: { at: number; run: () => void }[] = [];
  private peeking: number | null = null;
  private dragged: number | null = null;
  private dragSample = { progress: 0, time: 0 };
  private readonly frameListeners = new Set<() => void>();
  private readonly uiListeners = new Set<() => void>();
  private ui: BookUiState;

  constructor({ leafCount, lastSpread, reducedMotion = false }: BookControllerOptions) {
    this.leafCount = leafCount;
    this.lastSpread = Math.max(OPEN_SPREAD, Math.min(lastSpread, leafCount));
    this.reducedMotion = reducedMotion;
    this.leaves = Array.from({ length: leafCount }, () => ({
      progress: 0,
      velocity: 0,
      target: 0,
      direction: 1 as const,
      tilt: 0,
      moving: false,
      held: false,
    }));
    this.ui = this.snapshot();
  }

  /** How far the cover has turned (0 closed, 1 lying open beyond the wire). */
  get coverProgress(): number {
    return this.leaves[COVER].progress;
  }

  // ---------- Subscriptions ----------

  /** Called whenever something changes that needs a frame drawn. */
  subscribe = (listener: () => void): (() => void) => {
    this.frameListeners.add(listener);
    return () => this.frameListeners.delete(listener);
  };

  subscribeUi = (listener: () => void): (() => void) => {
    this.uiListeners.add(listener);
    return () => this.uiListeners.delete(listener);
  };

  getUiState = (): BookUiState => this.ui;

  /** Follows the visitor's reduced-motion preference as it changes. */
  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
  }

  /** Asks for a frame without changing anything (e.g. the controls over the canvas changed size). */
  requestFrame(): void {
    this.frameListeners.forEach((listener) => listener());
  }

  private snapshot(): BookUiState {
    return {
      phase: this.phase,
      spread: this.spread,
      lastSpread: this.lastSpread,
      cameraMode: this.cameraMode,
      dragging: this.dragged !== null,
    };
  }

  private changed(): void {
    const next = this.snapshot();
    const previous = this.ui;
    if (
      next.phase !== previous.phase ||
      next.spread !== previous.spread ||
      next.cameraMode !== previous.cameraMode ||
      next.dragging !== previous.dragging
    ) {
      this.ui = next;
      this.uiListeners.forEach((listener) => listener());
    }
    this.frameListeners.forEach((listener) => listener());
  }

  // ---------- Introduction, opening and closing ----------

  /** Plays the introduction: the closed book, the approach, the cover flipping over the wire, the first drawing. */
  startIntro({ skip = false }: { skip?: boolean } = {}): void {
    this.scheduled = [];
    this.phase = "intro";
    this.settleLeaves(0);
    this.setCamera("establishing", 0);
    if (skip || this.reducedMotion) {
      this.finishOpening();
      return;
    }
    this.schedule(INTRO.approachAt, () => this.setCamera("closed", INTRO.approachDuration));
    this.schedule(INTRO.coverAt, () => this.turnTo(OPEN_SPREAD));
    this.schedule(INTRO.readingAt, () => this.setCamera("reading", INTRO.readingDuration));
    this.changed();
  }

  /** Ends the introduction (or an opening) at once, with the book open at its first sheet. */
  skipIntro(): void {
    if (this.phase === "intro" || this.phase === "opening") this.finishOpening();
  }

  private finishOpening(): void {
    this.scheduled = [];
    this.settleLeaves(OPEN_SPREAD);
    this.setCamera("reading", 0);
    this.phase = "open";
    this.changed();
  }

  /** Turns back to the start and closes the cover, then steps back to see the desk. */
  close(): void {
    if (this.phase !== "open") return;
    this.endPeek();
    this.phase = "closing";
    if (this.reducedMotion) {
      this.settleLeaves(0);
      this.setCamera("establishing", 0);
      this.phase = "closed";
      this.changed();
      return;
    }
    this.setCamera("closed", 1.3);
    this.turnTo(0);
    this.changed();
  }

  /** Opens the closed book again at its first sheet. */
  open(): void {
    if (this.phase !== "closed") return;
    if (this.reducedMotion) {
      this.finishOpening();
      return;
    }
    this.phase = "opening";
    this.scheduled = [];
    this.setCamera("closed", 1.1);
    this.schedule(0.5, () => this.turnTo(OPEN_SPREAD));
    this.schedule(0.8, () => this.setCamera("reading", 1.6));
    this.changed();
  }

  // ---------- Camera ----------

  setCamera(mode: CameraMode, duration: number): void {
    this.cameraMode = mode;
    this.cameraDuration = Math.max(duration, 1e-3);
    this.cameraProgress = duration > 0 && !this.reducedMotion ? 0 : 1;
  }

  /** Moves in on one page, or back to the open book (null). */
  inspect(side: PageSide | null): void {
    if (this.phase !== "open") return;
    const mode: CameraMode = side === null ? "reading" : side === "upper" ? "inspect-upper" : "inspect-lower";
    if (mode === this.cameraMode) return;
    this.setCamera(mode, 0.9);
    this.changed();
  }

  // ---------- Turning pages ----------

  /** Whether the current page can be turned over (lower) or the last turned page brought back (upper). */
  canTurn(side: PageSide): boolean {
    if (this.phase !== "open") return false;
    return side === "lower" ? this.spread < this.lastSpread : this.spread > OPEN_SPREAD;
  }

  next(): boolean {
    if (!this.canTurn("lower")) return false;
    this.goToSpread(this.spread + 1);
    return true;
  }

  previous(): boolean {
    if (!this.canTurn("upper")) return false;
    this.goToSpread(this.spread - 1);
    return true;
  }

  /** Opens the book at `spread`, turning every leaf in between (the furthest few are seen turning). */
  goToSpread(spread: number): void {
    if (this.phase !== "open") return;
    const target = Math.min(this.lastSpread, Math.max(OPEN_SPREAD, Math.round(spread)));
    if (target === this.spread && this.dragged === null) return;
    this.endPeek();
    this.turnTo(target);
    this.changed();
  }

  private turnTo(spread: number): void {
    if (this.dragged !== null) this.release(this.dragged, this.leaves[this.dragged].progress < 0.5 ? 0 : 1);
    this.spread = spread;
    const flying: number[] = [];
    this.leaves.forEach((leaf, i) => {
      const target = i < spread ? 1 : 0;
      if (leaf.target !== target) {
        leaf.target = target;
        // A leaf sent back mid-turn keeps its direction, so it retraces the shapes it came through.
        if (!leaf.moving) {
          leaf.direction = target === 1 ? 1 : -1;
          leaf.tilt = i === COVER ? 0 : (i % 2 === 0 ? 1 : -1) * BUTTON_TILT;
        }
      }
      if (leaf.progress !== leaf.target || leaf.moving) flying.push(i);
    });
    if (this.reducedMotion) {
      this.settleLeaves(spread);
      return;
    }
    // Leaves turn in order: forward from the lowest, backward from the highest. Lay down all but the last few.
    const forward = flying.filter((i) => this.leaves[i].target === 1);
    const backward = flying.filter((i) => this.leaves[i].target === 0).reverse();
    for (const queue of [forward, backward]) {
      for (const i of queue.slice(0, Math.max(0, queue.length - MAX_FLYING))) this.place(i, this.leaves[i].target);
    }
  }

  private place(i: number, progress: number): void {
    const leaf = this.leaves[i];
    leaf.progress = progress;
    leaf.target = progress;
    leaf.velocity = 0;
    leaf.moving = false;
    leaf.held = false;
  }

  /** Lays every leaf at rest for `spread` at once. */
  private settleLeaves(spread: number): void {
    this.spread = spread;
    this.dragged = null;
    this.peeking = null;
    this.leaves.forEach((_, i) => this.place(i, i < spread ? 1 : 0));
  }

  // ---------- Dragging ----------

  /**
   * Takes hold of the current page (lower) or the last turned page (upper). Returns its index, or null if it cannot
   * be turned. Anything still turning is laid down first, so the visitor always takes hold of the page they see.
   */
  beginDrag(side: PageSide, tilt: number, timeMs: number): number | null {
    if (!this.canTurn(side)) return null;
    this.endPeek();
    this.settleLeaves(this.spread);
    const index = side === "lower" ? this.spread : this.spread - 1;
    const leaf = this.leaves[index];
    leaf.held = true;
    leaf.moving = true;
    leaf.direction = side === "lower" ? 1 : -1;
    leaf.tilt = Math.max(-1, Math.min(1, tilt));
    this.dragged = index;
    this.dragSample = { progress: leaf.progress, time: timeMs };
    this.changed();
    return index;
  }

  /** Moves the held leaf to `progress` (0..1, as for LeafMotion). */
  dragTo(progress: number, timeMs: number): void {
    if (this.dragged === null) return;
    const leaf = this.leaves[this.dragged];
    const p = Math.min(1, Math.max(0, progress));
    const elapsed = (timeMs - this.dragSample.time) / 1000;
    if (elapsed > 0.004) {
      const measured = (p - this.dragSample.progress) / elapsed;
      // Smoothed, so one jittery pointer event does not decide where the page goes.
      leaf.velocity = leaf.velocity * 0.4 + measured * 0.6;
      this.dragSample = { progress: p, time: timeMs };
    }
    leaf.progress = p;
    this.frameListeners.forEach((listener) => listener());
  }

  /**
   * Lets go of the held leaf: it turns over if it was past halfway or flicked toward the other side, and otherwise
   * springs back to where it was.
   */
  endDrag(): void {
    if (this.dragged === null) return;
    const leaf = this.leaves[this.dragged];
    const projected = leaf.progress + leaf.velocity * FLICK_LOOKAHEAD;
    this.release(this.dragged, projected >= 0.5 ? 1 : 0);
    this.changed();
  }

  /** Lets go of the held leaf and returns it to where it was (e.g. when the pointer is cancelled). */
  cancelDrag(): void {
    if (this.dragged === null) return;
    const leaf = this.leaves[this.dragged];
    this.release(this.dragged, leaf.direction === 1 ? 0 : 1);
    this.changed();
  }

  private release(index: number, target: 0 | 1): void {
    const leaf = this.leaves[index];
    leaf.held = false;
    leaf.target = target;
    leaf.moving = true;
    this.dragged = null;
    this.spread = target === 1 ? index + 1 : index;
    if (this.reducedMotion) this.place(index, target);
  }

  get draggedLeaf(): number | null {
    return this.dragged;
  }

  // ---------- Peeking (a lifted corner under the pointer) ----------

  /** Lifts a corner of the current page (lower) or the last turned page (upper) slightly, inviting a drag. */
  peek(side: PageSide, tilt: number): void {
    if (!this.canTurn(side) || this.dragged !== null || this.isTurning() || this.reducedMotion) return;
    const index = side === "lower" ? this.spread : this.spread - 1;
    if (this.peeking !== null && this.peeking !== index) this.endPeek();
    const leaf = this.leaves[index];
    leaf.direction = side === "lower" ? 1 : -1;
    leaf.tilt = Math.max(-1, Math.min(1, tilt));
    leaf.target = side === "lower" ? PEEK : 1 - PEEK;
    leaf.moving = true;
    this.peeking = index;
    this.frameListeners.forEach((listener) => listener());
  }

  endPeek(): void {
    if (this.peeking === null) return;
    const leaf = this.leaves[this.peeking];
    leaf.target = this.peeking < this.spread ? 1 : 0;
    leaf.moving = true;
    this.peeking = null;
    this.frameListeners.forEach((listener) => listener());
  }

  /** Whether any leaf is turning (other than a peek). */
  isTurning(): boolean {
    return this.leaves.some((leaf, i) => i !== this.peeking && (leaf.moving || leaf.held));
  }

  // ---------- Frame loop ----------

  private schedule(delay: number, run: () => void): void {
    this.scheduled.push({ at: this.clock + delay, run });
  }

  /** Advances every motion by `dt` seconds. Returns whether anything is still moving (another frame is needed). */
  step(dt: number): boolean {
    const delta = Math.min(Math.max(dt, 0), 1 / 20);
    this.clock += delta;
    if (this.scheduled.length) {
      const due = this.scheduled.filter((s) => s.at <= this.clock);
      this.scheduled = this.scheduled.filter((s) => s.at > this.clock);
      due.forEach((s) => s.run());
    }

    let animating = this.scheduled.length > 0;
    const n = this.leaves.length;
    for (let i = 0; i < n; i++) {
      const leaf = this.leaves[i];
      if (leaf.held) {
        animating = true;
        continue;
      }
      if (!leaf.moving) {
        if (leaf.progress === leaf.target) continue;
        // Leaves follow one another over the wire, in order.
        const ahead = leaf.target > leaf.progress ? (i === 0 ? null : this.leaves[i - 1]) : i === n - 1 ? null : this.leaves[i + 1];
        const clear = ahead === null || (leaf.target > leaf.progress ? ahead.progress >= STAGGER : ahead.progress <= 1 - STAGGER);
        if (!clear) {
          animating = true;
          continue;
        }
        leaf.moving = true;
      }
      if (integrate(leaf, i === COVER ? SPRING.cover : SPRING.leaf, delta)) animating = true;
      else leaf.moving = false;
    }
    // A leaf never passes the one turned before it (progress never increases from one leaf to the next).
    for (let i = 1; i < n; i++) {
      const before = this.leaves[i - 1];
      const leaf = this.leaves[i];
      if (leaf.progress > before.progress) {
        if (leaf.held) before.progress = leaf.progress;
        else {
          leaf.progress = before.progress;
          leaf.velocity = Math.min(leaf.velocity, before.velocity);
        }
      }
    }

    if (this.cameraProgress < 1) {
      this.cameraProgress = Math.min(1, this.cameraProgress + delta / this.cameraDuration);
      animating = true;
    }

    if ((this.phase === "intro" || this.phase === "opening") && !animating) {
      this.phase = "open";
      this.changed();
    } else if (this.phase === "closing") {
      const cover = this.leaves[COVER];
      if (this.cameraMode !== "establishing" && cover.target === 0 && cover.moving && cover.progress < 0.5) {
        // Step back to see the desk while the cover is still closing.
        this.setCamera("establishing", 1.6);
        animating = true;
      } else if (!this.isTurning() && cover.progress === 0 && this.cameraMode === "establishing" && this.cameraProgress >= 1) {
        this.phase = "closed";
        this.changed();
      }
    }
    return animating;
  }
}

/** One step of a critically damped spring toward its target, in sub-steps. Returns false once it is at rest. */
function integrate(m: { progress: number; velocity: number; target: number }, omega: number, dt: number): boolean {
  if (m.progress === m.target && m.velocity === 0) return false;
  const steps = Math.max(1, Math.ceil(dt / (1 / 240)));
  const h = dt / steps;
  for (let k = 0; k < steps; k++) {
    const acceleration = -2 * omega * m.velocity - omega * omega * (m.progress - m.target);
    m.velocity += acceleration * h;
    m.progress += m.velocity * h;
  }
  if (m.progress < 0 || m.progress > 1) {
    m.progress = Math.min(1, Math.max(0, m.progress));
    m.velocity = 0;
  }
  if (Math.abs(m.progress - m.target) < REST.position && Math.abs(m.velocity) < REST.velocity) {
    m.progress = m.target;
    m.velocity = 0;
    return false;
  }
  return true;
}
