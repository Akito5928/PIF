import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { PdfSession } from "../viewer/pdfSession";
import { FrameStore, retainWindow } from "../viewer/frameStore";
import { StageRenderer } from "../viewer/stage";
import { PlaybackController, browserEnv, type Snapshot } from "../viewer/player";
import {
  SPEEDS,
  TRANSITION_DEFAULT_MS,
  TRANSITION_MAX_MS,
  TRANSITION_MIN_MS,
  TRANSITION_STEP_MS,
  buildTimeline,
  effectiveTransitionMs,
  type LoopSetting,
} from "../viewer/timeline";
import { DEFAULT_EFFECT, EFFECTS, transitionProgress, type EffectId } from "../viewer/effects";
import { computeRenderWidth } from "../viewer/layout";
import { PagesView, type PreviewBackground } from "./PagesView";

type ViewMode = "playback" | "pages";
type PlayMode = "instant" | "flipbook";

export const NOTICE_EFFECTS_REDUCED = "Flipbook effects were reduced because of performance or accessibility settings.";
export const NOTICE_NO_METADATA = "PIF metadata was not found. A default preview timing is being used.";
export const NOTICE_INVALID_METADATA = "PIF metadata is invalid. The PDF can still be viewed as ordinary pages.";
export const NOTICE_NATIVE_PLAYBACK = "Native automatic playback is not guaranteed in ordinary PDF viewers.";

const AHEAD = 4;
const BEHIND = 2;
const transitionOptions: number[] = [];
for (let ms = TRANSITION_MIN_MS; ms <= TRANSITION_MAX_MS; ms += TRANSITION_STEP_MS) transitionOptions.push(ms);

interface Props {
  session: PdfSession;
}

