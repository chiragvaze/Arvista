import { DataTexture, ImageBitmapLoader, SRGBColorSpace, Texture, TextureLoader, type WebGLRenderer } from "three";
import { FULL_FACE, isRecto, placeOnPage, type BookLayout, type FaceRect } from "./bookModel";
import type { SketchbookEntry } from "./entries";
import {
  canvasTexture,
  drawPendingPage,
  drawUnavailablePage,
  readPageFonts,
  type PageFonts,
} from "./studioTextures";

/** What a page face shows: an image, where it sits on the face, and how it is laid on the paper. */
export interface FaceImage {
  texture: Texture;
  rect: FaceRect;
  /** 0 lays the image over the paper (a scan with its own paper); 1 multiplies it into the paper's tone. */
  blend: number;
}

export interface FaceTextureOptions {
  layout: BookLayout;
  entries: readonly SketchbookEntry[];
  /** Use the 1024 px display copies (phones, tablets and low-power machines). */
  small: boolean;
  /** Development only: draws a test pattern for an entry that has one. */
  drawTestPattern?: (index: number) => HTMLCanvasElement;
  /** A texture has arrived or changed; a frame should be drawn. */
  onChange: () => void;
  /** Whether anything is moving (pages, cover or camera): uploads wait until it stops, so motion never stalls. */
  isBusy: () => boolean;
}

/** Image textures kept on the GPU beyond the ones in use; the furthest from the open spread are freed first. */
const CAPACITY = 12;

let blankCache: DataTexture | null = null;
/** A transparent 1 x 1 texture: the page shows bare paper. */
export function getBlankTexture(): DataTexture {
  if (blankCache) return blankCache;
  blankCache = new DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
  blankCache.needsUpdate = true;
  return blankCache;
}

const BLANK_FACE = (): FaceImage => ({ texture: getBlankTexture(), rect: FULL_FACE, blend: 0 });

interface Slot {
  image: FaceImage;
  state: "loading" | "ready" | "failed";
  /** Frees the GPU texture (and the decoded bitmap). */
  release: () => void;
  usedAt: number;
}

/**
 * Textures for the sketchbook's page faces, created when a face is first needed: the printed pages are drawn on
 * canvases (once the site's fonts have loaded), drawings are fetched and decoded off the main thread
 * (createImageBitmap), and a drawing that fails to load shows a labelled "Image unavailable" page instead.
 * Uploads to the GPU happen only while nothing moves, at most one per frame or idle task: on integrated graphics
 * one page's upload can hold up a frame for 100 ms or more, which is invisible at rest but not mid-turn. A page whose
 * image is not on the GPU yet shows bare paper until the motion ends (the spreads either side of the open one are
 * prepared ahead, so ordinary turns never wait). Textures far from the open spread are freed.
 */
export class FaceTextureStore {
  private readonly slots = new Map<number, Slot>();
  private fonts: PageFonts | null = null;
  private renderer: WebGLRenderer | null = null;
  private anisotropy = 4;
  private clock = 0;
  /** Textures supplied by their owner (the photographed cover), shown as they are and never freed here. */
  private readonly provided = new Map<number, Texture>();
  private pendingUploads: Texture[] = [];
  /** Faces whose printed canvas is drawn ahead of need, one per idle task. */
  private pendingCreates: number[] = [];
  private uploadTimer = 0;
  private readonly uploaded = new WeakSet<Texture>();
  /** New canvases drawn or textures uploaded still allowed in this frame (see beginFrame). */
  private budget = Infinity;
  private deferred = false;

  constructor(private readonly options: FaceTextureOptions) {
    const fontsReady = typeof document !== "undefined" && document.fonts ? document.fonts.ready : Promise.resolve();
    fontsReady.then(() => {
      this.fonts = readPageFonts();
      // Printed pages requested before the fonts arrived are drawn now.
      for (const [face, slot] of this.slots) if (slot.state === "loading" && this.isPrinted(face)) this.slots.delete(face);
      this.options.onChange();
    });
  }

  attach(renderer: WebGLRenderer): void {
    this.renderer = renderer;
    this.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  }

  private isPrinted(face: number): boolean {
    const kind = this.options.layout.faces[face]?.kind;
    return kind === "pending";
  }

  /** Starts a frame: allows one new canvas or one upload in it. */
  beginFrame(): void {
    this.budget = 1;
    this.deferred = false;
  }

  /** Whether work was put off to a later frame (so another frame should be drawn). */
  get hasDeferred(): boolean {
    return this.deferred;
  }

