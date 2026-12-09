import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BarChart3,
  BookOpen,
  LayoutGrid,
  List,
  Plus,
  Search,
  SlidersHorizontal,
  Star,
  X,
} from 'lucide-react';
import { api } from '../api';
import { formatLocationLabel } from '../utils/format';
import { BookCard } from '../components/BookCard';
import type { Book, LocationItem, StatsResponse, TagItem } from '../types';

const MONTH_LABELS = ['E', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];

export function CatalogPage() {
  const [books, setBooks] = useState<Book[]>([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<StatsResponse | null>(null);
  const [locations, setLocations] = useState<LocationItem[]>([]);
  const [tags, setTags] = useState<TagItem[]>([]);

  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [locationId, setLocationId] = useState<string>('');
  const [tagId, setTagId] = useState<string>('');
  const [readingStatus, setReadingStatus] = useState<string>('');
  const [loanedOnly, setLoanedOnly] = useState(false);
  const [withoutCover, setWithoutCover] = useState(false);
  const [sort, setSort] = useState<'recent' | 'title_asc' | 'author_asc' | 'year_desc'>('recent');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const PAGE_SIZE = 60;

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q), 220);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    Promise.all([api.stats(), api.listLocations(), api.listTags()])
      .then(([s, locs, tgs]) => {
        setStats(s);
        setLocations(locs);
        setTags(tgs);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .listBooks({
        q: debouncedQ,
        location_id: locationId ? Number(locationId) : undefined,
        tag_id: tagId ? Number(tagId) : undefined,
        reading_status: readingStatus || undefined,
        loaned_only: loanedOnly,
        without_cover: withoutCover,
        sort,
        limit: PAGE_SIZE,
        offset: 0,
      })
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
  }, [debouncedQ, locationId, tagId, readingStatus, loanedOnly, withoutCover, sort]);

  const handleLoadMore = async () => {
    setLoadingMore(true);
    try {
      const res = await api.listBooks({
        q: debouncedQ,
        location_id: locationId ? Number(locationId) : undefined,
        tag_id: tagId ? Number(tagId) : undefined,
        reading_status: readingStatus || undefined,
        loaned_only: loanedOnly,
        without_cover: withoutCover,
        sort,
        limit: PAGE_SIZE,
        offset: books.length,
      });
      setBooks((prev) => [...prev, ...res.items]);
      setTotal(res.total);
    } finally {
      setLoadingMore(false);
    }
  };

  const activeFiltersCount =
    (locationId ? 1 : 0) +
    (tagId ? 1 : 0) +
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
              {stats.total_books} libros · {stats.total_copies} ejemplares · {stats.active_loans}{' '}
              prestados · {stats.read_this_year} leídos este año
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setStatsOpen((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border text-xs sm:text-sm font-medium transition-colors ${
              statsOpen
                ? 'bg-[var(--sage-soft)] border-[var(--sage)] text-[var(--sage)]'
                : 'bg-[var(--surface)] border-[var(--border)] hover:border-[var(--accent)]'
            }`}
          >
            <BarChart3 className="w-4 h-4" />
            <span>Mi lectura</span>
          </button>
          <Link
            to="/scan"
            className="hidden sm:inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-sm font-medium shadow-sm transition-colors"
          >
            <Plus className="w-4 h-4" />
            Agregar libro
          </Link>
        </div>
      </div>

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

      {/* Search + Sort + View controls */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--ink-muted)]" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar título, autor, editorial o ISBN..."
            className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-sm focus:outline-none focus:border-[var(--accent)]"
          />
        </div>

        <select
          value={sort}
          onChange={(e) =>
            setSort(e.target.value as 'recent' | 'title_asc' | 'author_asc' | 'year_desc')
          }
          className="px-3 py-2.5 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-xs sm:text-sm"
          title="Ordenar catálogo"
        >
          <option value="recent">Más recientes</option>
          <option value="title_asc">Título A–Z</option>
          <option value="author_asc">Autor A–Z</option>
          <option value="year_desc">Año (más nuevo)</option>
        </select>

        <button
          type="button"
          onClick={() => setFiltersOpen((v) => !v)}
          className={`relative px-3.5 py-2.5 rounded-xl border text-sm font-medium flex items-center gap-1.5 transition-colors ${
            filtersOpen || activeFiltersCount > 0
              ? 'bg-[var(--accent)]/10 border-[var(--accent)] text-[var(--accent)]'
              : 'bg-[var(--surface)] border-[var(--border)]'
          }`}
        >
          <SlidersHorizontal className="w-4 h-4" />
          <span className="hidden sm:inline">Filtros</span>
          {activeFiltersCount > 0 && (
            <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-[var(--accent)] text-white text-[10px]">
              {activeFiltersCount}
            </span>
          )}
        </button>

        <div className="flex rounded-xl border border-[var(--border)] bg-[var(--surface)] p-0.5">
          <button
            type="button"
            onClick={() => setViewMode('grid')}
            className={`p-2 rounded-lg ${
              viewMode === 'grid' ? 'bg-[var(--surface-elevated)] shadow-xs' : 'text-[var(--ink-muted)]'
            }`}
            title="Vista grilla"
          >
            <LayoutGrid className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setViewMode('list')}
            className={`p-2 rounded-lg ${
              viewMode === 'list' ? 'bg-[var(--surface-elevated)] shadow-xs' : 'text-[var(--ink-muted)]'
            }`}
            title="Vista lista"
          >
            <List className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Filters Bar */}
      {filtersOpen && (
        <div className="p-4 rounded-2xl bg-[var(--surface)] border border-[var(--border)] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <select
            value={locationId}
            onChange={(e) => setLocationId(e.target.value)}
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
            onChange={(e) => setTagId(e.target.value)}
            className="px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
          >
            <option value="">Todas las etiquetas</option>
            {tags.map((t) => (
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

          <div className="flex flex-wrap items-center justify-between gap-3">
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
            {activeFiltersCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setLocationId('');
                  setTagId('');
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

      {/* Results */}
      {loading ? (
        <div className="py-16 text-center text-sm text-[var(--ink-muted)]">
          Cargando biblioteca...
        </div>
      ) : books.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-[var(--border)] bg-[var(--surface)]/60 p-10 text-center space-y-3">
          <p className="font-serif-editorial text-xl font-medium">
            {debouncedQ || activeFiltersCount > 0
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
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
              {books.map((book) => (
                <BookCard key={book.id} book={book} viewMode="grid" />
              ))}
            </div>
          ) : (
            <div className="space-y-2.5">
              {books.map((book) => (
                <BookCard key={book.id} book={book} viewMode="list" />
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