export function Viewer({ session }: Props): JSX.Element {
  const reducedMotion = useMemo(
    () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches,
    [],
  );
  const [view, setView] = useState<ViewMode>("playback");
  const [playMode, setPlayMode] = useState<PlayMode>("instant");
  const [effect, setEffect] = useState<EffectId>(DEFAULT_EFFECT);
  const [transitionMs, setTransitionMs] = useState<number>(TRANSITION_DEFAULT_MS);
  const [speed, setSpeed] = useState<number>(1);
  const [loopSetting, setLoopSetting] = useState<LoopSetting>("follow");
  const [bg, setBg] = useState<PreviewBackground>("checker");
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [reduced, setReduced] = useState(reducedMotion);
  const [renderWidth, setRenderWidth] = useState(0);
  const [upscaled, setUpscaled] = useState(false);

  const hostRef = useRef<HTMLDivElement>(null);
  const stageWrapRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const storeRef = useRef<FrameStore | null>(null);
  const rendererRef = useRef<StageRenderer | null>(null);
  const controllerRef = useRef<PlaybackController | null>(null);
  const lastSnap = useRef<Snapshot | null>(null);
  const retainedFrame = useRef(-1);
  const oneShot = useRef<{ from: number; to: number; start: number } | null>(null);
  const oneShotRaf = useRef<number | null>(null);
  const lastTickAt = useRef<number | null>(null);
  const slowTicks = useRef(0);

  const timeline = useMemo(() => buildTimeline(session.durationsMs), [session]);
  const count = session.pageCount;

  // Effective settings used inside the render callback (kept in a ref: no re-subscription)
  const live = useRef({ playMode, effect, transitionMs, view });
  live.current = { playMode: reduced ? "instant" : playMode, effect, transitionMs, view };

  const simplify3d = (): boolean => {
    const host = hostRef.current;
    return !host || host.clientWidth < 240;
  };

  const present = useCallback(
    (s: Snapshot): void => {
      lastSnap.current = s;
      const store = storeRef.current;
      const renderer = rendererRef.current;
      setFrame((f) => (f === s.frame ? f : s.frame));
      setPlaying((p) => (p === s.playing ? p : s.playing));
      if (barRef.current) {
        const pos = (timeline.starts[s.frame]! + Math.min(s.offsetInFrame, timeline.durations[s.frame]!)) / timeline.total;
        barRef.current.style.width = `${(s.finished ? 1 : pos) * 100}%`;
      }
      if (!store || !renderer) return;
      if (retainedFrame.current !== s.frame) {
        retainedFrame.current = s.frame;
        store.retain(retainWindow(s.frame, count, AHEAD, BEHIND, true));
      }
      const cur = store.peek(s.frame);
      if (!cur) {
        void store.load(s.frame); // keep the previous image until the new one is ready
        return;
      }
      const { playMode: pm, effect: ef, transitionMs: tm } = live.current;
      let from: number | null = null;
      let progress = 1;
      const eff = effectiveTransitionMs(tm, timeline.durations[s.frame]!);
      if (pm === "flipbook") {
        if (s.playing && s.prevFrame !== null) {
          from = s.prevFrame;
          progress = transitionProgress(s.offsetInFrame, eff);
        } else if (!s.playing && oneShot.current && oneShot.current.to === s.frame) {
          from = oneShot.current.from;
          progress = transitionProgress(performance.now() - oneShot.current.start, eff);
          if (progress >= 1) oneShot.current = null;
          else if (oneShotRaf.current === null) {
            oneShotRaf.current = requestAnimationFrame(() => {
              oneShotRaf.current = null;
              if (lastSnap.current) presentRef.current(lastSnap.current);
            });
          }
        }
      }
      const prevBmp = from !== null && progress < 1 ? store.peek(from) : undefined;
      if (prevBmp) {
        renderer.showTransition(cur, prevBmp, ef, progress, { simplify3d: simplify3d() });
        // frame-time guard: persistent slowness falls back to Instant (spec 14.6)
        if (s.playing) {
          if (lastTickAt.current !== null && s.now - lastTickAt.current > 50) slowTicks.current += 1;
          else slowTicks.current = Math.max(0, slowTicks.current - 1);
          lastTickAt.current = s.now;
          if (slowTicks.current >= 10) {
            slowTicks.current = 0;
            setReduced(true);
          }
        }
      } else {
        renderer.showStill(cur);
        lastTickAt.current = null;
      }
    },
    [timeline, count],
  );
  const presentRef = useRef(present);
  presentRef.current = present;

  // playback controller: one per session, survives switching between Playback and Pages
  useEffect(() => {
    const controller = new PlaybackController(timeline, session.loop, browserEnv, (s) => presentRef.current(s));
    controllerRef.current = controller;
    const onVisible = (): void => {
      if (!document.hidden) controller.refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      controller.dispose();
      controllerRef.current = null;
    };
  }, [session, timeline]);

  // stage renderer: bound to the stage element, which only exists in Playback view
  useEffect(() => {
    const host = hostRef.current;
    if (!host || view !== "playback") return;
    const renderer = new StageRenderer(host);
    rendererRef.current = renderer;
    retainedFrame.current = -1;
    controllerRef.current?.refresh();
    return () => {
      if (oneShotRaf.current !== null) cancelAnimationFrame(oneShotRaf.current);
      oneShotRaf.current = null;
      renderer.dispose();
      if (rendererRef.current === renderer) rendererRef.current = null;
    };
  }, [session, view]);

  // render width follows the stage size
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const native = session.pageWidthPt / 0.75;
    let timer: number | undefined;
    const measure = (): void => {
      const w = computeRenderWidth(host.clientWidth || 480, window.devicePixelRatio || 1, native);
      setRenderWidth((prev) => (prev === 0 || Math.abs(w - prev) / prev > 0.2 ? w : prev));
      setUpscaled(host.clientWidth > native * 1.5); // small GIFs stay crisp instead of blurring
    };
    measure();
    const ro = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(measure, 200);
    });
    ro.observe(host);
    return () => {
      window.clearTimeout(timer);
      ro.disconnect();
    };
  }, [session, view]);

  // frame store: one per (session, render width)
  useEffect(() => {
    if (renderWidth === 0 || view !== "playback") return;
    const store = new FrameStore(session.doc, renderWidth, 2);
    storeRef.current = store;
    retainedFrame.current = -1;
    rendererRef.current?.forget();
    const off = store.onReady(() => {
      if (lastSnap.current) presentRef.current(lastSnap.current);
    });
    controllerRef.current?.refresh();
    return () => {
      off();
      store.dispose();
      if (storeRef.current === store) storeRef.current = null;
    };
  }, [session, renderWidth, view]);

  // setting changes
  useEffect(() => {
    controllerRef.current?.setSpeed(speed);
  }, [speed]);
  useEffect(() => {
    controllerRef.current?.setLoop(loopSetting);
  }, [loopSetting]);
  useEffect(() => {
    if (lastSnap.current) presentRef.current(lastSnap.current);
  }, [playMode, effect, transitionMs, reduced, bg]);

  // leaving playback pauses it (the stage is unmounted in Pages mode)
  useEffect(() => {
    if (view === "pages") controllerRef.current?.pause();
  }, [view]);

  const startOneShot = (to: number): void => {
    const from = lastSnap.current?.frame ?? 0;
    if (live.current.playMode === "flipbook" && !controllerRef.current?.isPlaying && from !== to) {
      oneShot.current = { from, to, start: performance.now() };
    }
  };
  const step = (dir: 1 | -1): void => {
    const c = controllerRef.current;
    if (!c) return;
    const to = (c.snapshot.frame + dir + count) % count;
    startOneShot(to);
    if (dir === 1) c.next();
    else c.previous();
  };
  const toggle = (): void => controllerRef.current?.toggle();
  const restart = (): void => controllerRef.current?.restart();
  const fullscreen = (): void => {
    const el = stageWrapRef.current;
    if (el && document.fullscreenEnabled) void el.requestFullscreen?.();
  };
  const choosePlayMode = (m: PlayMode): void => {
    setPlayMode(m);
    if (m === "flipbook") setReduced(false); // an explicit choice overrides the reduced-motion default
  };
  const selectPage = (i: number): void => {
    controllerRef.current?.seekFrame(i);
    setView("playback");
  };
  const onKey = (e: ReactKeyboardEvent): void => {
    if (e.key === " " || e.key === "k") {
      e.preventDefault();
      toggle();
    } else if (e.key === "ArrowRight") step(1);
    else if (e.key === "ArrowLeft") step(-1);
  };

  const notices: string[] = [];
  if (session.metaResult.kind === "missing") notices.push(NOTICE_NO_METADATA);
  if (session.metaResult.kind === "invalid") notices.push(NOTICE_INVALID_METADATA);
  if (reduced && playMode === "flipbook") notices.push(NOTICE_EFFECTS_REDUCED);
  if (reduced && reducedMotion && playMode === "instant") notices.push(NOTICE_EFFECTS_REDUCED);

  const effectsOn = playMode === "flipbook" && !reduced;
  const pct = Math.round(((timeline.starts[frame]! + 0) / timeline.total) * 100);

  return (
    <section className="viewer" aria-label="PIF Viewer" data-testid="viewer">
      <div className="tabs" role="tablist" aria-label="View mode">
        <button role="tab" type="button" aria-selected={view === "playback"} className="tab" onClick={() => setView("playback")} data-testid="tab-playback">
          Playback
        </button>
        <button role="tab" type="button" aria-selected={view === "pages"} className="tab" onClick={() => setView("pages")} data-testid="tab-pages">
          Pages
        </button>
        <span className="tabs-spacer" />
        <label className="inline-field">
          <span>Transparent areas</span>
          <select value={bg} onChange={(e) => setBg(e.target.value as PreviewBackground)} data-testid="preview-bg">
            <option value="checker">Checkerboard</option>
            <option value="white">White</option>
            <option value="black">Black</option>
          </select>
        </label>
      </div>

      {view === "playback" ? (
        <div className="playback">
          <div className={`stage-wrap bg-${bg}`} ref={stageWrapRef} tabIndex={0} onKeyDown={onKey} aria-label="Animation. Space plays or pauses, arrow keys step through frames.">
            <div className="stage-sheet">
              <div
                className={`stage${upscaled ? " is-upscaled" : ""}`}
                ref={hostRef}
                style={{ aspectRatio: `${session.pageWidthPt} / ${session.pageHeightPt}` }}
                data-testid="stage"
              />
              <span className="crop crop-tl" />
              <span className="crop crop-tr" />
              <span className="crop crop-bl" />
              <span className="crop crop-br" />
            </div>
            <div className="folio-line" aria-live="off">
              <span data-testid="frame-counter">
                Frame {frame + 1} / {count}
              </span>
              <span className="muted" data-testid="frame-duration">
                {session.durationsMs[frame]} ms
              </span>
            </div>
          </div>

          <div className="progress-track" role="progressbar" aria-label="Playback progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
            <div className="progress-fill" ref={barRef} />
          </div>

          <div className="controls">
            <button type="button" className="btn primary" onClick={toggle} data-testid="play-button" aria-label={playing ? "Pause" : "Play"}>
              {playing ? "Pause" : "Play"}
            </button>
            <button type="button" className="btn" onClick={() => step(-1)} data-testid="prev-button">
              Previous
            </button>
            <button type="button" className="btn" onClick={() => step(1)} data-testid="next-button">
              Next
            </button>
            <button type="button" className="btn" onClick={restart} data-testid="restart-button">
              Restart
            </button>
            <button type="button" className="btn" onClick={fullscreen} data-testid="fullscreen-button" disabled={typeof document !== "undefined" && !document.fullscreenEnabled}>
              Fullscreen
            </button>
          </div>

          <div className="settings-row">
            <label className="field">
              <span>Speed</span>
              <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} data-testid="speed-select">
                {SPEEDS.map((s) => (
                  <option key={s} value={s}>
                    {s}x
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Loop</span>
              <select value={loopSetting} onChange={(e) => setLoopSetting(e.target.value as LoopSetting)} data-testid="loop-select">
                <option value="follow">Follow source</option>
                <option value="forever">Loop forever</option>
                <option value="once">Play once</option>
              </select>
            </label>
            <div className="field" role="group" aria-label="Playback mode">
              <span>Mode</span>
              <div className="segmented">
                <button type="button" aria-pressed={playMode === "instant"} onClick={() => choosePlayMode("instant")} data-testid="mode-instant">
                  Instant
                </button>
                <button type="button" aria-pressed={playMode === "flipbook"} onClick={() => choosePlayMode("flipbook")} data-testid="mode-flipbook">
                  Flipbook
                </button>
              </div>
            </div>
            <label className="field">
              <span>Effect</span>
              <select value={effect} onChange={(e) => setEffect(e.target.value as EffectId)} disabled={playMode !== "flipbook"} data-testid="effect-select">
                {EFFECTS.map((e) => (
                  <option key={e.id} value={e.id} title={e.hint}>
                    {e.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Effect length</span>
              <select value={transitionMs} onChange={(e) => setTransitionMs(Number(e.target.value))} disabled={playMode !== "flipbook"} data-testid="transition-select">
                {transitionOptions.map((ms) => (
                  <option key={ms} value={ms}>
                    {ms} ms
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="hint" data-testid="effect-state">
            {effectsOn
              ? `Flipbook: ${EFFECTS.find((e) => e.id === effect)?.label}, at most ${transitionMs} ms per frame change. Effects live in the Viewer only; the PDF itself is unchanged.`
              : "Instant: frames switch immediately with the original timing."}
          </p>
        </div>
      ) : (
        <PagesView session={session} current={frame} background={bg} onSelect={selectPage} />
      )}

      {notices.length > 0 && (
        <ul className="notices" data-testid="viewer-notices">
          {notices.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