  private isShown(slot: Slot): boolean {
    return slot.image.texture === getBlankTexture() || this.uploaded.has(slot.image.texture);
  }

  /** Faces whose texture is drawn on a canvas when created (a cost worth spreading across frames). */
  private isCanvas(face: number): boolean {
    const content = this.options.layout.faces[face];
    if (!content) return false;
    if (content.kind === "pending") return true;
    return content.kind === "entry" && !!this.options.entries[content.entry]?.testPattern && !!this.options.drawTestPattern;
  }

  /**
   * The image for a face (bare paper while it loads, or for a frame while it waits for its upload). With `load`
   * false, a face shows its image only if it is already on the GPU (pages flying past in a riffle).
   */
  get(face: number, load = true): FaceImage {
    let slot = this.slots.get(face);
    if (!load && (!slot || !this.isShown(slot))) return { texture: getBlankTexture(), rect: slot?.image.rect ?? FULL_FACE, blend: 0 };
    if (!slot) {
      if (this.isCanvas(face)) {
        if (this.budget <= 0) {
          this.deferred = true;
          return BLANK_FACE();
        }
        this.budget--;
      }
      slot = this.create(face);
    }
    slot.usedAt = ++this.clock;
    const texture = slot.image.texture;
    if (texture !== getBlankTexture() && !this.uploaded.has(texture)) {
      if (this.budget <= 0 || !this.renderer || this.options.isBusy()) {
        this.deferred = true;
        return { texture: getBlankTexture(), rect: slot.image.rect, blend: 0 };
      }
      this.budget--;
      this.renderer.initTexture(texture);
      this.uploaded.add(texture);
    }
    return slot.image;
  }

  /** Shows `texture` on `face` (the whole face), as supplied; its owner keeps and frees it. */
  provide(face: number, texture: Texture): void {
    this.provided.set(face, texture);
    this.slots.get(face)?.release();
    this.slots.delete(face);
    this.options.onChange();
  }

  /** Starts loading the given faces ahead of need (drawings are fetched now, printed pages drawn when idle). */
  prepare(faces: Iterable<number>): void {
    for (const face of faces) {
      if (face < 0 || face >= this.options.layout.faces.length || this.slots.has(face)) continue;
      if (!this.isCanvas(face)) this.create(face);
      else if (!this.pendingCreates.includes(face)) this.pendingCreates.push(face);
    }
    if (this.pendingCreates.length && !this.uploadTimer) this.uploadTimer = window.setTimeout(this.uploadNext, 60);
  }

  /** Frees image textures beyond CAPACITY that are not among `keep`, least recently used first. */
  trim(keep: ReadonlySet<number>): void {
    const images = [...this.slots.entries()].filter(([face, slot]) => !keep.has(face) && slot.state !== "loading");
    const excess = this.slots.size - CAPACITY;
    if (excess <= 0) return;
    images
      .sort((a, b) => a[1].usedAt - b[1].usedAt)
      .slice(0, excess)
      .forEach(([face, slot]) => {
        slot.release();
        this.slots.delete(face);
      });
  }

  /** Every texture currently held (for the warmup's uploads). */
  textures(): Texture[] {
    return [...this.slots.values()].map((slot) => slot.image.texture);
  }

  /**
   * Frees every texture. The store stays usable (React's development checks unmount and remount effects at once):
   * faces are simply created again when next asked for, and loads still in flight are discarded when they arrive.
   */
  dispose(): void {
    window.clearTimeout(this.uploadTimer);
    this.uploadTimer = 0;
    this.pendingUploads = [];
    this.pendingCreates = [];
    for (const slot of this.slots.values()) slot.release();
    this.slots.clear();
  }

