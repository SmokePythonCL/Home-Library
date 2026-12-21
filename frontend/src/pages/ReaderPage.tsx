import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  List,
  Loader2,
  Send,
  Settings2,
  X,
} from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import type { EbookDetailResponse, KindleStatus } from '../types';
import {
  READER_THEMES,
  loadReaderPrefs,
  saveReaderPrefs,
  type ReaderPrefs,
  type ReaderProgressUpdate,
  type ReaderTheme,
  type ReaderTocItem,
} from '../components/reader/types';
import type { FoliateReaderHandle } from '../components/reader/FoliateReaderView';
import type { PdfReaderHandle } from '../components/reader/PdfReaderView';

const FoliateReaderView = lazy(() =>
  import('../components/reader/FoliateReaderView').then((m) => ({ default: m.FoliateReaderView }))
);
const PdfReaderView = lazy(() =>
  import('../components/reader/PdfReaderView').then((m) => ({ default: m.PdfReaderView }))
);

export function ReaderPage() {
  const { ebookId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const id = Number(ebookId);

  const [detail, setDetail] = useState<EbookDetailResponse | null>(null);
  const [kindleStatus, setKindleStatus] = useState<KindleStatus | null>(null);
  const [fileObj, setFileObj] = useState<File | null>(null);
  const [initialCfi, setInitialCfi] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [prefs, setPrefs] = useState<ReaderPrefs>(() => loadReaderPrefs());
  const [chromeVisible, setChromeVisible] = useState(true);
  const [tocOpen, setTocOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toc, setToc] = useState<ReaderTocItem[]>([]);

  const [progress, setProgress] = useState(0);
  const [chapterTitle, setChapterTitle] = useState<string | null>(null);
  const [finishedBannerDismissed, setFinishedBannerDismissed] = useState(false);
  const [markedRead, setMarkedRead] = useState(false);
  const [sendingKindle, setSendingKindle] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const readerRef = useRef<FoliateReaderHandle | PdfReaderHandle | null>(null);
  const latestProgressRef = useRef<ReaderProgressUpdate | null>(null);
  const saveTimerRef = useRef<number | null>(null);

  const updatePrefs = (patch: Partial<ReaderPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveReaderPrefs(next);
      return next;
    });
  };

  const flushProgress = useCallback(async () => {
    const latest = latestProgressRef.current;
    if (!latest || !id) return;
    try {
      await api.saveEbookProgress(id, {
        cfi: latest.cfi,
        progress: latest.progress,
        chapter_title: latest.chapterTitle,
      });
    } catch {
      // ignore transient network errors while reading
    }
  }, [id]);

  // Fetch ebook metadata + file blob
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    (async () => {
      try {
        const [meta, ks] = await Promise.all([
          api.getEbookDetail(id),
          api.kindleStatus().catch(() => null),
        ]);
        if (cancelled) return;
        setDetail(meta);
        setKindleStatus(ks);
        setInitialCfi(meta.ebook.progress?.cfi ?? null);
        setProgress(meta.ebook.progress?.progress ?? 0);
        setChapterTitle(meta.ebook.progress?.chapter_title ?? null);

        const resp = await fetch(`/api/ebooks/${id}/file`, { credentials: 'include' });
        if (!resp.ok) {
          throw new Error(`No se pudo descargar el archivo (${resp.status})`);
        }
        const blob = await resp.blob();
        if (cancelled) return;
        const f = new File([blob], meta.ebook.original_filename || `libro.${meta.ebook.format}`, {
          type: blob.type || undefined,
        });
        setFileObj(f);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Error al cargar el libro');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [id]);

  // Save progress on tab hide / unmount
  useEffect(() => {
    const onVisChange = () => {
      if (document.visibilityState === 'hidden') {
        void flushProgress();
      }
    };
    document.addEventListener('visibilitychange', onVisChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisChange);
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      void flushProgress();
    };
  }, [flushProgress]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setTocOpen(false);
        setSettingsOpen(false);
      } else if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        readerRef.current?.next();
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        readerRef.current?.prev();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handleRelocate = useCallback(
    (update: ReaderProgressUpdate) => {
      setProgress(update.progress);
      setChapterTitle(update.chapterTitle);
      latestProgressRef.current = update;
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        void flushProgress();
      }, 2000);
    },
    [flushProgress]
  );

  const handleBack = async () => {
    await flushProgress();
    if (detail?.book.id) {
      navigate(`/books/${detail.book.id}`);
    } else {
      navigate(-1);
    }
  };

  const handleSendKindle = async () => {
    if (!detail) return;
    setSendingKindle(true);
    setToast(null);
    try {
      const res = await api.sendToKindle(detail.ebook.id);
      setToast(`Enviado a ${res.sent_to}`);
      window.setTimeout(() => setToast(null), 4000);
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Error al enviar a Kindle');
      window.setTimeout(() => setToast(null), 5000);
    } finally {
      setSendingKindle(false);
    }
  };

  const handleMarkAsRead = async () => {
    if (!detail) return;
    await api.upsertReading(detail.book.id, { status: 'read' });
    setMarkedRead(true);
    setFinishedBannerDismissed(true);
  };

  const palette = READER_THEMES[prefs.theme];
  const isPdf = detail?.ebook.format === 'pdf';
  const pct = Math.round(progress * 100);
  const canSendKindle = Boolean(
    detail?.ebook.kindle_supported && kindleStatus?.smtp_configured && user?.kindle_email
  );

  if (loading) {
    return (
      <div
        style={{ backgroundColor: palette.bg, color: palette.ink }}
        className="fixed inset-0 flex flex-col items-center justify-center gap-3 text-sm"
      >
        <Loader2 className="w-6 h-6 animate-spin text-[var(--accent)]" />
        <span>Abriendo libro...</span>
      </div>
    );
  }

  if (error || !detail || !fileObj) {
    return (
      <div
        style={{ backgroundColor: palette.bg, color: palette.ink }}
        className="fixed inset-0 flex flex-col items-center justify-center gap-4 p-6 text-center"
      >
        <p className="text-sm max-w-md">{error || 'No se pudo cargar el archivo digital.'}</p>
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="px-4 py-2 rounded-xl bg-[var(--accent)] text-white text-sm font-medium"
        >
          Volver
        </button>
      </div>
    );
  }

  return (
    <div
      style={{ backgroundColor: palette.bg, color: palette.ink }}
      className="fixed inset-0 overflow-hidden select-none"
    >
      {/* Reader Engine */}
      <div className="w-full h-full">
        <Suspense
          fallback={
            <div className="w-full h-full flex items-center justify-center text-sm opacity-70">
              <Loader2 className="w-5 h-5 animate-spin mr-2" /> Cargando lector...
            </div>
          }
        >
          {isPdf ? (
            <PdfReaderView
              ref={readerRef}
              file={fileObj}
              initialCfi={initialCfi}
              prefs={prefs}
              onReady={setToc}
              onRelocate={handleRelocate}
              onToggleChrome={() => {
                setChromeVisible((v) => !v);
                setSettingsOpen(false);
              }}
              onError={setError}
            />
          ) : (
            <FoliateReaderView
              ref={readerRef}
              file={fileObj}
              initialCfi={initialCfi}
              prefs={prefs}
              onReady={setToc}
              onRelocate={handleRelocate}
              onToggleChrome={() => {
                setChromeVisible((v) => !v);
                setSettingsOpen(false);
              }}
              onError={setError}
            />
          )}
        </Suspense>
      </div>

      {/* Top Chrome Bar */}
      <header
        style={{
          backgroundColor: palette.surface,
          borderColor: palette.border,
          color: palette.ink,
        }}
        className={`fixed top-0 inset-x-0 z-30 border-b px-3 sm:px-4 h-13 flex items-center justify-between gap-2 transition-transform duration-200 ${
          chromeVisible ? 'translate-y-0' : '-translate-y-full'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={handleBack}
            className="p-2 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 shrink-0"
            title="Volver a la ficha"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <div className="font-serif-editorial font-semibold text-sm truncate">
              {detail.book.title}
            </div>
            {chapterTitle && (
              <div style={{ color: palette.muted }} className="text-[11px] truncate">
                {chapterTitle}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {detail.ebook.kindle_supported && (
            <button
              type="button"
              disabled={!canSendKindle || sendingKindle}
              onClick={handleSendKindle}
              title={
                canSendKindle
                  ? `Enviar a ${user?.kindle_email}`
                  : 'Configura SMTP y tu correo @kindle.com en Ajustes'
              }
              className="p-2 rounded-xl hover:bg-black/5 disabled:opacity-35"
            >
              {sendingKindle ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4" />
              )}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setTocOpen((v) => !v);
              setSettingsOpen(false);
            }}
            className="p-2 rounded-xl hover:bg-black/5"
            title="Tabla de contenidos"
          >
            <List className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setSettingsOpen((v) => !v);
              setTocOpen(false);
            }}
            className="p-2 rounded-xl hover:bg-black/5"
            title="Apariencia y lectura"
          >
            <Settings2 className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* Toast feedback */}
      {toast && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-40 px-4 py-2 rounded-full bg-[var(--ink)] text-[var(--bg)] text-xs font-medium shadow-lg">
          {toast}
        </div>
      )}

      {/* Finished Banner (>= 98%) */}
      {pct >= 98 && !finishedBannerDismissed && !markedRead && (
        <div
          style={{
            backgroundColor: palette.surface,
            borderColor: palette.border,
            color: palette.ink,
          }}
          className="fixed bottom-16 left-1/2 -translate-x-1/2 z-30 flex items-center gap-3 px-4 py-2.5 rounded-2xl border shadow-lg text-xs"
        >
          <span>¿Terminaste este libro?</span>
          <button
            type="button"
            onClick={handleMarkAsRead}
            className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-[var(--sage)] text-white font-medium"
          >
            <CheckCircle2 className="w-3.5 h-3.5" /> Marcar leído
          </button>
          <button
            type="button"
            onClick={() => setFinishedBannerDismissed(true)}
            className="opacity-60 hover:opacity-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Bottom Progress Bar */}
      <footer
        style={{
          backgroundColor: palette.surface,
          borderColor: palette.border,
          color: palette.ink,
        }}
        className={`fixed bottom-0 inset-x-0 z-30 border-t px-3 sm:px-5 py-2.5 pb-safe transition-transform duration-200 ${
          chromeVisible ? 'translate-y-0' : 'translate-y-full'
        }`}
      >
        <div className="max-w-3xl mx-auto flex items-center gap-3">
          <button
            type="button"
            onClick={() => readerRef.current?.prev()}
            className="p-1.5 rounded-lg hover:bg-black/5"
            title="Página anterior"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>

          <input
            type="range"
            min={0}
            max={1000}
            value={Math.round(progress * 1000)}
            onChange={(e) => readerRef.current?.goToFraction(Number(e.target.value) / 1000)}
            className="flex-1 accent-[var(--accent)] h-1.5 cursor-pointer"
            aria-label="Progreso de lectura"
          />

          <span style={{ color: palette.muted }} className="text-xs font-medium w-10 text-right">
            {pct}%
          </span>

          <button
            type="button"
            onClick={() => readerRef.current?.next()}
            className="p-1.5 rounded-lg hover:bg-black/5"
            title="Página siguiente"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>
      </footer>

      {/* Appearance Popover */}
      {settingsOpen && (
        <div
          style={{
            backgroundColor: palette.surface,
            borderColor: palette.border,
            color: palette.ink,
          }}
          className="fixed top-15 right-3 z-40 w-72 p-4 rounded-2xl border shadow-xl space-y-4 text-xs"
        >
          <div className="flex items-center justify-between">
            <span className="font-semibold text-sm">Apariencia</span>
            <button type="button" onClick={() => setSettingsOpen(false)}>
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Theme */}
          <div className="space-y-1.5">
            <div style={{ color: palette.muted }}>Tema</div>
            <div className="grid grid-cols-3 gap-1.5">
              {(['light', 'sepia', 'dark'] as ReaderTheme[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => updatePrefs({ theme: t })}
                  style={{
                    backgroundColor: READER_THEMES[t].bg,
                    color: READER_THEMES[t].ink,
                    borderColor: prefs.theme === t ? 'var(--accent)' : READER_THEMES[t].border,
                  }}
                  className={`py-2 rounded-xl border font-medium ${
                    prefs.theme === t ? 'ring-2 ring-[var(--accent)]/40' : ''
                  }`}
                >
                  {READER_THEMES[t].label}
                </button>
              ))}
            </div>
          </div>

          {isPdf ? (
            <div className="space-y-1.5">
              <div style={{ color: palette.muted }}>Zoom PDF ({Math.round(prefs.pdfZoom * 100)}%)</div>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    updatePrefs({ pdfZoom: Math.max(0.75, Number((prefs.pdfZoom - 0.15).toFixed(2))) })
                  }
                  style={{ borderColor: palette.border }}
                  className="py-2 rounded-xl border font-semibold"
                >
                  −
                </button>
                <button
                  type="button"
                  onClick={() => updatePrefs({ pdfZoom: 1.0 })}
                  style={{ borderColor: palette.border }}
                  className="py-2 rounded-xl border"
                >
                  Ajustar
                </button>
                <button
                  type="button"
                  onClick={() =>
                    updatePrefs({ pdfZoom: Math.min(2.0, Number((prefs.pdfZoom + 0.15).toFixed(2))) })
                  }
                  style={{ borderColor: palette.border }}
                  className="py-2 rounded-xl border font-semibold"
                >
                  +
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Font family */}
              <div className="space-y-1.5">
                <div style={{ color: palette.muted }}>Tipografía</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {[
                    { id: 'serif', label: 'Editorial (Serif)' },
                    { id: 'sans', label: 'Moderna (Sans)' },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => updatePrefs({ font: f.id as 'serif' | 'sans' })}
                      style={{ borderColor: prefs.font === f.id ? 'var(--accent)' : palette.border }}
                      className={`py-2 rounded-xl border font-medium ${
                        prefs.font === f.id ? 'bg-[var(--accent)] text-white' : ''
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Font size */}
              <div className="space-y-1.5">
                <div style={{ color: palette.muted }}>Tamaño ({prefs.fontSize}%)</div>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => updatePrefs({ fontSize: Math.max(85, prefs.fontSize - 10) })}
                    style={{ borderColor: palette.border }}
                    className="py-2 rounded-xl border font-semibold"
                  >
                    A−
                  </button>
                  <button
                    type="button"
                    onClick={() => updatePrefs({ fontSize: 105 })}
                    style={{ borderColor: palette.border }}
                    className="py-2 rounded-xl border"
                  >
                    Normal
                  </button>
                  <button
                    type="button"
                    onClick={() => updatePrefs({ fontSize: Math.min(160, prefs.fontSize + 10) })}
                    style={{ borderColor: palette.border }}
                    className="py-2 rounded-xl border font-semibold"
                  >
                    A+
                  </button>
                </div>
              </div>

              {/* Flow */}
              <div className="space-y-1.5">
                <div style={{ color: palette.muted }}>Modo de lectura</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {[
                    { id: 'paginated', label: 'Paginado' },
                    { id: 'scrolled', label: 'Scroll continuo' },
                  ].map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => updatePrefs({ flow: m.id as 'paginated' | 'scrolled' })}
                      style={{ borderColor: prefs.flow === m.id ? 'var(--accent)' : palette.border }}
                      className={`py-2 rounded-xl border font-medium ${
                        prefs.flow === m.id ? 'bg-[var(--accent)] text-white' : ''
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* TOC Drawer */}
      {tocOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/45 flex justify-end"
          onClick={() => setTocOpen(false)}
        >
          <aside
            style={{
              backgroundColor: palette.surface,
              borderColor: palette.border,
              color: palette.ink,
            }}
            onClick={(e) => e.stopPropagation()}
            className="w-80 max-w-[85vw] h-full border-l flex flex-col"
          >
            <div
              style={{ borderColor: palette.border }}
              className="p-4 border-b flex items-center justify-between"
            >
              <span className="font-serif-editorial font-semibold text-base">Contenido</span>
              <button type="button" onClick={() => setTocOpen(false)}>
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
              {toc.length === 0 ? (
                <p style={{ color: palette.muted }} className="p-4 text-xs">
                  Este archivo no incluye tabla de contenidos.
                </p>
              ) : (
                toc.map((item, idx) => (
                  <button
                    key={`${item.target}-${idx}`}
                    type="button"
                    onClick={() => {
                      readerRef.current?.goToTarget(item.target);
                      setTocOpen(false);
                    }}
                    style={{ paddingLeft: `${12 + item.level * 14}px` }}
                    className={`w-full text-left py-2 pr-3 rounded-xl text-xs hover:bg-black/5 truncate ${
                      chapterTitle === item.label ? 'font-semibold text-[var(--accent)]' : ''
                    }`}
                  >
                    {item.label}
                  </button>
                ))
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}

export default ReaderPage;
