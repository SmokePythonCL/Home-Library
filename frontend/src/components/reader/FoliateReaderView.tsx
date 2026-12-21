import { useEffect, useImperativeHandle, useRef, forwardRef } from 'react';
import 'foliate-js/view.js';
import type {
  FoliateRelocateDetail,
  FoliateTocItem,
  FoliateViewElement,
} from '../../types/foliate';
import {
  READER_THEMES,
  type ReaderPrefs,
  type ReaderProgressUpdate,
  type ReaderTocItem,
} from './types';

export interface FoliateReaderHandle {
  prev: () => void;
  next: () => void;
  goToTarget: (target: string) => void;
  goToFraction: (fraction: number) => void;
}

interface FoliateReaderViewProps {
  file: File;
  initialCfi: string | null;
  prefs: ReaderPrefs;
  onReady: (toc: ReaderTocItem[]) => void;
  onRelocate: (update: ReaderProgressUpdate) => void;
  onToggleChrome: () => void;
  onError: (message: string) => void;
}

function flattenToc(items: FoliateTocItem[] | undefined, level = 0): ReaderTocItem[] {
  if (!items) return [];
  const out: ReaderTocItem[] = [];
  for (const item of items) {
    if (item.label && item.href) {
      out.push({ label: item.label.trim(), target: item.href, level });
    }
    if (item.subitems?.length) {
      out.push(...flattenToc(item.subitems, level + 1));
    }
  }
  return out;
}

function buildThemeCss(prefs: ReaderPrefs): string {
  const palette = READER_THEMES[prefs.theme];
  const fontFamily =
    prefs.font === 'serif'
      ? '"Newsreader", Georgia, Cambria, "Times New Roman", serif'
      : '"Inter", system-ui, -apple-system, sans-serif';
  return `
    html {
      color-scheme: ${prefs.theme === 'dark' ? 'dark' : 'light'};
    }
    html, body {
      background: ${palette.bg} !important;
      color: ${palette.ink} !important;
      font-family: ${fontFamily} !important;
      font-size: ${prefs.fontSize}% !important;
      line-height: 1.65 !important;
    }
    body, p, div, span, li, dt, dd, td, th, h1, h2, h3, h4, h5, h6, blockquote, pre, code {
      color: ${palette.ink} !important;
    }
    a, a:visited {
      color: ${prefs.theme === 'dark' ? '#D9775F' : '#B4533C'} !important;
    }
    img, svg {
      max-width: 100% !important;
      height: auto !important;
    }
  `;
}

export const FoliateReaderView = forwardRef<FoliateReaderHandle, FoliateReaderViewProps>(
  function FoliateReaderView(
    { file, initialCfi, prefs, onReady, onRelocate, onToggleChrome, onError },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement>(null);
    const viewRef = useRef<FoliateViewElement | null>(null);
    const prefsRef = useRef(prefs);
    prefsRef.current = prefs;

    const callbacksRef = useRef({ onReady, onRelocate, onToggleChrome, onError });
    callbacksRef.current = { onReady, onRelocate, onToggleChrome, onError };

    useImperativeHandle(ref, () => ({
      prev: () => {
        void viewRef.current?.prev();
      },
      next: () => {
        void viewRef.current?.next();
      },
      goToTarget: (target: string) => {
        void viewRef.current?.goTo(target);
      },
      goToFraction: (fraction: number) => {
        void viewRef.current?.goToFraction(fraction);
      },
    }));

    const applyPrefs = (view: FoliateViewElement, p: ReaderPrefs) => {
      if (!view.renderer) return;
      if (!view.isFixedLayout) {
        view.renderer.setAttribute('flow', p.flow);
        view.renderer.setAttribute('max-inline-size', '720px');
        view.renderer.setAttribute('max-column-count', p.flow === 'paginated' ? '2' : '1');
        view.renderer.setAttribute('gap', '6%');
        view.renderer.setStyles?.(buildThemeCss(p));
      }
    };

    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;

      let cancelled = false;
      const view = document.createElement('foliate-view') as FoliateViewElement;
      view.style.width = '100%';
      view.style.height = '100%';
      view.style.display = 'block';
      container.innerHTML = '';
      container.appendChild(view);
      viewRef.current = view;

      const handleRelocate = (e: Event) => {
        const detail = (e as CustomEvent<FoliateRelocateDetail>).detail;
        if (!detail) return;
        callbacksRef.current.onRelocate({
          cfi: detail.cfi ?? null,
          progress: typeof detail.fraction === 'number' ? Math.min(1, Math.max(0, detail.fraction)) : 0,
          chapterTitle: detail.tocItem?.label?.trim() || null,
        });
      };

      const handleLoad = (e: Event) => {
        const detail = (e as CustomEvent<{ doc: Document }>).detail;
        const doc = detail?.doc;
        if (!doc) return;

        let touchStartX = 0;
        let touchStartY = 0;

        doc.addEventListener('touchstart', (te) => {
          if (te.touches.length === 1) {
            touchStartX = te.touches[0].clientX;
            touchStartY = te.touches[0].clientY;
          }
        });

        doc.addEventListener('touchend', (te) => {
          if (te.changedTouches.length !== 1) return;
          const dx = te.changedTouches[0].clientX - touchStartX;
          const dy = te.changedTouches[0].clientY - touchStartY;
          if (prefsRef.current.flow === 'paginated' && Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4) {
            if (dx < 0) void view.next();
            else void view.prev();
          }
        });

        doc.addEventListener('click', (ce) => {
          const target = ce.target as HTMLElement | null;
          if (target?.closest('a, button, input, select, textarea')) return;
          const sel = doc.getSelection?.()?.toString().trim();
          if (sel) return;

          const width = doc.defaultView?.innerWidth || window.innerWidth;
          const ratio = ce.clientX / Math.max(1, width);
          if (prefsRef.current.flow === 'paginated' && ratio < 0.25) {
            void view.prev();
          } else if (prefsRef.current.flow === 'paginated' && ratio > 0.75) {
            void view.next();
          } else {
            callbacksRef.current.onToggleChrome();
          }
        });

        doc.addEventListener('keydown', (ke) => {
          if (ke.key === 'ArrowRight' || ke.key === 'PageDown') {
            ke.preventDefault();
            void view.next();
          } else if (ke.key === 'ArrowLeft' || ke.key === 'PageUp') {
            ke.preventDefault();
            void view.prev();
          }
        });
      };

      view.addEventListener('relocate', handleRelocate);
      view.addEventListener('load', handleLoad);

      (async () => {
        try {
          await view.open(file);
          if (cancelled) return;
          applyPrefs(view, prefsRef.current);
          await view.init({
            lastLocation: initialCfi || null,
            showTextStart: !initialCfi,
          });
          if (cancelled) return;
          callbacksRef.current.onReady(flattenToc(view.book?.toc));
        } catch (err) {
          if (!cancelled) {
            callbacksRef.current.onError(
              err instanceof Error ? err.message : 'No se pudo abrir el libro digital'
            );
          }
        }
      })();

      return () => {
        cancelled = true;
        view.removeEventListener('relocate', handleRelocate);
        view.removeEventListener('load', handleLoad);
        try {
          view.close();
        } catch {
          // ignore cleanup errors
        }
        view.remove();
        viewRef.current = null;
      };
    }, [file, initialCfi]);

    useEffect(() => {
      if (viewRef.current) {
        applyPrefs(viewRef.current, prefs);
      }
    }, [prefs]);

    return <div ref={containerRef} className="w-full h-full overflow-hidden" />;
  }
);
