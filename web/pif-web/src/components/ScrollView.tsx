import { useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import type { Timeline } from "../viewer/timeline";
import { frameAt } from "../viewer/timeline";

interface Props {
  doc: PDFDocumentProxy;
  timeline: Timeline;
  elapsed: number;
  playing: boolean;
  background: "checker" | "white" | "black";
  onManualScroll: (elapsed: number) => void;
}

interface PageSize { width: number; height: number; }
const GAP = 22;
const OVERSCAN = 2;

function PdfPage({ doc, index, width, height }: { doc: PDFDocumentProxy; index: number; width: number; height: number }): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let task: RenderTask | null = null;
    let cancelled = false;
    let pageRef: Awaited<ReturnType<PDFDocumentProxy["getPage"]>> | null = null;
    const run = async (): Promise<void> => {
      try {
        const page = await doc.getPage(index + 1);
        pageRef = page;
        if (cancelled) { page.cleanup(); return; }
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: width / base.width });
        const canvas = canvasRef.current;
        if (!canvas) return;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        canvas.width = Math.max(1, Math.round(viewport.width * dpr));
        canvas.height = Math.max(1, Math.round(viewport.height * dpr));
        canvas.style.width = "100%";
        canvas.style.height = "100%";
        const ctx = canvas.getContext("2d", { alpha: true });
        if (!ctx) return;
        task = page.render({ canvasContext: ctx, viewport: page.getViewport({ scale: (width / base.width) * dpr }), background: "rgba(0,0,0,0)" });
        await task.promise;
        page.cleanup();
      } catch (error) {
        if (!(error && typeof error === "object" && (error as {name?: string}).name === "RenderingCancelledException")) {
          console.error("PIF PDF page render failed", error);
        }
      }
    };
    void run();
    return () => { cancelled = true; task?.cancel(); pageRef?.cleanup(); };
  }, [doc, index, width]);
  return <canvas ref={canvasRef} className="scroll-page-canvas" aria-label={`PDF page ${index + 1}`} style={{ width: "100%", height }} />;
}

/** Continuous, virtualized rendering of the actual PDF.js document. */
export function ScrollView({ doc, timeline, elapsed, playing, background, onManualScroll }: Props): JSX.Element {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const manualRef = useRef(false);
  const expectedScrollTopRef = useRef<number | null>(null);
  const lastElapsedRef = useRef(elapsed);

  useEffect(() => { if (playing) manualRef.current = false; }, [playing]);
  const [viewport, setViewport] = useState({ width: 640, height: 560, scrollTop: 0 });
  const [sizes, setSizes] = useState<PageSize[]>([]);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setReady(false);
    void (async () => {
      const result: PageSize[] = [];
      for (let i = 1; i <= doc.numPages; i += 1) {
        const page = await doc.getPage(i);
        const vp = page.getViewport({ scale: 1 });
        result.push({ width: vp.width, height: vp.height });
        page.cleanup();
        if (cancelled) return;
      }
      setSizes(result);
      setReady(true);
    })();
    return () => { cancelled = true; };
  }, [doc]);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const measure = (): void => setViewport(v => ({ ...v, width: el.clientWidth, height: el.clientHeight }));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const pageWidths = useMemo(() => sizes.map(() => Math.max(1, Math.min(viewport.width - 36, 900))), [sizes, viewport.width]);
  const heights = useMemo(() => sizes.map((s, i) => pageWidths[i]! * s.height / s.width), [sizes, pageWidths]);
  const offsets = useMemo(() => {
    const out: number[] = [];
    let y = 18;
    for (let i = 0; i < heights.length; i += 1) { out.push(y); y += heights[i]! + GAP; }
    return out;
  }, [heights]);
  const totalHeight = heights.length ? offsets[offsets.length - 1]! + heights[heights.length - 1]! + 18 : 0;

  useEffect(() => {
    if (!ready || manualRef.current || !scrollerRef.current) return;
    const t = timeline.total > 0 ? ((elapsed % timeline.total) + timeline.total) % timeline.total : 0;
    const frame = frameAt(timeline, t);
    const duration = timeline.durations[frame] || 1;
    const fraction = Math.min(1, Math.max(0, (t - timeline.starts[frame]!) / duration));
    const currentOffset = offsets[frame]!;
    const nextOffset = frame + 1 < offsets.length ? offsets[frame + 1]! : currentOffset + heights[frame]!;
    const maxScroll = Math.max(0, totalHeight - viewport.height);
    const target = Math.min(maxScroll, Math.max(0, currentOffset + (nextOffset - currentOffset) * fraction));
    expectedScrollTopRef.current = target;
    scrollerRef.current.scrollTop = target;
    setViewport(v => ({ ...v, scrollTop: target }));
    lastElapsedRef.current = elapsed;
  }, [elapsed, playing, ready, timeline, offsets, heights, totalHeight, viewport.height]);

  const pauseForManual = (): void => {
    if (playing && !manualRef.current) {
      manualRef.current = true;
      onManualScroll(elapsed);
    }
  };

  const onScroll = (): void => {
    const el = scrollerRef.current;
    if (!el) return;
    setViewport(v => ({ ...v, scrollTop: el.scrollTop }));
    if (!ready) return;
    if (expectedScrollTopRef.current !== null && Math.abs(el.scrollTop - expectedScrollTopRef.current) < 2) {
      expectedScrollTopRef.current = null;
      return;
    }
    expectedScrollTopRef.current = null;
    // Scrollbar dragging and keyboard scrolling also arrive here; ignore the immediate
    // scroll event generated by the playback controller.
    if (playing) pauseForManual();
    if (sizes.length !== timeline.durations.length || !offsets.length) return;
    const y = el.scrollTop;
    let frame = 0;
    while (frame + 1 < offsets.length && offsets[frame + 1]! <= y) frame += 1;
    const start = offsets[frame]!;
    const end = offsets[Math.min(frame + 1, offsets.length - 1)] ?? start + heights[frame]!;
    const fraction = Math.min(1, Math.max(0, (y - start) / Math.max(1, end - start)));
    const elapsedAt = timeline.starts[frame]! + fraction * timeline.durations[frame]!;
    lastElapsedRef.current = elapsedAt;
    onManualScroll(elapsedAt);
  };

  const found = offsets.findIndex((y, i) => y + heights[i]! >= viewport.scrollTop);
  const first = Math.max(0, (found < 0 ? offsets.length - 1 : found) - OVERSCAN);
  let end = first;
  while (end < offsets.length && offsets[end]! <= viewport.scrollTop + viewport.height + heights[end]!) end += 1;
  end = Math.min(offsets.length, end + OVERSCAN);
  const visible = Array.from({ length: Math.max(0, end - first) }, (_, i) => first + i);

  return (
    <div className={`scroll-view bg-${background}`} data-testid="scroll-view">
      <div className={`scroll-document bg-${background}`} ref={scrollerRef} onScroll={onScroll} onWheel={pauseForManual} onTouchStart={pauseForManual} tabIndex={0} aria-label="PDF document, continuous vertical scrolling" data-testid="scroll-document">
        {!ready ? <p className="scroll-loading" role="status">Preparing PDF pages…</p> : (
          <div className="scroll-document-spacer" style={{ height: totalHeight }}>
            {visible.map(i => (
              <div key={i} className="scroll-page" style={{ position: "absolute", top: offsets[i], width: pageWidths[i], height: heights[i], left: "50%", transform: "translateX(-50%)" }} data-page={i + 1}>
                <PdfPage doc={doc} index={i} width={pageWidths[i]!} height={heights[i]!} />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
