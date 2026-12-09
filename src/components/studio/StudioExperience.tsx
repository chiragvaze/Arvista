"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useCapabilities, usePrefersReducedMotion } from "@/lib/museum/clientEnvironment";
import type { QualityTier } from "@/lib/museum/deviceTier";
import { ErrorBoundary } from "@/components/museum/ErrorBoundary";
import { BookController, OPEN_SPREAD } from "@/lib/studio/bookController";
import { FIRST_ENTRY_FACE, layoutBook, leafOfFace, spreadFaces, spreadOfFace, type BookLayout, type FaceContent } from "@/lib/studio/bookModel";
import type { SketchbookEntry } from "@/lib/studio/entries";
import type { SafeArea } from "./StudioCamera";
import { StudioLoading } from "./overlay/StudioLoading";
import { SketchDetails } from "./overlay/SketchDetails";
import { SketchIndex, type IndexItem } from "./overlay/SketchIndex";
import styles from "./studio.module.css";

// three.js and the studio scene load in a separate client-only chunk, only on this page.
const StudioCanvas = dynamic(() => import("./StudioCanvas"), { ssr: false });

/**
 * Development test patterns, loaded only in development builds (or a local test build made with
 * NEXT_PUBLIC_SKETCHBOOK_TEST_PATTERNS=1). Both conditions are replaced at build time, so a production build
 * contains no reference to them.
 */
const loadTestPatterns =
  process.env.NODE_ENV === "development" || process.env.NEXT_PUBLIC_SKETCHBOOK_TEST_PATTERNS === "1"
    ? () => import("@/lib/studio/testPatterns")
    : null;

/** As the museum's loader: a cold first visit compiles shaders for several seconds on integrated graphics. */
const SLOW_LOAD_MS = 25000;
/** The introduction plays once per visit; afterwards the studio opens straight onto the book. */
const INTRO_SEEN = "arvista-studio-intro-seen";
const RETURN_TO_GALLERY = "/?at=next-hall";
const PENDING_NOTICE = "Sketches pending: the artist's scans will be added to this sketchbook soon.";

interface TestPatterns {
  notice: string;
  entries: SketchbookEntry[];
  draw: (index: number) => HTMLCanvasElement;
  thumbnail: (index: number) => string;
}

/**
 * The studio page's interactive part: the 3D desk and sketchbook with its controls. Falls back to a short notice
 * (the sketchbook is listed in plain HTML below it) when WebGL is unavailable or the scene fails.
 */
