import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { LayoutGrid, List, Plus, Search, SlidersHorizontal, X } from 'lucide-react';
import { api } from '../api';
import { BookCard } from '../components/BookCard';
import type { Book, LocationItem, StatsResponse, TagItem } from '../types';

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
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [loading, setLoading] = useState(true);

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
        limit: 100,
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
  }, [debouncedQ, locationId, tagId, readingStatus, loanedOnly]);

  const activeFiltersCount =
    (locationId ? 1 : 0) + (tagId ? 1 : 0) + (readingStatus ? 1 : 0) + (loanedOnly ? 1 : 0);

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
        <Link
          to="/scan"
          className="hidden sm:inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-sm font-medium shadow-sm transition-colors"
        >
          <Plus className="w-4 h-4" />
          Agregar libro
        </Link>
      </div>

      {/* Search + View controls */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--ink-muted)]" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar título, autor, editorial o ISBN..."
            className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-sm focus:outline-none focus:border-[var(--accent)]"
          />
        </div>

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
        <div className="p-4 rounded-2xl bg-[var(--surface)] border border-[var(--border)] grid grid-cols-1 sm:grid-cols-4 gap-3">
          <select
            value={locationId}
            onChange={(e) => setLocationId(e.target.value)}
            className="px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
          >
            <option value="">Todas las estanterías</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name} ({l.copy_count})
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

          <div className="flex items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={loanedOnly}
                onChange={(e) => setLoanedOnly(e.target.checked)}
                className="accent-[var(--accent)] w-4 h-4"
              />
              Solo prestados
            </label>
            {activeFiltersCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setLocationId('');
                  setTagId('');
                  setReadingStatus('');
                  setLoanedOnly(false);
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
        </>
      )}
    </div>
  );
}
