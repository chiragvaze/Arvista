"use client";

import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { createMotionStore } from "@/lib/museum/motion";
import { galleryLayout } from "@/lib/museum/galleryLayout";
import { useCapabilities, usePrefersReducedMotion } from "@/lib/museum/clientEnvironment";
import {
  CHAPTERS,
  SCROLL_VH_PER_UNIT,
  TIMELINE_LENGTH,
  chapterAt,
  createMuseumTimeline,
  nextChapterAfter,
  scrollOffsetFor,
  type Chapter,
} from "@/lib/museum/scrollTimeline";
import { ARTIST, GALLERY } from "@/content/site";
import { EntranceHero } from "./overlay/EntranceHero";
import { PaintingInformation } from "./overlay/PaintingInformation";
import { ArtistFinale, type StudioEntrance } from "./overlay/ArtistFinale";
import { ChapterNav } from "./overlay/ChapterNav";
import { LoadingScreen } from "./overlay/LoadingScreen";
import { ErrorBoundary } from "./ErrorBoundary";
import styles from "./overlay/overlay.module.css";

// three.js and the scene graph load in a separate client-only chunk.
const MuseumCanvas = dynamic(() => import("./MuseumCanvas"), { ssr: false });

/**
 * When the loading screen offers the collection without 3D. A first visit compiles every shader from cold,
 * which takes 12–20 s on an Intel UHD 620 (about 12 s on an idle machine, up to 20 s with background load),
 * so the notice waits beyond that: it is for a load that has genuinely stalled, not a normal first visit.
 */
const SLOW_LOAD_MS = 25000;

const STUDIO_PATH = "/studio";
/** The walk on through the final archway when the visitor enters the studio (skippable with any key or click). */
const EXIT_SECONDS = 1.5;
/** If the studio has not opened by then (e.g. offline), the gallery is given back. */
const LEAVE_FALLBACK_MS = 8000;

/**
 * Where a visitor arriving from the studio starts: /?at=<painting id>, or /?at=next-hall for the end of the walk.
 * Read once and removed from the address, so a reload starts as usual.
 */
function takeArrival(): string | null {
  const url = new URL(window.location.href);
  const at = url.searchParams.get("at");
  if (at === null) return null;
  url.searchParams.delete("at");
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  return at;
}

/**
 * Orchestrates the walkthrough: a tall scroll track with a sticky stage holding
 * the 3D canvas and the HTML overlays. Falls back to a static entrance when
 * WebGL is unavailable or the scene fails. When `studioOpen`, the closing card leads on to the studio.
 */