export function StudioExperience({
  entries,
  pending,
  testPatterns,
}: {
  entries: SketchbookEntry[];
  /** No drawings yet: the book says so. */
  pending: boolean;
  /** Fill the empty book with development test patterns. */
  testPatterns: boolean;
}) {
  const capabilities = useCapabilities();
  const reducedMotion = usePrefersReducedMotion();
  const [failed, setFailed] = useState(false);
  const [patterns, setPatterns] = useState<TestPatterns | null>(null);
  const usePatterns = loadTestPatterns !== null && testPatterns;

  useEffect(() => {
    if (!loadTestPatterns || !testPatterns) return;
    let cancelled = false;
    loadTestPatterns().then((m) => {
      if (!cancelled) {
        setPatterns({ notice: m.TEST_PATTERN_NOTICE, entries: m.testPatternEntries(), draw: m.drawTestPattern, thumbnail: m.testPatternThumbnail });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [testPatterns]);

  const onError = useCallback((error: Error) => {
    console.error("[ARVISTA] Studio unavailable:", error.message);
    setFailed(true);
  }, []);

  const mode = capabilities === null ? "checking" : capabilities.webgl && !failed ? "3d" : "static";
  if (mode === "static") return <StaticStudio />;

  const bookEntries = usePatterns ? patterns?.entries : entries;
  return (
    <section className={styles.stage} aria-label="The artist's studio: an interactive sketchbook">
      {mode === "3d" && capabilities && bookEntries ? (
        <StudioStage
          entries={bookEntries}
          quality={capabilities.quality}
          reducedMotion={reducedMotion}
          notice={usePatterns ? { kind: "test", text: patterns?.notice ?? "" } : pending ? { kind: "pending", text: PENDING_NOTICE } : null}
          drawTestPattern={usePatterns ? patterns?.draw : undefined}
          testThumbnail={usePatterns ? patterns?.thumbnail : undefined}
          onError={onError}
        />
      ) : (
        <StudioLoading visible slow={false} />
      )}
    </section>
  );
}

function StaticStudio() {
  return (
    <section className={styles.staticStudio} aria-labelledby="studio-static-title">
      <p className={styles.eyebrow}>Arvista</p>
      <h1 id="studio-static-title" className={styles.staticTitle}>
        The Studio
      </h1>
      <p className={styles.staticNotice}>The 3D studio could not start on this device, so the sketchbook is shown in a simple view below.</p>
      <div className={styles.staticActions}>
        <a className={styles.primaryButton} href="#sketches">
          View the sketchbook <span aria-hidden="true">→</span>
        </a>
        <Link className={styles.secondaryButton} href="/">
          Return to the gallery
        </Link>
      </div>
    </section>
  );
}

/** What the open book shows, by its drawings (one on each sheet, in order) rather than page numbers. */
function pageLabel(content: FaceContent | undefined, spread: number, drawings: number, sheets: number): string {
  if (content?.kind === "entry") return `Drawing ${content.entry + 1} of ${drawings}`;
  if (content?.kind === "pending") return "Drawings pending";
  return `Sheet ${spread} of ${sheets}`;
}

function faceTitle(content: FaceContent | undefined, entries: readonly SketchbookEntry[]): string | null {
  if (content?.kind === "entry") return entries[content.entry]?.title ?? null;
  return null;
}

function StudioStage({
  entries,
  quality,
  reducedMotion,
  notice,
  drawTestPattern,
  testThumbnail,
  onError,
}: {
  entries: SketchbookEntry[];
  quality: QualityTier;
  reducedMotion: boolean;
  notice: { kind: "test" | "pending"; text: string } | null;
  drawTestPattern?: (index: number) => HTMLCanvasElement;
  testThumbnail?: (index: number) => string;
  onError: (error: Error) => void;
}) {
  const [layout] = useState<BookLayout>(() => layoutBook(entries.length));
  const [controller] = useState(() => new BookController({ leafCount: layout.leafCount, lastSpread: layout.lastSpread, reducedMotion }));
  const ui = useSyncExternalStore(controller.subscribeUi, controller.getUiState, controller.getUiState);
  const [ready, setReady] = useState(false);
  const [slow, setSlow] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [indexOpen, setIndexOpen] = useState(false);
  const safeArea = useRef<SafeArea>({ top: 0, right: 0, bottom: 0, left: 0 });
  const stageRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const detailsRef = useRef<HTMLElement>(null);
  const indexButton = useRef<HTMLButtonElement>(null);
  const detailsButton = useRef<HTMLButtonElement>(null);
  const inView = useRef(true);
  const started = useRef(false);

  useEffect(() => {
    controller.setReducedMotion(reducedMotion);
  }, [controller, reducedMotion]);

  useEffect(() => {
    if (ready) return;
    const timer = window.setTimeout(() => setSlow(true), SLOW_LOAD_MS);
    return () => window.clearTimeout(timer);
  }, [ready]);

  const onReady = useCallback(() => setReady(true), []);

  // Once the first frame is drawn: play the introduction (once per visit), or open at a linked drawing.
  useEffect(() => {
    if (!ready || started.current) return;
    started.current = true;
    let seen = false;
    try {
      seen = window.sessionStorage.getItem(INTRO_SEEN) === "1";
      window.sessionStorage.setItem(INTRO_SEEN, "1");
    } catch {
      // Storage may be unavailable (private modes); the introduction then simply plays.
    }
    const linked = new URLSearchParams(window.location.search).get("sketch");
    const entry = linked ? entries.findIndex((e) => e.id === linked) : -1;
    controller.startIntro({ skip: seen || entry >= 0 || controller.reducedMotion });
    if (entry >= 0) controller.goToSpread(spreadOfFace(layout.entryFaces[entry]));
  }, [controller, entries, layout, ready]);

  // The book is framed in the space the controls leave free (see StudioCamera).
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const measure = () => {
      const s = stage.getBoundingClientRect();
      const top = topRef.current ? topRef.current.getBoundingClientRect().bottom - s.top : 0;
      const bottom = bottomRef.current ? s.bottom - bottomRef.current.getBoundingClientRect().top : 0;
      let right = 0;
      let extraBottom = 0;
      const details = detailsRef.current?.getBoundingClientRect();
      if (details) {
        if (details.left > s.left + s.width / 2) right = s.right - details.left + 12;
        else extraBottom = Math.max(0, s.bottom - details.top - bottom);
      }
      safeArea.current = { top: top + 6, right, bottom: bottom + extraBottom + 6, left: 0 };
      controller.requestFrame();
    };
    const observer = new ResizeObserver(measure);
    for (const element of [stage, topRef.current, bottomRef.current, detailsRef.current]) if (element) observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, [controller, detailsOpen, ui.phase]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const observer = new IntersectionObserver(([entry]) => (inView.current = entry.intersectionRatio >= 0.5), { threshold: [0, 0.5, 1] });
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  const closeIndex = useCallback((returnFocus: boolean) => {
    setIndexOpen(false);
    if (returnFocus) indexButton.current?.focus();
  }, []);

  // Keyboard: arrows turn pages, Home and End go to the first and last drawing, Escape steps back out
  // (introduction, index, close-up). Only while the studio is in view and focus is not in a text field.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      if ((event.target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable='true']")) return;
      if (!inView.current) return;
      if (controller.phase === "intro" && event.key !== "Tab" && event.key !== "Shift") {
        controller.skipIntro();
        if (event.key === "Escape" || event.key.startsWith("Arrow")) event.preventDefault();
        return;
      }
      switch (event.key) {
        case "ArrowRight":
          if (controller.next()) event.preventDefault();
          break;
        case "ArrowLeft":
          if (controller.previous()) event.preventDefault();
          break;
        case "Home":
          if (controller.phase === "open") {
            controller.goToSpread(OPEN_SPREAD);
            event.preventDefault();
          }
          break;
        case "End":
          if (controller.phase === "open") {
            controller.goToSpread(controller.lastSpread);
            event.preventDefault();
          }
          break;
        case "Escape":
          if (indexOpen) closeIndex(true);
          else if (controller.cameraMode.startsWith("inspect")) controller.inspect(null);
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [closeIndex, controller, indexOpen]);

  // The drawings are on the fronts of the sheets: the open book shows one, on the current page below the wire (the
  // turned page above it is the blank back of the sheet before).
  const { lower } = spreadFaces(ui.spread);
  const lowerContent = layout.faces[lower];
  const sheets = layout.leafCount - 1;
  const shownFaces =
    ui.spread >= OPEN_SPREAD && lowerContent ? [{ sheet: leafOfFace(lower, layout.leafCount) ?? ui.spread, content: lowerContent }] : [];
  const titles = shownFaces.map(({ content }) => faceTitle(content, entries)).filter(Boolean) as string[];
  const label = pageLabel(lowerContent, ui.spread, entries.length, sheets);
  const announcement = `${label}${titles.length ? `: ${titles.join(", ")}` : ""}`;

  const indexItems = useMemo<IndexItem[]>(() => {
    if (!indexOpen) return [];
    const items: IndexItem[] = [];
    if (entries.length === 0) items.push({ label: "Drawings pending", sheet: 1, spread: spreadOfFace(FIRST_ENTRY_FACE) });
    entries.forEach((entry, i) => {
      const face = layout.entryFaces[i];
      const thumbnail = entry.image?.srcThumbnail ?? entry.image?.srcSmall ?? (entry.testPattern && testThumbnail ? testThumbnail(entry.testPattern.index) : undefined);
      items.push({ label: entry.title, sheet: leafOfFace(face, layout.leafCount) ?? i + 1, spread: spreadOfFace(face), entry, thumbnail });
    });
    return items;
  }, [entries, indexOpen, layout, testThumbnail]);

  const open = ui.phase === "open";
  const inspecting = ui.cameraMode === "inspect-lower" || ui.cameraMode === "inspect-upper";

  return (
    <div
      ref={stageRef}
      className={styles.stageInner}
      onPointerDownCapture={() => {
        if (controller.phase === "intro") controller.skipIntro();
      }}
    >
      <div className={styles.canvas} data-book-input>
        {/* StudioCanvas has a boundary of its own, but a chunk that fails to download throws before it exists. */}
        <ErrorBoundary fallback={null} onError={onError}>
          <StudioCanvas
            controller={controller}
            layout={layout}
            entries={entries}
            quality={quality}
            drawTestPattern={drawTestPattern}
            safeArea={safeArea}
            onReady={onReady}
            onError={onError}
          />
        </ErrorBoundary>
        {/* Over the open book (placed by the Sketchbook): drags there turn pages instead of scrolling. */}
        <div className={styles.touchZone} data-book-touch aria-hidden="true" />
      </div>

      <header ref={topRef} className={styles.topBar}>
        <Link className={styles.backLink} href={RETURN_TO_GALLERY}>
          <span aria-hidden="true">←</span> Gallery
        </Link>
        <div className={styles.heading}>
          <p className={styles.eyebrow}>The studio</p>
          <h1 className={styles.title}>Sketchbook</h1>
        </div>
        <div className={styles.topActions}>
          <button
            ref={indexButton}
            type="button"
            className={styles.textButton}
            aria-expanded={indexOpen}
            aria-controls="sketch-index"
            disabled={!ready}
            onClick={() => setIndexOpen((v) => !v)}
          >
            Index
          </button>
          {ui.phase === "closed" ? (
            <button type="button" className={styles.textButton} onClick={() => controller.open()}>
              Open sketchbook
            </button>
          ) : (
            <button type="button" className={styles.textButton} disabled={!open} onClick={() => controller.close()}>
              Close book
            </button>
          )}
        </div>
        {notice && (
          <p className={styles.notice} data-kind={notice.kind}>
            {notice.text}
          </p>
        )}
      </header>

      {indexOpen && (
        <SketchIndex
          items={indexItems}
          currentSpread={ui.spread}
          onSelect={(spread) => {
            if (controller.phase === "closed") controller.open();
            controller.skipIntro();
            controller.goToSpread(spread);
            closeIndex(true);
          }}
          onClose={() => closeIndex(true)}
        />
      )}

      {detailsOpen && open && (
        <SketchDetails
          ref={detailsRef}
          faces={shownFaces}
          entries={entries}
          onClose={() => {
            setDetailsOpen(false);
            detailsButton.current?.focus();
          }}
        />
      )}

      <div ref={bottomRef} className={styles.bottom}>
        {ui.phase === "intro" ? (
          <button type="button" className={styles.secondaryButton} onClick={() => controller.skipIntro()}>
            Skip introduction
          </button>
        ) : ui.phase === "closed" ? (
          <div className={styles.closedCard}>
            <p className={styles.closedText}>The sketchbook is closed on the desk.</p>
            <div className={styles.closedActions}>
              <button type="button" className={styles.primaryButton} onClick={() => controller.open()}>
                Open the sketchbook
              </button>
              <Link className={styles.secondaryButton} href={RETURN_TO_GALLERY}>
                Return to the gallery
              </Link>
            </div>
          </div>
        ) : (
          <nav className={styles.controls} aria-label="Sketchbook pages">
            <button type="button" className={styles.pageButton} disabled={!open || ui.spread <= OPEN_SPREAD} onClick={() => controller.previous()}>
              <span aria-hidden="true">←</span> Previous
            </button>
            <div className={styles.caption}>
              <p className={styles.pages}>{label}</p>
              {titles.length > 0 && <p className={styles.captionTitles}>{titles.join(" · ")}</p>}
            </div>
            <button
              type="button"
              className={styles.pageButton}
              disabled={!open || ui.spread >= ui.lastSpread}
              onClick={() => controller.next()}
            >
              Next <span aria-hidden="true">→</span>
            </button>
            <div className={styles.secondaryControls}>
              <button
                ref={detailsButton}
                type="button"
                className={styles.textButton}
                aria-expanded={detailsOpen}
                aria-controls="sketch-details"
                onClick={() => setDetailsOpen((v) => !v)}
              >
                Details
              </button>
              <button
                type="button"
                className={styles.textButton}
                aria-pressed={inspecting}
                disabled={!open}
                onClick={() => controller.inspect(inspecting ? null : "lower")}
              >
                {inspecting ? "Whole book" : "Look closer"}
              </button>
            </div>
          </nav>
        )}
      </div>

      <p className={styles.visuallyHidden} aria-live="polite">
        {ready && ui.phase !== "intro" ? announcement : ""}
      </p>
      <StudioLoading visible={!ready} slow={slow} />
    </div>
  );
}
