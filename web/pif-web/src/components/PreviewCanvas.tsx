import { useEffect, useRef } from "react";

/** First frame of the GIF as a still image (createImageBitmap decodes frame 1 only). */
export function PreviewCanvas({ blob, label }: { blob: Blob; label: string }): JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let cancelled = false;
    let bmp: ImageBitmap | null = null;
    void createImageBitmap(blob)
      .then((b) => {
        if (cancelled) {
          b.close();
          return;
        }
        bmp = b;
        const c = ref.current;
        if (!c) return;
        c.width = b.width;
        c.height = b.height;
        c.getContext("2d")?.drawImage(b, 0, 0);
      })
      .catch(() => {
        /* the preview is optional; conversion errors are reported by the core */
      });
    return () => {
      cancelled = true;
      bmp?.close();
    };
  }, [blob]);
  return <canvas ref={ref} className="preview-canvas bg-checker" role="img" aria-label={label} data-testid="first-frame" />;
}
