import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { PdfSession } from "../viewer/pdfSession";
import { FrameStore, retainWindow } from "../viewer/frameStore";
import { StageRenderer } from "../viewer/stage";
import { PlaybackController, browserEnv, type Snapshot } from "../viewer/player";
import { SPEEDS, buildTimeline, type LoopSetting } from "../viewer/timeline";
import { computeRenderWidth } from "../viewer/layout";
import { PagesView, type PreviewBackground } from "./PagesView";
import { ScrollView } from "./ScrollView";

type ViewMode = "playback" | "pages";
type PlayMode = "scroll" | "instant";

export const NOTICE_NO_METADATA = "PIF metadata was not found. A default preview timing is being used.";
export const NOTICE_INVALID_METADATA = "PIF metadata is invalid. The PDF can still be viewed as ordinary pages.";
export const NOTICE_NATIVE_PLAYBACK = "Native automatic playback is not guaranteed in ordinary PDF viewers.";
export const NOTICE_REDUCED_MOTION = "Automatic scrolling was reduced because your system prefers reduced motion. Instant mode is selected.";

const AHEAD = 4;
const BEHIND = 2;

interface Props { session: PdfSession; }

export function Viewer({ session }: Props): JSX.Element {
  const reducedMotion = useMemo(
    () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches,
    [],
  );
  const [view, setView] = useState<ViewMode>("playback");
  const [playMode, setPlayMode] = useState<PlayMode>(reducedMotion ? "instant" : "scroll");
  const [speed, setSpeed] = useState<number>(1);
  const [loopSetting, setLoopSetting] = useState<LoopSetting>("follow");
  const [bg, setBg] = useState<PreviewBackground>("checker");
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [renderWidth, setRenderWidth] = useState(0);
  const [upscaled, setUpscaled] = useState(false);

  const hostRef = useRef<HTMLDivElement>(null);
  const stageWrapRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<HTMLElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const storeRef = useRef<FrameStore | null>(null);
  const rendererRef = useRef<StageRenderer | null>(null);
  const controllerRef = useRef<PlaybackController | null>(null);
  const lastSnap = useRef<Snapshot | null>(null);
  const retainedFrame = useRef(-1);
  const timeline = useMemo(() => buildTimeline(session.durationsMs), [session]);
  const count = session.pageCount;

  const present = useCallback((s: Snapshot): void => {
    lastSnap.current = s;
    setElapsed(e => Math.abs(e - s.elapsed) < 0.5 ? e : s.elapsed);
    setFrame(f => f === s.frame ? f : s.frame);
    setPlaying(p => p === s.playing ? p : s.playing);
    if (barRef.current) {
      const pos = (timeline.starts[s.frame]! + Math.min(s.offsetInFrame, timeline.durations[s.frame]!)) / timeline.total;
      barRef.current.style.width = `${(s.finished ? 1 : pos) * 100}%`;
    }
    if (playMode !== "instant" || view !== "playback") return;
    const store = storeRef.current;
    const renderer = rendererRef.current;
    if (!store || !renderer) return;
    if (retainedFrame.current !== s.frame) {
      retainedFrame.current = s.frame;
      store.retain(retainWindow(s.frame, count, AHEAD, BEHIND, true));
    }
    const bitmap = store.peek(s.frame);
    if (!bitmap) { void store.load(s.frame); return; }
    renderer.showStill(bitmap);
  }, [timeline, count, playMode, view]);

  const presentRef = useRef(present);
  presentRef.current = present;

  useEffect(() => {
    const controller = new PlaybackController(timeline, session.loop, browserEnv, s => presentRef.current(s));
    controllerRef.current = controller;
    const onVisible = (): void => { if (!document.hidden) controller.refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      controller.dispose();
      controllerRef.current = null;
    };
  }, [session, timeline]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || view !== "playback" || playMode !== "instant") return;
    const renderer = new StageRenderer(host);
    rendererRef.current = renderer;
    retainedFrame.current = -1;
    controllerRef.current?.refresh();
    return () => {
      renderer.dispose();
      if (rendererRef.current === renderer) rendererRef.current = null;
    };
  }, [session, view, playMode]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || view !== "playback" || playMode !== "instant") return;
    const native = session.pageWidthPt / 0.75;
    let timer: number | undefined;
    const measure = (): void => {
      const width = computeRenderWidth(host.clientWidth || 480, window.devicePixelRatio || 1, native);
      setRenderWidth(prev => prev === 0 || Math.abs(width - prev) / prev > 0.2 ? width : prev);
      setUpscaled(host.clientWidth > native * 1.5);
    };
    measure();
    const ro = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(measure, 200);
    });
    ro.observe(host);
    return () => { window.clearTimeout(timer); ro.disconnect(); };
  }, [session, view, playMode]);

  useEffect(() => {
    if (renderWidth === 0 || view !== "playback" || playMode !== "instant") return;
    const store = new FrameStore(session.doc, renderWidth, 2);
    storeRef.current = store;
    retainedFrame.current = -1;
    rendererRef.current?.forget();
    const off = store.onReady(() => { if (lastSnap.current) presentRef.current(lastSnap.current); });
    controllerRef.current?.refresh();
    return () => {
      off();
      store.dispose();
      if (storeRef.current === store) storeRef.current = null;
    };
  }, [session, renderWidth, view, playMode]);

  useEffect(() => { controllerRef.current?.setSpeed(speed); }, [speed]);
  useEffect(() => { controllerRef.current?.setLoop(loopSetting); }, [loopSetting]);
  useEffect(() => { if (lastSnap.current) presentRef.current(lastSnap.current); }, [bg, playMode, view]);

  useEffect(() => {
    if (view === "pages") controllerRef.current?.pause();
  }, [view]);

  const step = (direction: 1 | -1): void => {
    const c = controllerRef.current;
    if (!c) return;
    if (direction > 0) c.next();
    else c.previous();
  };
  const toggle = (): void => controllerRef.current?.toggle();
  const restart = (): void => controllerRef.current?.restart();
  const fullscreen = (): void => {
    const el = stageWrapRef.current ?? viewerRef.current;
    if (el && document.fullscreenEnabled) void el.requestFullscreen?.();
  };
  const selectPage = (index: number): void => {
    controllerRef.current?.seekFrame(index);
    setView("playback");
  };
  const manualScroll = (elapsed: number): void => {
    const c = controllerRef.current;
    if (!c) return;
    c.pause();
    c.seekElapsed(elapsed);
  };
  const onKey = (e: ReactKeyboardEvent): void => {
    if ((e.target instanceof HTMLElement && e.target.closest("button, select, input, textarea")) || e.defaultPrevented) return;
    if (e.key === " " || e.key.toLowerCase() === "k") {
      e.preventDefault();
      toggle();
    } else if (e.key === "ArrowRight") step(1);
    else if (e.key === "ArrowLeft") step(-1);
  };

  const notices: string[] = [];
  if (session.metaResult.kind === "missing") notices.push(NOTICE_NO_METADATA);
  if (session.metaResult.kind === "invalid") notices.push(NOTICE_INVALID_METADATA);
  if (reducedMotion && playMode === "instant") notices.push(NOTICE_REDUCED_MOTION);
  const pct = Math.round(((timeline.starts[frame]! + (lastSnap.current?.offsetInFrame ?? 0)) / timeline.total) * 100);

  return (
    <section ref={viewerRef} className="viewer" aria-label="PIF Viewer" data-testid="viewer">
      <div className="tabs" role="tablist" aria-label="View mode">
        <button role="tab" type="button" aria-selected={view === "playback"} className="tab" onClick={() => setView("playback")} data-testid="tab-playback">Playback</button>
        <button role="tab" type="button" aria-selected={view === "pages"} className="tab" onClick={() => setView("pages")} data-testid="tab-pages">Pages</button>
        <span className="tabs-spacer" />
        <label className="inline-field">
          <span>Transparent areas</span>
          <select value={bg} onChange={e => setBg(e.target.value as PreviewBackground)} data-testid="preview-bg">
            <option value="checker">Checkerboard</option><option value="white">White</option><option value="black">Black</option>
          </select>
        </label>
      </div>
      {view === "playback" ? (
        <div className="playback" onKeyDown={onKey}>
          {playMode === "scroll" ? (
            <ScrollView doc={session.doc} timeline={timeline} elapsed={elapsed} playing={playing} background={bg} onManualScroll={manualScroll} />
          ) : (
            <div className={`stage-wrap bg-${bg}`} ref={stageWrapRef} tabIndex={0} aria-label="Animation. Space plays or pauses, arrow keys step through frames.">
              <div className="stage-sheet">
                <div className={`stage${upscaled ? " is-upscaled" : ""}`} ref={hostRef} style={{ aspectRatio: `${session.pageWidthPt} / ${session.pageHeightPt}` }} data-testid="stage" />
                <span className="crop crop-tl" /><span className="crop crop-tr" /><span className="crop crop-bl" /><span className="crop crop-br" />
              </div>
              <div className="folio-line"><span data-testid="frame-counter">Frame {frame + 1} / {count}</span><span className="muted" data-testid="frame-duration">{session.durationsMs[frame]} ms</span></div>
            </div>
          )}
          {playMode === "scroll" ? <div className="scroll-folio" data-testid="frame-counter">Frame {frame + 1} / {count}<span data-testid="frame-duration">{session.durationsMs[frame]} ms</span></div> : null}
          <div className="progress-track" role="progressbar" aria-label="Playback progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><div className="progress-fill" ref={barRef} /></div>
          <div className="controls">
            <button type="button" className="btn primary" onClick={toggle} data-testid="play-button" aria-label={playing ? "Pause" : "Play"}>{playing ? "Pause" : "Play"}</button>
            <button type="button" className="btn" onClick={() => step(-1)} data-testid="prev-button">Previous</button>
            <button type="button" className="btn" onClick={() => step(1)} data-testid="next-button">Next</button>
            <button type="button" className="btn" onClick={restart} data-testid="restart-button">Restart</button>
            <button type="button" className="btn" onClick={fullscreen} data-testid="fullscreen-button" disabled={typeof document !== "undefined" && !document.fullscreenEnabled}>Fullscreen</button>
          </div>
          <div className="settings-row">
            <label className="field"><span>Speed</span><select value={speed} onChange={e => setSpeed(Number(e.target.value))} data-testid="speed-select">{SPEEDS.map(s => <option key={s} value={s}>{s}x</option>)}</select></label>
            <label className="field"><span>Loop</span><select value={loopSetting} onChange={e => setLoopSetting(e.target.value as LoopSetting)} data-testid="loop-select"><option value="follow">Follow source</option><option value="forever">Loop forever</option><option value="once">Play once</option></select></label>
            <div className="field" role="group" aria-label="Playback mode"><span>Mode</span><div className="segmented">
              <button type="button" aria-pressed={playMode === "scroll"} onClick={() => setPlayMode("scroll")} data-testid="mode-scroll">Scroll</button>
              <button type="button" aria-pressed={playMode === "instant"} onClick={() => setPlayMode("instant")} data-testid="mode-instant">Instant</button>
            </div></div>
          </div>
          <p className="hint" data-testid="playback-state">{playMode === "scroll" ? "Scroll: the actual PDF pages move continuously in the built-in viewer. Manual scrolling pauses playback." : "Instant: PDF pages switch immediately with the original frame timing."}</p>
        </div>
      ) : <PagesView session={session} current={frame} background={bg} onSelect={selectPage} />}
      {notices.length > 0 && <ul className="notices" data-testid="viewer-notices">{notices.map(n => <li key={n}>{n}</li>)}</ul>}
    </section>
  );
}
