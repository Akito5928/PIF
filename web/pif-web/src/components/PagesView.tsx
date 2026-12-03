import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PdfSession } from "../viewer/pdfSession";
import { FrameStore } from "../viewer/frameStore";
import { rangeIndices, virtualRange } from "../viewer/layout";

export type PreviewBackground = "checker" | "white" | "black";

interface Props {
  session: PdfSession;
  current: number;
  background: PreviewBackground;
  onSelect: (index: number) => void;
}

const LABEL_H = 34;
const GAP = 14;

function PageThumb({ bmp }: { bmp: ImageBitmap | undefined }): JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const c = ref.current;
    if (!c || !bmp) return;
    if (c.width !== bmp.width || c.height !== bmp.height) {
      c.width = bmp.width;
      c.height = bmp.height;
    }
    const ctx = c.getContext("2d");
    ctx?.clearRect(0, 0, c.width, c.height);
    ctx?.drawImage(bmp, 0, 0);
  }, [bmp]);
  return <canvas ref={ref} className="page-canvas" aria-hidden="true" />;
}

/**
 * Vertical list of every PDF page. Only the visible rows exist in the DOM and only their
 * bitmaps are kept in memory (virtualisation), so a 500-page PDF stays light.
 * No transition effect is ever applied here (spec 14.5).
 */
export function PagesView({ session, current, background, onSelect }: Props): JSX.Element {
  const scroller = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [size, setSize] = useState({ w: 640, h: 560 });
  const [, setTick] = useState(0);

  const thumbW = Math.max(120, Math.min(420, size.w - 48));
  const aspect = session.pageHeightPt / session.pageWidthPt;
  const thumbH = Math.round(thumbW * aspect);
  const itemH = thumbH + LABEL_H + GAP;
  const count = session.pageCount;

  const dpr = typeof window === "undefined" ? 1 : Math.min(2, window.devicePixelRatio || 1);
  const renderW = Math.min(720, Math.max(96, Math.ceil(thumbW * dpr)));
  // The store is created inside the effect (not in useMemo) so that React StrictMode's
  // mount / unmount / mount cycle never leaves us holding a disposed store.
  const [store, setStore] = useState<FrameStore | null>(null);
  useEffect(() => {
    const s = new FrameStore(session.doc, renderW, 2);
    const off = s.onReady(() => setTick((t) => t + 1));
    setStore(s);
    return () => {
      off();
      s.dispose();
      setStore(null);
    };
  }, [session, renderW]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = (): void => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // open on the current page
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const top = Math.max(0, current * itemH - (el.clientHeight - itemH) / 2);
    el.scrollTop = top;
    setScrollTop(top);
    // only when the list is first shown or its geometry changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemH]);

  const range = virtualRange(scrollTop, size.h, itemH, count, 2);
  const visible = rangeIndices(range);
  const key = visible.join(",");
  useEffect(() => {
    store?.retain(visible);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, key]);

  return (
    <div
      ref={scroller}
      className={`pages-scroller bg-${background}`}
      data-testid="pages-view"
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      tabIndex={0}
      aria-label={`All ${count} PDF pages`}
    >
      <div style={{ height: count * itemH, position: "relative" }}>
        {visible.map((i) => (
          <button
            key={i}
            type="button"
            className={`page-item${i === current ? " is-current" : ""}`}
            style={{ position: "absolute", top: i * itemH, height: itemH - GAP, width: thumbW + 24 }}
            onClick={() => onSelect(i)}
            aria-current={i === current ? "true" : undefined}
            aria-label={`Page ${i + 1} of ${count}, ${session.durationsMs[i]} ms. Open in playback.`}
            data-testid="page-item"
            data-page={i + 1}
          >
            <span className="page-sheet" style={{ width: thumbW, height: thumbH }}>
              <PageThumb bmp={store?.peek(i)} />
            </span>
            <span className="page-label">
              <span className="folio">Page {i + 1}</span>
              <span className="muted">{session.durationsMs[i]} ms</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
