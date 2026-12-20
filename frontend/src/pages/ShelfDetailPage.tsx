import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, BookOpen, Edit3, Plus, Printer, Trash2 } from 'lucide-react';
import { api } from '../api';
import { ShelfFormModal } from '../components/ShelfFormModal';
import { groupByRoom } from '../utils/format';
import type { Book, LocationItem } from '../types';

const MAX_BOOKS = 200;

export function ShelfDetailPage() {
  const shelfId = Number(useParams().id);
  const navigate = useNavigate();

  const [locations, setLocations] = useState<LocationItem[]>([]);
  const [books, setBooks] = useState<Book[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    const [locs, res] = await Promise.all([
      api.listLocations(),
      api.listBooks({ location_id: shelfId, sort: 'title_asc', limit: MAX_BOOKS }),
    ]);
    setLocations(locs);
    setBooks(res.items);
    setTotal(res.total);
  }, [shelfId]);

  useEffect(() => {
    setLoading(true);
    setError(null);
    load()
      .catch(() => setError('No se pudo cargar el estante. Recarga la página.'))
      .finally(() => setLoading(false));
  }, [load]);

  const shelf = locations.find((l) => l.id === shelfId);

  const handleDelete = async () => {
    if (!shelf) return;
    const usage =
      shelf.copy_count > 0
        ? ` ${shelf.copy_count === 1 ? 'Su ejemplar quedará' : `Sus ${shelf.copy_count} ejemplares quedarán`} sin ubicación; los libros no se borran.`
        : '';
    if (!window.confirm(`¿Eliminar el estante "${shelf.name}"?${usage}`)) return;
    try {
      await api.deleteLocation(shelf.id);
      navigate('/shelves');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo eliminar el estante');
    }
  };

  const backLink = (
    <Link
      to="/shelves"
      className="inline-flex items-center gap-1.5 text-sm text-[var(--ink-muted)] hover:text-[var(--ink)]"
    >
      <ArrowLeft className="w-4 h-4" /> Estanterías
    </Link>
  );

  if (loading || !shelf) {
    return (
      <div className="space-y-5">
        {backLink}
        <p className="py-12 text-center text-sm text-[var(--ink-muted)]">
          {loading ? 'Cargando estante...' : (error ?? 'Este estante no existe.')}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-2">
        {backLink}
        <div className="flex items-center gap-1 text-[var(--ink-muted)]">
          <Link
            to={`/shelves/${shelf.id}/print`}
            className="p-2 rounded-lg hover:text-[var(--accent)]"
            aria-label="Inventario imprimible"
            title="Inventario imprimible"
          >
            <Printer className="w-4 h-4" />
          </Link>
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="p-2 rounded-lg hover:text-[var(--accent)]"
            aria-label="Editar estante"
            title="Editar estante"
          >
            <Edit3 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => void handleDelete()}
            className="p-2 rounded-lg hover:text-red-500"
            aria-label="Eliminar estante"
            title="Eliminar estante"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="min-w-0">
          {shelf.room && <p className="text-sm text-[var(--accent)]">{shelf.room}</p>}
          <h2 className="font-serif-editorial text-2xl sm:text-3xl font-semibold break-words">
            {shelf.name}
          </h2>
          {shelf.description && (
            <p className="text-sm text-[var(--ink-muted)]">{shelf.description}</p>
          )}
          <p className="text-xs sm:text-sm text-[var(--ink-muted)] mt-0.5">
            {total} {total === 1 ? 'libro' : 'libros'} · {shelf.copy_count}{' '}
            {shelf.copy_count === 1 ? 'ejemplar' : 'ejemplares'}
          </p>
        </div>
        <Link
          to={`/scan?location_id=${shelf.id}`}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-sm font-medium shrink-0"
        >
          <Plus className="w-4 h-4" /> Agregar libro aquí
        </Link>
      </div>

      {error && (
        <p role="alert" className="text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      )}

      {books.length === 0 ? (
        <p className="rounded-3xl border border-dashed border-[var(--border)] p-10 text-center text-sm text-[var(--ink-muted)]">
          No hay libros en este estante.
        </p>
      ) : (
        <ul className="rounded-2xl bg-[var(--surface)] border border-[var(--border)] divide-y divide-[var(--border)]">
          {books.map((book) => {
            const here = book.copies.filter((c) => c.location_id === shelfId);
            const loaned = here.filter((c) => c.active_loan).length;
            return (
              <li key={book.id}>
                <Link
                  to={`/books/${book.id}`}
                  className="flex items-center gap-3 px-3 py-2.5 hover:text-[var(--accent)]"
                >
                  <span className="w-9 h-13 rounded-md overflow-hidden shrink-0 bg-[var(--surface-elevated)] border border-[var(--border)] flex items-center justify-center">
                    {book.cover_path ? (
                      <img src={book.cover_path} alt="" className="w-full h-full object-cover" />
                    ) : (
                      <BookOpen className="w-4 h-4 text-[var(--ink-muted)]" />
                    )}
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-medium truncate">{book.title}</span>
                    <span className="block text-xs text-[var(--ink-muted)] truncate">
                      {book.authors.join(', ') || 'Autor desconocido'}
                    </span>
                  </span>
                  {here.length > 1 && (
                    <span className="text-xs text-[var(--ink-muted)] shrink-0">×{here.length}</span>
                  )}
                  {loaned > 0 && (
                    <span className="text-xs font-medium text-[var(--accent)] shrink-0">
                      {loaned === here.length ? 'Prestado' : `${loaned} prestado(s)`}
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {total > books.length && (
        <Link
          to={`/?location_id=${shelf.id}`}
          className="block text-center text-sm text-[var(--accent)] hover:underline"
        >
          Ver los {total} libros en el catálogo
        </Link>
      )}

      {editing && (
        <ShelfFormModal
          shelf={shelf}
          rooms={groupByRoom(locations).map((r) => r.name).filter(Boolean)}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            void load();
          }}
        />
      )}
    </div>
  );
}
