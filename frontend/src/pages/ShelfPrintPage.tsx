import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Printer } from 'lucide-react';
import { api } from '../api';
import { formatLocationLabel } from '../utils/format';
import type { Book, LocationItem } from '../types';

export function ShelfPrintPage() {
  const { id } = useParams();
  const locationId = Number(id);

  const [location, setLocation] = useState<LocationItem | null>(null);
  const [books, setBooks] = useState<Book[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      api.listLocations(),
      api.listBooks({ location_id: locationId, sort: 'title_asc', limit: 200 }),
    ])
      .then(([locs, res]) => {
        setLocation(locs.find((l) => l.id === locationId) || null);
        setBooks(res.items);
      })
      .finally(() => setLoading(false));
  }, [locationId]);

  if (loading) {
    return (
      <div className="py-16 text-center text-sm text-[var(--ink-muted)]">
        Preparando inventario...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="print:hidden flex items-center justify-between gap-3">
        <Link
          to={`/shelves/${locationId}`}
          className="inline-flex items-center gap-1.5 text-sm text-[var(--ink-muted)] hover:text-[var(--ink)]"
        >
          <ArrowLeft className="w-4 h-4" /> Volver al estante
        </Link>

        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[var(--accent)] text-white text-sm font-medium"
        >
          <Printer className="w-4 h-4" /> Imprimir / Guardar PDF
        </button>
      </div>

      <div className="border-b border-[var(--border)] pb-3">
        <h1 className="font-serif-editorial text-2xl font-semibold">
          Inventario: {location ? formatLocationLabel(location) : `Estantería #${locationId}`}
        </h1>
        <p className="text-xs text-[var(--ink-muted)]">
          {books.length} títulos · Generado el {new Date().toLocaleDateString()}
        </p>
      </div>

      {books.length === 0 ? (
        <p className="text-sm text-[var(--ink-muted)]">No hay libros en esta estantería.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="border-b-2 border-[var(--border)] text-[var(--ink-muted)]">
                <th className="py-2 pr-3">#</th>
                <th className="py-2 pr-3">Título</th>
                <th className="py-2 pr-3">Autores</th>
                <th className="py-2 pr-3">ISBN</th>
                <th className="py-2 pr-3">Ej.</th>
                <th className="py-2">Estado</th>
              </tr>
            </thead>
            <tbody>
              {books.map((b, idx) => {
                const shelfCopies = b.copies.filter((c) => c.location_id === locationId);
                const loaned = shelfCopies.filter((c) => c.active_loan).length;
                return (
                  <tr key={b.id} className="border-b border-[var(--border)]/60">
                    <td className="py-2 pr-3 text-[var(--ink-muted)]">{idx + 1}</td>
                    <td className="py-2 pr-3 font-medium">{b.title}</td>
                    <td className="py-2 pr-3">{b.authors.join(', ') || '—'}</td>
                    <td className="py-2 pr-3 font-mono">{b.isbn13 || b.isbn10 || '—'}</td>
                    <td className="py-2 pr-3">{shelfCopies.length || b.copy_count}</td>
                    <td className="py-2">
                      {loaned > 0 ? `Prestado (${loaned})` : 'En estante'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
