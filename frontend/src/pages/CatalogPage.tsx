import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  BarChart3,
  BookOpen,
  CheckSquare,
  LayoutGrid,
  List,
  Plus,
  SlidersHorizontal,
  Star,
  X,
} from 'lucide-react';
import { api } from '../api';
import { formatLocationLabel } from '../utils/format';
import { BookCard } from '../components/BookCard';
import type { Book, ContinueReadingItem, LocationItem, StatsResponse, TagItem } from '../types';

const MONTH_LABELS = ['E', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];

export function CatalogPage() {
  // The URL owns these: global search, shelves, and format filter link here with them.
  const [searchParams, setSearchParams] = useSearchParams();
  const q = searchParams.get('q') || '';
  const locationId = searchParams.get('location_id') || '';
  const tagId = searchParams.get('tag_id') || '';
  const formatFilter = (searchParams.get('format') || '') as '' | 'physical' | 'digital';
  const ebookFormat = searchParams.get('ebook_format') || '';
  const updateParams = (changes: Record<string, string>) =>
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [key, value] of Object.entries(changes)) {
          if (value) next.set(key, value);
          else next.delete(key);
        }
        return next;
      },
      { replace: true }
    );

  const [books, setBooks] = useState<Book[]>([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<StatsResponse | null>(null);
  const [continueItems, setContinueItems] = useState<ContinueReadingItem[]>([]);
  const [locations, setLocations] = useState<LocationItem[]>([]);
  const [tags, setTags] = useState<TagItem[]>([]);

  const [readingStatus, setReadingStatus] = useState<string>('');
  const [loanedOnly, setLoanedOnly] = useState(false);
  const [withoutCover, setWithoutCover] = useState(false);
  const [sort, setSort] = useState<'recent' | 'title_asc' | 'author_asc' | 'year_desc'>('recent');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [filtersOpen, setFiltersOpen] = useState(Boolean(locationId || tagId));
  const [statsOpen, setStatsOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [bulkLocId, setBulkLocId] = useState<string>('');
  const [bulkTagId, setBulkTagId] = useState<string>('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const PAGE_SIZE = 60;

  useEffect(() => {
    if (locationId || tagId) setFiltersOpen(true);
  }, [locationId, tagId]);

  const fetchBooks = (offset: number) =>
    api.listBooks({
      q,
      location_id: locationId ? Number(locationId) : undefined,
      tag_id: tagId ? Number(tagId) : undefined,
      format: formatFilter || undefined,
      ebook_format: ebookFormat || undefined,
      reading_status: readingStatus || undefined,
      loaned_only: loanedOnly,
      without_cover: withoutCover,
      sort,
      limit: PAGE_SIZE,
      offset,
    });

  useEffect(() => {
    Promise.all([
      api.stats(),
      api.listLocations(),
      api.listTags(),
      api.continueReading().catch(() => []),
    ])
      .then(([s, locs, tgs, cont]) => {
        setStats(s);
        setLocations(locs);
        setTags(tgs);
        setContinueItems(cont);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchBooks(0)
      .then((res) => {
        if (!cancelled) {
          setBooks(res.items);
          setTotal(res.total);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [q, locationId, tagId, formatFilter, ebookFormat, readingStatus, loanedOnly, withoutCover, sort]);

  const handleLoadMore = async () => {
    setLoadingMore(true);
    try {
      const res = await fetchBooks(books.length);
      setBooks((prev) => [...prev, ...res.items]);
      setTotal(res.total);
    } finally {
      setLoadingMore(false);
    }
  };

  const toggleSelect = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleQuickReading = async (
    bookId: number,
    status: 'want_to_read' | 'reading' | 'read' | 'abandoned'
  ) => {
    const updated = await api.upsertReading(bookId, { status });
    setBooks((prev) =>
      prev.map((b) => (b.id === bookId ? { ...b, reading: updated } : b))
    );
  };

  const handleBulkMoveLocation = async () => {
    if (!selectedIds.length || !bulkLocId) return;
    setBulkBusy(true);
    try {
      await api.bulkUpdateBooks({
        book_ids: selectedIds,
        location_id: bulkLocId === 'none' ? null : Number(bulkLocId),
      });
      setSelectionMode(false);
      setSelectedIds([]);
      setBulkLocId('');
      const res = await fetchBooks(0);
      setBooks(res.items);
      setTotal(res.total);
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkAddTag = async () => {
    if (!selectedIds.length || !bulkTagId) return;
    setBulkBusy(true);
    try {
      await api.bulkUpdateBooks({
        book_ids: selectedIds,
        add_tag_id: Number(bulkTagId),
      });
      setSelectionMode(false);
      setSelectedIds([]);
      setBulkTagId('');
      const res = await fetchBooks(0);
      setBooks(res.items);
      setTotal(res.total);
    } finally {
      setBulkBusy(false);
    }
  };

  const activeFiltersCount =
    (locationId ? 1 : 0) +
    (tagId ? 1 : 0) +
    (ebookFormat ? 1 : 0) +
    (readingStatus ? 1 : 0) +
    (loanedOnly ? 1 : 0) +
    (withoutCover ? 1 : 0);

  const maxMonthCount = stats
    ? Math.max(1, ...stats.read_by_month.map((m) => m.count))
    : 1;

  return (
    <div className="space-y-5">
      {/* Header + Stats Strip */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="font-serif-editorial text-2xl sm:text-3xl font-semibold">Catálogo</h2>
          {stats && (
            <p className="text-xs sm:text-sm text-[var(--ink-muted)] mt-0.5">
              {stats.total_books} libros · {stats.total_copies} ejemplares
              {stats.total_ebooks > 0 ? ` · ${stats.total_ebooks} digitales` : ''} ·{' '}
              {stats.active_loans} {stats.active_loans === 1 ? 'prestado' : 'prestados'} ·{' '}
              {stats.read_this_year} {stats.read_this_year === 1 ? 'leído' : 'leídos'} este año
            </p>
          )}
        </div>
        <div className="hidden sm:flex shrink-0 items-center gap-2">
          <Link
            to="/scan"
            className="inline-flex items-center gap-2 min-h-11 px-4 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-sm font-medium whitespace-nowrap transition-colors"
          >
            <Plus className="w-4 h-4" />
            Agregar libro
          </Link>
        </div>
      </div>

      {/* Continue Reading Strip */}
      {continueItems.length > 0 && !q && formatFilter !== 'physical' && (
        <section className="space-y-2">
          <div className="text-xs font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
            Seguir leyendo
          </div>
          <div className="flex gap-3 overflow-x-auto pb-1 -mx-1 px-1">
            {continueItems.map((item) => {
              const pct = Math.round(item.progress * 100);
              return (
                <Link
                  key={item.ebook_id}
                  to={`/read/${item.ebook_id}`}
                  className="shrink-0 w-60 flex items-center gap-3 p-2.5 rounded-2xl bg-[var(--surface)] border border-[var(--border)] hover:border-[var(--accent)] transition-colors"
                >
                  <div className="w-11 h-16 rounded-lg overflow-hidden shrink-0 bg-[var(--surface-elevated)] border border-[var(--border)] flex items-center justify-center">
                    {item.cover_path ? (
                      <img src={item.cover_path} alt="" className="w-full h-full object-cover" />
                    ) : (
                      <BookOpen className="w-4 h-4 text-[var(--ink-muted)]" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="font-serif-editorial font-semibold text-xs leading-snug line-clamp-2">
                      {item.title}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <div className="flex-1 h-1.5 rounded-full bg-[var(--border)] overflow-hidden">
                        <div
                          className="h-full bg-[var(--accent)] rounded-full"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="text-[10px] font-medium text-[var(--ink-muted)]">{pct}%</span>
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        </section>
      )}

      {/* Reading Stats & History Panel */}
      {statsOpen && stats && (
        <div className="p-5 rounded-3xl bg-[var(--surface)] border border-[var(--border)] space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            <div className="p-3 rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border)]">
              <div className="text-[11px] text-[var(--ink-muted)]">Leídos</div>
              <div className="text-xl font-semibold text-[var(--sage)]">
                {stats.reading_counts.read}
              </div>
            </div>
            <div className="p-3 rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border)]">
              <div className="text-[11px] text-[var(--ink-muted)]">Leyendo</div>
              <div className="text-xl font-semibold text-[var(--accent)]">
                {stats.reading_counts.reading}
              </div>
            </div>
            <div className="p-3 rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border)]">
              <div className="text-[11px] text-[var(--ink-muted)]">Quiero leer</div>
              <div className="text-xl font-semibold">{stats.reading_counts.want_to_read}</div>
            </div>
            <div className="p-3 rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border)]">
              <div className="text-[11px] text-[var(--ink-muted)]">Nota promedio</div>
              <div className="text-xl font-semibold flex items-center gap-1">
                {stats.avg_rating !== null ? (
                  <>
                    <Star className="w-4 h-4 fill-amber-500 text-amber-500" />
                    {stats.avg_rating}
                  </>
                ) : (
                  '—'
                )}
              </div>
            </div>
            <div className="p-3 rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border)] col-span-2 sm:col-span-1">
              <div className="text-[11px] text-[var(--ink-muted)]">Sin portada</div>
              <div className="text-xl font-semibold">{stats.without_cover}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {/* Monthly Bar Chart */}
            <div className="p-4 rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border)] space-y-3">
              <div className="text-xs font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
                Leídos por mes ({new Date().getFullYear()})
              </div>
              <div className="grid grid-cols-12 gap-1.5 items-end h-24 pt-2">
                {stats.read_by_month.map((m) => {
                  const pct = m.count > 0 ? Math.max(16, Math.round((m.count / maxMonthCount) * 100)) : 6;
                  return (
                    <div key={m.month} className="flex flex-col items-center gap-1 h-full justify-end">
                      <span className="text-[10px] text-[var(--ink-muted)]">
                        {m.count > 0 ? m.count : ''}
                      </span>
                      <div
                        className={`w-full rounded-t-md transition-all ${
                          m.count > 0 ? 'bg-[var(--sage)]' : 'bg-[var(--border)]/60'
                        }`}
                        style={{ height: `${pct}%` }}
                        title={`${MONTH_LABELS[m.month - 1]}: ${m.count}`}
                      />
                      <span className="text-[10px] text-[var(--ink-muted)]">
                        {MONTH_LABELS[m.month - 1]}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Recent Finished */}
            <div className="p-4 rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border)] space-y-2.5">
              <div className="text-xs font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
                Últimos libros terminados
              </div>
              {stats.recent_finished.length === 0 ? (
                <p className="text-xs text-[var(--ink-muted)] py-4">
                  Aún no has marcado libros como leídos.
                </p>
              ) : (
                <div className="space-y-2">
                  {stats.recent_finished.map((item) => (
                    <Link
                      key={item.book_id}
                      to={`/books/${item.book_id}`}
                      className="flex items-center justify-between gap-3 text-xs hover:text-[var(--accent)]"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-7 h-10 rounded overflow-hidden bg-[var(--surface)] border border-[var(--border)] shrink-0 flex items-center justify-center">
                          {item.cover_path ? (
                            <img src={item.cover_path} alt="" className="w-full h-full object-cover" />
                          ) : (
                            <BookOpen className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
                          )}
                        </div>
                        <span className="font-medium truncate">{item.title}</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 text-[var(--ink-muted)]">
                        {item.rating && (
                          <span className="flex items-center gap-0.5 text-amber-600 dark:text-amber-400">
                            <Star className="w-3 h-3 fill-current" />
                            {item.rating}
                          </span>
                        )}
                        <span>{item.date}</span>
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {q && (
        <div className="flex items-center gap-2 text-sm">
          <span className="min-w-0 truncate">
            Resultados para <strong>«{q}»</strong>
          </span>
          <button
            type="button"
            onClick={() => updateParams({ q: '' })}
            className="inline-flex items-center gap-1 shrink-0 text-xs text-[var(--accent)] hover:underline"
          >
            <X className="w-3.5 h-3.5" /> Quitar búsqueda
          </button>
        </div>
      )}

      {/* Sort + Reading + View controls (mobile: Sort & Mi lectura on row 1, rest below) */}
      <div className="space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2">
          {/* Row 1 on mobile: Sort + Mi lectura side by side */}
          <div className="grid grid-cols-2 sm:flex items-center gap-2">
            <select
              value={sort}
              onChange={(e) =>
                setSort(e.target.value as 'recent' | 'title_asc' | 'author_asc' | 'year_desc')
              }
              className="w-full sm:w-auto min-h-11 px-3 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-sm"
              aria-label="Ordenar catálogo"
            >
              <option value="recent">Más recientes</option>
              <option value="title_asc">Título A–Z</option>
              <option value="author_asc">Autor A–Z</option>
              <option value="year_desc">Año (más nuevo)</option>
            </select>

            <button
              type="button"
              onClick={() => setStatsOpen((v) => !v)}
              className={`w-full sm:w-auto inline-flex items-center justify-center gap-1.5 min-h-11 px-3.5 rounded-xl border text-sm whitespace-nowrap font-medium transition-colors ${
                statsOpen
                  ? 'bg-[var(--sage-soft)] border-[var(--sage)] text-[var(--sage)]'
                  : 'bg-[var(--surface)] border-[var(--border)] hover:border-[var(--accent)]'
              }`}
            >
              <BarChart3 className="w-4 h-4 shrink-0" />
              <span>Mi lectura</span>
            </button>
          </div>

          {/* Row 2 on mobile: Filters, Batch, View mode */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setFiltersOpen((v) => !v)}
              className={`relative flex-1 sm:flex-none justify-center min-h-11 px-3.5 rounded-xl border text-sm font-medium flex items-center gap-1.5 transition-colors ${
                filtersOpen || activeFiltersCount > 0
                  ? 'bg-[var(--accent)]/10 border-[var(--accent)] text-[var(--accent)]'
                  : 'bg-[var(--surface)] border-[var(--border)]'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" />
              <span>Filtros</span>
              {activeFiltersCount > 0 && (
                <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-[var(--accent)] text-white text-[10px]">
                  {activeFiltersCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setSelectionMode((v) => !v);
                setSelectedIds([]);
              }}
              className={`flex-1 sm:flex-none justify-center min-h-11 px-3 rounded-xl border text-sm font-medium flex items-center gap-1.5 transition-colors ${
                selectionMode
                  ? 'bg-[var(--accent)] text-white border-[var(--accent)]'
                  : 'bg-[var(--surface)] border-[var(--border)]'
              }`}
              title="Selección en lote"
            >
              <CheckSquare className="w-4 h-4" />
              <span>Lote</span>
            </button>

            <div className="flex shrink-0 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                className={`w-10 h-10 flex items-center justify-center rounded-lg ${
                  viewMode === 'grid'
                    ? 'bg-[var(--surface-elevated)] shadow-xs'
                    : 'text-[var(--ink-muted)]'
                }`}
                aria-label="Ver como grilla"
                aria-pressed={viewMode === 'grid'}
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`w-10 h-10 flex items-center justify-center rounded-lg ${
                  viewMode === 'list'
                    ? 'bg-[var(--surface-elevated)] shadow-xs'
                    : 'text-[var(--ink-muted)]'
                }`}
                aria-label="Ver como lista"
                aria-pressed={viewMode === 'list'}
              >
                <List className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Format quick filter: Todos / Solo físicos / Solo digitales */}
        <div className="inline-flex w-full sm:w-auto rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1">
          {[
            { id: '', label: 'Todos' },
            { id: 'physical', label: 'Físicos' },
            { id: 'digital', label: 'Digitales' },
          ].map((opt) => {
            const active = formatFilter === opt.id;
            return (
              <button
                key={opt.id || 'all'}
                type="button"
                onClick={() =>
                  updateParams({
                    format: opt.id,
                    ebook_format: opt.id === 'physical' ? '' : ebookFormat,
                  })
                }
                className={`flex-1 sm:flex-none min-h-10 px-3.5 rounded-lg text-sm font-medium transition-colors ${
                  active
                    ? 'bg-[var(--accent)] text-white shadow-xs'
                    : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Filters Bar */}
      {filtersOpen && (
        <div className="p-4 rounded-2xl bg-[var(--surface)] border border-[var(--border)] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <select
            value={locationId}
            onChange={(e) => updateParams({ location_id: e.target.value })}
            className="px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
          >
            <option value="">Todas las estanterías</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {formatLocationLabel(l)} ({l.copy_count})
              </option>
            ))}
          </select>

          <select
            value={tagId}
            onChange={(e) => updateParams({ tag_id: e.target.value })}
            className="px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
          >
            <option value="">Todas las etiquetas</option>
            {tags.filter((t) => t.book_count > 0 || String(t.id) === tagId).map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.book_count})
              </option>
            ))}
          </select>

          <select
            value={readingStatus}
            onChange={(e) => setReadingStatus(e.target.value)}
            className="px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
          >
            <option value="">Cualquier estado de lectura</option>
            <option value="want_to_read">Quiero leer</option>
            <option value="reading">Leyendo</option>
            <option value="read">Leído</option>
            <option value="abandoned">Abandonado</option>
          </select>

          <select
            value={ebookFormat}
            onChange={(e) => updateParams({ ebook_format: e.target.value })}
            className="px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
          >
            <option value="">Cualquier formato digital</option>
            <option value="epub">EPUB</option>
            <option value="pdf">PDF</option>
            <option value="azw3">AZW3</option>
            <option value="mobi">MOBI</option>
            <option value="cbz">CBZ</option>
            <option value="fb2">FB2</option>
          </select>

          <div className="flex flex-wrap items-center justify-between gap-3 sm:col-span-2 lg:col-span-3">
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-1.5 text-xs sm:text-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={loanedOnly}
                  onChange={(e) => setLoanedOnly(e.target.checked)}
                  className="accent-[var(--accent)] w-4 h-4"
                />
                Prestados
              </label>
              <label className="flex items-center gap-1.5 text-xs sm:text-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={withoutCover}
                  onChange={(e) => setWithoutCover(e.target.checked)}
                  className="accent-[var(--accent)] w-4 h-4"
                />
                Sin portada
              </label>
            </div>
            {(activeFiltersCount > 0 || formatFilter) && (
              <button
                type="button"
                onClick={() => {
                  updateParams({ location_id: '', tag_id: '', format: '', ebook_format: '' });
                  setReadingStatus('');
                  setLoanedOnly(false);
                  setWithoutCover(false);
                }}
                className="text-xs text-[var(--accent)] flex items-center gap-1 hover:underline"
              >
                <X className="w-3.5 h-3.5" /> Limpiar
              </button>
            )}
          </div>
        </div>
      )}

      {/* Bulk Action Bar */}
      {selectionMode && (
        <div className="p-3.5 rounded-2xl bg-[var(--surface)] border border-[var(--accent)]/60 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-3 text-xs sm:text-sm">
            <span className="font-semibold text-[var(--accent)]">
              {selectedIds.length} seleccionado(s)
            </span>
            <button
              type="button"
              onClick={() =>
                setSelectedIds(
                  selectedIds.length === books.length ? [] : books.map((b) => b.id)
                )
              }
              className="text-xs underline text-[var(--ink-muted)] hover:text-[var(--ink)]"
            >
              {selectedIds.length === books.length ? 'Deseleccionar' : 'Seleccionar visibles'}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={bulkLocId}
              onChange={(e) => setBulkLocId(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-xs"
            >
              <option value="">Mover a estantería...</option>
              <option value="none">Sin ubicación</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {formatLocationLabel(l)}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!selectedIds.length || !bulkLocId || bulkBusy}
              onClick={handleBulkMoveLocation}
              className="px-3 py-1.5 rounded-xl bg-[var(--accent)] text-white text-xs font-medium disabled:opacity-40"
            >
              Mover
            </button>

            <select
              value={bulkTagId}
              onChange={(e) => setBulkTagId(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-xs"
            >
              <option value="">Agregar etiqueta...</option>
              {tags.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!selectedIds.length || !bulkTagId || bulkBusy}
              onClick={handleBulkAddTag}
              className="px-3 py-1.5 rounded-xl bg-[var(--sage)] text-white text-xs font-medium disabled:opacity-40"
            >
              Aplicar
            </button>
          </div>
        </div>
      )}

      {/* Results */}
      {loading ? (
        <div className="py-16 text-center text-sm text-[var(--ink-muted)]">
          Cargando biblioteca...
        </div>
      ) : books.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-[var(--border)] bg-[var(--surface)]/60 p-10 text-center space-y-3">
          <p className="font-serif-editorial text-xl font-medium">
            {q || activeFiltersCount > 0
              ? 'No hay libros que coincidan con tu búsqueda'
              : 'Tu biblioteca aún está vacía'}
          </p>
          <p className="text-sm text-[var(--ink-muted)]">
            Escanea un código ISBN, saca una foto a la portada o importa una planilla Excel.
          </p>
          <div className="pt-2 flex flex-wrap justify-center gap-2">
            <Link
              to="/scan"
              className="px-4 py-2 rounded-xl bg-[var(--accent)] text-white text-sm font-medium"
            >
              Escanear libro
            </Link>
            <Link
              to="/import-export"
              className="px-4 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm font-medium"
            >
              Importar Excel
            </Link>
          </div>
        </div>
      ) : (
        <>
          <div className="text-xs text-[var(--ink-muted)]">
            Mostrando {books.length} de {total} libros
          </div>
          {viewMode === 'grid' ? (
            <div className="grid grid-cols-2 sm:grid-cols-[repeat(auto-fill,minmax(8.75rem,1fr))] xl:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-4">
              {books.map((book) => (
                <BookCard
                  key={book.id}
                  book={book}
                  viewMode="grid"
                  selectionMode={selectionMode}
                  selected={selectedIds.includes(book.id)}
                  onToggleSelect={toggleSelect}
                />
              ))}
            </div>
          ) : (
            <div className="space-y-2.5">
              {books.map((book) => (
                <BookCard
                  key={book.id}
                  book={book}
                  viewMode="list"
                  selectionMode={selectionMode}
                  selected={selectedIds.includes(book.id)}
                  onToggleSelect={toggleSelect}
                  onQuickReadingChange={handleQuickReading}
                />
              ))}
            </div>
          )}

          {books.length < total && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                disabled={loadingMore}
                onClick={handleLoadMore}
                className="px-5 py-2.5 rounded-xl bg-[var(--surface)] border border-[var(--border)] hover:border-[var(--accent)] text-sm font-medium disabled:opacity-50"
              >
                {loadingMore
                  ? 'Cargando...'
                  : `Cargar más libros (${books.length} de ${total})`}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