  private create(face: number): Slot {
    const content = this.options.layout.faces[face];
    const recto = isRecto(face);
    const fixed = (image: FaceImage, release = () => image.texture.dispose()): Slot => {
      const slot: Slot = { image, state: "ready", release, usedAt: this.clock };
      this.slots.set(face, slot);
      if (image.texture !== getBlankTexture()) this.queueUpload(image.texture);
      return slot;
    };
    if (!content || content.kind === "none" || content.kind === "blank" || content.kind === "inside-cover") return fixed(BLANK_FACE(), () => {});

    if (content.kind === "cover") {
      const texture = this.provided.get(face);
      return texture ? fixed({ texture, rect: FULL_FACE, blend: 0 }, () => {}) : fixed(BLANK_FACE(), () => {});
    }

    if (content.kind === "pending") {
      if (!this.fonts) {
        const slot: Slot = { image: BLANK_FACE(), state: "loading", release: () => {}, usedAt: this.clock };
        this.slots.set(face, slot);
        return slot;
      }
      const canvas = drawPendingPage(this.fonts);
      return fixed({ texture: this.configure(canvasTexture(canvas)), rect: FULL_FACE, blend: 0 });
    }

    const entry = this.options.entries[content.entry];
    if (!entry) return fixed(BLANK_FACE(), () => {});
    const rect = placeOnPage(entry.aspectRatio, recto);

    if (entry.testPattern && this.options.drawTestPattern) {
      const texture = this.configure(canvasTexture(this.options.drawTestPattern(entry.testPattern.index)));
      return fixed({ texture, rect, blend: 0 });
    }
    if (!entry.image) return fixed(BLANK_FACE(), () => {});

    // A drawing: bare paper until it arrives.
    const slot: Slot = { image: { texture: getBlankTexture(), rect, blend: 0 }, state: "loading", release: () => {}, usedAt: this.clock };
    this.slots.set(face, slot);
    const url = this.options.small && entry.image.srcSmall ? entry.image.srcSmall : entry.image.src;
    const loaded = (texture: Texture, release: () => void) => {
      // Discarded meanwhile (freed, or the store disposed).
      if (this.slots.get(face) !== slot) {
        release();
        return;
      }
      slot.image = { texture: this.configure(texture), rect, blend: 0 };
      slot.state = "ready";
      slot.release = release;
      this.queueUpload(texture);
      this.options.onChange();
    };
    const failed = () => {
      if (this.slots.get(face) !== slot) return;
      console.warn(`[ARVISTA] Sketch image unavailable: ${url}`);
      const fonts = this.fonts ?? readPageFonts();
      const texture = this.configure(canvasTexture(drawUnavailablePage(fonts, entry.title)));
      slot.image = { texture, rect: FULL_FACE, blend: 0 };
      slot.state = "failed";
      slot.release = () => texture.dispose();
      this.options.onChange();
    };
    loadImageTexture(url, loaded, failed);
    return slot;
  }

  private configure(texture: Texture): Texture {
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = this.anisotropy;
    texture.needsUpdate = true;
    return texture;
  }

  /** Uploads textures to the GPU one at a time while no page is turning, so the first frame that shows one never stalls. */
  private queueUpload(texture: Texture): void {
    this.pendingUploads.push(texture);
    if (!this.uploadTimer) this.uploadTimer = window.setTimeout(this.uploadNext, 60);
  }

  private uploadNext = (): void => {
    this.uploadTimer = 0;
    if (!this.renderer) {
      if (this.pendingUploads.length || this.pendingCreates.length) this.uploadTimer = window.setTimeout(this.uploadNext, 120);
      return;
    }
    if (this.options.isBusy()) {
      this.uploadTimer = window.setTimeout(this.uploadNext, 120);
      return;
    }
    // One piece of work per task: draw a printed page ahead of need, or upload a texture.
    const face = this.pendingCreates.shift();
    if (face !== undefined) {
      if (!this.slots.has(face)) this.create(face);
    } else {
      const texture = this.pendingUploads.shift();
      if (texture && !this.uploaded.has(texture)) {
        this.renderer.initTexture(texture);
        this.uploaded.add(texture);
      }
    }
    if (this.pendingUploads.length || this.pendingCreates.length) this.uploadTimer = window.setTimeout(this.uploadNext, 30);
  };
}

/** Loads an image as a texture, decoding it off the main thread where the browser can (createImageBitmap). */
function loadImageTexture(url: string, onLoad: (texture: Texture, release: () => void) => void, onError: () => void): void {
  if (typeof createImageBitmap === "function") {
    const loader = new ImageBitmapLoader();
    // Bitmaps cannot be flipped on upload, so they are decoded upside down for WebGL's texture origin instead.
    loader.setOptions({ imageOrientation: "flipY", premultiplyAlpha: "none" });
    loader.load(
      url,
      (bitmap) => {
        const texture = new Texture(bitmap);
        texture.flipY = false;
        onLoad(texture, () => {
          texture.dispose();
          bitmap.close();
        });
      },
      undefined,
      onError,
    );
    return;
  }
  new TextureLoader().load(url, (texture) => onLoad(texture, () => texture.dispose()), undefined, onError);
}
