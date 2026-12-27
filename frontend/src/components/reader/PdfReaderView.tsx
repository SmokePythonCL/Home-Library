import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
// The legacy build brings most of the polyfills that older iPads need; ours adds the rest.
import '../../polyfills';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import pdfWorkerUrl from './pdf.worker.ts?worker&url';
import {
  READER_THEMES,
  type ReaderPrefs,
  type ReaderProgressUpdate,
  type ReaderTocItem,
} from './types';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface PdfReaderHandle {
  prev: () => void;
  next: () => void;
  goToTarget: (target: string) => void;
  goToFraction: (fraction: number) => void;
  goToPage: (page: number) => void;
}

interface PdfReaderViewProps {
  file: File;
  initialCfi: string | null;
  prefs: ReaderPrefs;
  onReady: (toc: ReaderTocItem[]) => void;
  onRelocate: (update: ReaderProgressUpdate) => void;
  onPageInfo?: (currentPage: number, totalPages: number) => void;
  onToggleChrome: () => void;
  onError: (message: string) => void;
}

function parseInitialPage(cfi: string | null): number {
  if (!cfi) return 1;
  const match = /^page:(\d+)$/.exec(cfi.trim());
  return match ? Math.max(1, Number(match[1])) : 1;
}

export const PdfReaderView = forwardRef<PdfReaderHandle, PdfReaderViewProps>(function PdfReaderView(
  { file, initialCfi, prefs, onReady, onRelocate, onPageInfo, onToggleChrome, onError },
  ref
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pdfRef = useRef<PDFDocumentProxy | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  const [numPages, setNumPages] = useState(0);
  const [pageNum, setPageNum] = useState(() => parseInitialPage(initialCfi));
  const [viewportTick, setViewportTick] = useState(0);

  const callbacksRef = useRef({ onReady, onRelocate, onPageInfo, onToggleChrome, onError });
  callbacksRef.current = { onReady, onRelocate, onPageInfo, onToggleChrome, onError };

  const goToPage = useCallback(
    (targetPage: number) => {
      setPageNum((prev) => {
        const clamped = Math.min(Math.max(1, targetPage), Math.max(1, numPages || targetPage));
        return clamped === prev ? prev : clamped;
      });
    },
    [numPages]
  );

  useImperativeHandle(
    ref,
    () => ({
      prev: () => goToPage(pageNum - 1),
      next: () => goToPage(pageNum + 1),
      goToTarget: (target: string) => {
        const p = parseInitialPage(target);
        goToPage(p);
      },
      goToFraction: (fraction: number) => {
        if (!numPages) return;
        const p = Math.max(1, Math.min(numPages, Math.round(fraction * (numPages - 1)) + 1));
        goToPage(p);
      },
      goToPage,
    }),
    [goToPage, numPages, pageNum]
  );

  // Re-render on window resize / orientation change
  useEffect(() => {
    const onResize = () => setViewportTick((t) => t + 1);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Load PDF document and outline
  useEffect(() => {
    let cancelled = false;
    let loadingTask: ReturnType<typeof pdfjsLib.getDocument> | null = null;

    (async () => {
      try {
        const buf = await file.arrayBuffer();
        const task = pdfjsLib.getDocument({ data: new Uint8Array(buf) });
        loadingTask = task;
        const doc = await task.promise;
        if (cancelled) {
          void task.destroy();
          return;
        }
        pdfRef.current = doc;
        setNumPages(doc.numPages);
        const startPage = Math.min(doc.numPages, parseInitialPage(initialCfi));
        setPageNum(startPage);

        const toc: ReaderTocItem[] = [];
        try {
          const outline = await doc.getOutline();
          if (outline) {
            const walk = async (items: typeof outline, level: number) => {
              for (const item of items) {
                if (item.title && item.dest) {
                  try {
                    const dest =
                      typeof item.dest === 'string'
                        ? await doc.getDestination(item.dest)
                        : item.dest;
                    if (Array.isArray(dest) && dest[0]) {
                      const pageIndex = await doc.getPageIndex(dest[0]);
                      toc.push({
                        label: item.title.trim(),
                        target: `page:${pageIndex + 1}`,
                        level,
                      });
                    }
                  } catch {
                    // skip unresolvable outline item
                  }
                }
                if (item.items?.length) {
                  await walk(item.items, level + 1);
                }
              }
            };
            await walk(outline, 0);
          }
        } catch {
          // ignore outline failures
        }
        if (!cancelled) {
          callbacksRef.current.onReady(toc);
        }
      } catch (err) {
        if (!cancelled) {
          callbacksRef.current.onError(
            err instanceof Error ? err.message : 'No se pudo abrir el PDF'
          );
        }
      }
    })();

    return () => {
      cancelled = true;
      pdfRef.current = null;
      if (loadingTask) {
        void loadingTask.destroy();
      }
    };
  }, [file, initialCfi]);

  // Render active page to canvas
  useEffect(() => {
    const doc = pdfRef.current;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!doc || !canvas || !container || !numPages) return;

    let cancelled = false;
    let renderTask: { cancel: () => void; promise: Promise<void> } | null = null;

    (async () => {
      try {
        const page = await doc.getPage(pageNum);
        if (cancelled) return;
        const baseViewport = page.getViewport({ scale: 1 });
        const availW = Math.max(280, container.clientWidth - 8);
        const availH = Math.max(280, container.clientHeight - 16);
        const widthScale = availW / baseViewport.width;
        const heightScale = availH / baseViewport.height;
        const fitScale =
          prefs.pdfFit === 'page' ? Math.min(widthScale, heightScale) : Math.min(widthScale, 2.5);
        const cssScale = fitScale * prefs.pdfZoom;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        const viewport = page.getViewport({ scale: cssScale * dpr });
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.width = `${Math.floor(baseViewport.width * cssScale)}px`;
        canvas.style.height = `${Math.floor(baseViewport.height * cssScale)}px`;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        renderTask = page.render({ canvasContext: ctx, viewport, canvas });
        await renderTask.promise;
        if (!cancelled) {
          container.scrollTop = 0;
          callbacksRef.current.onPageInfo?.(pageNum, numPages);
          callbacksRef.current.onRelocate({
            cfi: `page:${pageNum}`,
            progress: numPages > 1 ? (pageNum - 1) / (numPages - 1) : 1,
            chapterTitle: `Página ${pageNum} de ${numPages}`,
          });
        }
      } catch {
        // ignore cancelled render task
      }
    })();

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [pageNum, numPages, prefs.pdfZoom, prefs.pdfFit, prefs.orientation, viewportTick]);

  const palette = READER_THEMES[prefs.theme];
  const canvasFilter =
    prefs.theme === 'dark'
      ? 'invert(0.88) hue-rotate(180deg) contrast(0.95)'
      : prefs.theme === 'sepia'
        ? 'sepia(0.28) brightness(0.97)'
        : 'none';

  return (
    <div
      ref={containerRef}
      style={{ backgroundColor: palette.bg }}
      onTouchStart={(e) => {
        if (e.touches.length === 1) {
          touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        }
      }}
      onTouchEnd={(e) => {
        const start = touchStartRef.current;
        touchStartRef.current = null;
        if (!start || e.changedTouches.length !== 1) return;
        const dx = e.changedTouches[0].clientX - start.x;
        const dy = e.changedTouches[0].clientY - start.y;
        if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4) {
          if (dx < 0) goToPage(pageNum + 1);
          else goToPage(pageNum - 1);
        }
      }}
      onClick={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const ratio = (e.clientX - rect.left) / Math.max(1, rect.width);
        if (ratio < 0.2) goToPage(pageNum - 1);
        else if (ratio > 0.8) goToPage(pageNum + 1);
        else onToggleChrome();
      }}
      className="w-full h-full overflow-auto flex justify-center items-start py-2 px-1 select-none"
    >
      <canvas
        ref={canvasRef}
        style={{ filter: canvasFilter }}
        className="shadow-md rounded-xs max-w-none transition-[filter] duration-200"
      />
    </div>
  );
});