export function MuseumExperience({ studioOpen = false }: { studioOpen?: boolean }) {
  const [store] = useState(createMotionStore);
  const router = useRouter();
  const capabilities = useCapabilities();
  const reducedMotion = usePrefersReducedMotion();
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const [slow, setSlow] = useState(false);
  const [chapter, setChapter] = useState(CHAPTERS[0].id);

  const trackRef = useRef<HTMLDivElement>(null);
  const heroRef = useRef<HTMLDivElement>(null);
  const finaleRef = useRef<HTMLElement>(null);
  const panelRefs = useRef<(HTMLElement | null)[]>([]);
  const progressRef = useRef<HTMLSpanElement>(null);
  const timelineRef = useRef<gsap.core.Timeline | null>(null);
  const arrival = useRef<string | null | undefined>(undefined);
  const arrivalFocus = useRef<(() => void) | null>(null);

  const mode = capabilities === null ? "checking" : capabilities.webgl && !failed ? "3d" : "static";

  useEffect(() => {
    if (mode !== "3d") return;
    const track = trackRef.current;
    const hero = heroRef.current;
    const finale = finaleRef.current;
    const progress = progressRef.current;
    const panels = galleryLayout.map((_, i) => panelRefs.current[i]);
    if (!track || !hero || !finale || !progress || panels.some((p) => !p)) return;
    const museum = createMuseumTimeline({
      store,
      track,
      hero,
      finale,
      panels: panels as HTMLElement[],
      progress,
      reducedMotion,
      onTime: (time) => setChapter(chapterAt(time)),
    });
    timelineRef.current = museum.timeline;
    store.notify();

    // Arriving from the studio: start at that point of the walk, cutting straight to it rather than catching up.
    // Done on the next frame, once Next.js has set the scroll position after the navigation, and after measuring
    // the track (ScrollTrigger otherwise measures it only once the page has finished loading).
    arrival.current ??= takeArrival();
    const target = CHAPTERS.find((c) => c.id === arrival.current);
    const arrive = target
      ? requestAnimationFrame(() => {
          museum.timeline.scrollTrigger?.refresh();
          window.scrollTo({ top: scrollOffsetFor(museum.timeline, target.time), behavior: "instant" });
          ScrollTrigger.update();
          museum.timeline.scrollTrigger?.getTween()?.progress(1);
          // Chapters are [entrance, painting 1 … painting n, next hall]; focus lands on the heading shown there.
          const index = CHAPTERS.indexOf(target);
          const container = index === 0 ? hero : index === CHAPTERS.length - 1 ? finale : panels[index - 1];
          const heading = container?.querySelector<HTMLElement>("h1, h2");
          if (container && heading) arrivalFocus.current = focusWhenShown(heading, container);
        })
      : 0;
    // Kept through React's development re-run of this effect, then dropped.
    const consumed = window.setTimeout(() => (arrival.current = null), 100);
    return () => {
      cancelAnimationFrame(arrive);
      window.clearTimeout(consumed);
      arrivalFocus.current?.();
      museum.dispose();
      timelineRef.current = null;
    };
  }, [mode, reducedMotion, store]);

  // Without 3D, an arrival from the studio goes to that painting in the collection (or the artist section).
  useEffect(() => {
    if (mode !== "static") return;
    const at = takeArrival();
    if (!at) return;
    document.getElementById(at === "next-hall" ? "artist" : `artwork-${at}`)?.scrollIntoView();
  }, [mode]);

  // ---------- Leaving for the studio ----------
  const [leaving, setLeaving] = useState(false);
  const exitTween = useRef<gsap.core.Tween | null>(null);
  const leaveTimer = useRef(0);
  const fallbackTimer = useRef(0);
  const goToStudio = useCallback(() => {
    window.clearTimeout(leaveTimer.current);
    router.push(STUDIO_PATH);
  }, [router]);
  const enterStudio = useCallback(() => {
    setLeaving(true);
    window.clearTimeout(fallbackTimer.current);
    fallbackTimer.current = window.setTimeout(() => {
      exitTween.current?.kill();
      gsap.set(store.values, { exit: 0 });
      store.notify();
      setLeaving(false);
    }, LEAVE_FALLBACK_MS);
    if (reducedMotion || !timelineRef.current) {
      leaveTimer.current = window.setTimeout(goToStudio, 250);
      return;
    }
    // The camera walks on toward the bright apse while the screen fills with the studio's daylight.
    exitTween.current = gsap.to(store.values, { exit: 1, duration: EXIT_SECONDS, ease: "power2.in", onUpdate: () => store.notify() });
    leaveTimer.current = window.setTimeout(goToStudio, EXIT_SECONDS * 1000 - 150);
  }, [goToStudio, reducedMotion, store]);
  const onEnterStudio = useCallback(
    (event: MouseEvent<HTMLAnchorElement>) => {
      // Let modified clicks (new tab or window) follow the link as usual.
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      if (leaving) goToStudio();
      else enterStudio();
    },
    [enterStudio, goToStudio, leaving],
  );
  const prefetchStudio = useCallback(() => router.prefetch(STUDIO_PATH), [router]);
  // Fetch the studio ahead as the closing card comes into view, not while the gallery itself is loading.
  useEffect(() => {
    if (studioOpen && chapter === "next-hall") prefetchStudio();
  }, [chapter, prefetchStudio, studioOpen]);
  // While walking on, any key or click goes straight to the studio.
  useEffect(() => {
    if (!leaving) return;
    const skip = (event: Event) => {
      if (event instanceof KeyboardEvent && (event.key === "Tab" || event.key === "Shift")) return;
      goToStudio();
    };
    window.addEventListener("keydown", skip);
    window.addEventListener("pointerdown", skip);
    return () => {
      window.removeEventListener("keydown", skip);
      window.removeEventListener("pointerdown", skip);
    };
  }, [goToStudio, leaving]);
  useEffect(
    () => () => {
      exitTween.current?.kill();
      window.clearTimeout(leaveTimer.current);
      window.clearTimeout(fallbackTimer.current);
    },
    [],
  );
  const studio: StudioEntrance | undefined = studioOpen
    ? { href: STUDIO_PATH, onEnter: onEnterStudio, onIntent: prefetchStudio }
    : undefined;

  useEffect(() => {
    if (mode !== "3d" || ready) return;
    const timer = window.setTimeout(() => setSlow(true), SLOW_LOAD_MS);
    return () => window.clearTimeout(timer);
  }, [mode, ready]);

  const goTo = useCallback(
    (time: number) => {
      const tl = timelineRef.current;
      if (!tl) return;
      window.scrollTo({ top: scrollOffsetFor(tl, time), behavior: reducedMotion ? "auto" : "smooth" });
    },
    [reducedMotion],
  );
  const onSelectChapter = useCallback((c: Chapter) => goTo(c.time), [goTo]);

  // The Previous and Next buttons belong to the panel they leave, which the timeline hides on the way (and the
  // browser then drops focus to the page). Keyboard users are taken to the heading of where they arrive.
  const cancelFocus = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelFocus.current?.(), []);
  const goToChapter = useCallback(
    (c: Chapter, keyboard: boolean) => {
      cancelFocus.current?.();
      cancelFocus.current = null;
      goTo(c.time);
      if (!keyboard) return;
      // Chapters are [entrance, painting 1 … painting n, next hall].
      const index = CHAPTERS.indexOf(c);
      const container =
        index === 0 ? heroRef.current : index === CHAPTERS.length - 1 ? finaleRef.current : panelRefs.current[index - 1];
      const heading = container?.querySelector<HTMLElement>("h1, h2");
      if (container && heading) cancelFocus.current = focusWhenShown(heading, container);
    },
    [goTo],
  );
  const onReady = useCallback(() => setReady(true), []);
  const onError = useCallback((error: Error) => {
    console.error("[ARVISTA] 3D scene unavailable:", error.message);
    setFailed(true);
  }, []);

  if (mode === "static") {
    return (
      <section className={styles.staticEntrance} aria-labelledby="static-title">
        <h1 id="static-title" className={styles.heroTitle}>
          {GALLERY.name}
          <span className={styles.heroSubtitle}>{GALLERY.subtitle}</span>
        </h1>
        <span className={styles.heroRule} aria-hidden="true" />
        <p className={styles.heroAttribution}>{ARTIST.attribution}</p>
        <p className={styles.heroTagline}>{GALLERY.tagline}</p>
        <p className={styles.staticNotice}>
          The 3D gallery could not start on this device, so the collection is shown in a simple view below.
        </p>
        <a className={styles.panelNext} href="#collection">
          View the collection <span aria-hidden="true">→</span>
        </a>
      </section>
    );
  }

  const total = galleryLayout.length;
  return (
    <section
      ref={trackRef}
      className={styles.track}
      style={{ height: `${TIMELINE_LENGTH * SCROLL_VH_PER_UNIT}vh` }}
      aria-label="3D museum walkthrough. Scroll to walk through the gallery, or use the walkthrough navigation."
    >
      <div className={styles.stage}>
        {mode === "3d" && capabilities && (
          <div className={styles.canvas}>
            {/* MuseumCanvas has a boundary of its own, but a chunk that fails to download throws before it exists. */}
            <ErrorBoundary fallback={null} onError={onError}>
              <MuseumCanvas store={store} quality={capabilities.quality} onReady={onReady} onError={onError} />
            </ErrorBoundary>
          </div>
        )}
        <div className={styles.vignette} aria-hidden="true" />
        <EntranceHero ref={heroRef} />
        {galleryLayout.map(({ painting }, i) => {
          const next = nextChapterAfter(i);
          // Chapters are [entrance, painting 1 … painting n, next hall]; painting i is chapter i + 1.
          const previous = CHAPTERS[i];
          return (
            <PaintingInformation
              key={painting.id}
              ref={(el) => {
                panelRefs.current[i] = el;
              }}
              painting={painting}
              number={i + 1}
              total={total}
              previousLabel={i === 0 ? "Entrance" : "Previous"}
              continueLabel={next.id === "next-hall" ? "Continue" : "Next painting"}
              onPrevious={(keyboard) => goToChapter(previous, keyboard)}
              onContinue={(keyboard) => goToChapter(next, keyboard)}
            />
          );
        })}
        <ArtistFinale ref={finaleRef} studio={studio} />
        <ChapterNav chapters={CHAPTERS} active={chapter} onSelect={onSelectChapter} progressRef={progressRef} />
        <a className={styles.collectionLink} href="#collection">
          View collection
        </a>
        <LoadingScreen visible={!ready} slow={slow} />
        {studioOpen && (
          <>
            <div className={styles.studioFade} data-active={leaving} aria-hidden="true" />
            <p className={styles.visuallyHidden} role="status">
              {leaving ? "Entering the studio" : ""}
            </p>
          </>
        )}
      </div>
    </section>
  );
}

/** Inputs that mean the visitor has taken over, so a pending focus move no longer applies. */
const TAKE_OVER_EVENTS = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

/**
 * Focuses `target` as soon as `container` is shown (the scroll timeline reveals it by writing its inline
 * style), without scrolling, since the scroll position drives the camera. Gives up if the visitor scrolls,
 * touches, clicks or presses a key first. Returns a function that cancels it.
 */
function focusWhenShown(target: HTMLElement, container: HTMLElement): () => void {
  const observer = new MutationObserver(() => tryFocus());
  const cancel = () => {
    observer.disconnect();
    for (const type of TAKE_OVER_EVENTS) window.removeEventListener(type, cancel, true);
  };
  const tryFocus = () => {
    if (getComputedStyle(container).visibility !== "visible") return;
    target.focus({ preventScroll: true });
    cancel();
  };
  observer.observe(container, { attributes: true, attributeFilter: ["style"] });
  for (const type of TAKE_OVER_EVENTS) window.addEventListener(type, cancel, { capture: true, passive: true });
  tryFocus();
  return cancel;
}
