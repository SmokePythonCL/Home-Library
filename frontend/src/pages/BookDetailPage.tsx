import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  BookOpen,
  Camera,
  Edit3,
  HandHeart,
  Plus,
  RotateCcw,
  Star,
  Trash2,
} from 'lucide-react';
import { api } from '../api';
import { formatLocationLabel } from '../utils/format';
import type { Book, CopyItem, LocationItem, TagItem } from '../types';

export function BookDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const bookId = Number(id);

  const [book, setBook] = useState<Book | null>(null);
  const [locations, setLocations] = useState<LocationItem[]>([]);
  const [allTags, setAllTags] = useState<TagItem[]>([]);
  const [loading, setLoading] = useState(true);

  // Reading log form
  const [rStatus, setRStatus] = useState<'want_to_read' | 'reading' | 'read' | 'abandoned'>(
    'want_to_read'
  );
  const [rRating, setRRating] = useState<number>(0);
  const [rNotes, setRNotes] = useState('');
  const [savingReading, setSavingReading] = useState(false);

  // Edit modal
  const [editing, setEditing] = useState(false);
  const [eTitle, setETitle] = useState('');
  const [eAuthors, setEAuthors] = useState('');
  const [ePublisher, setEPublisher] = useState('');
  const [eYear, setEYear] = useState('');
  const [eDesc, setEDesc] = useState('');
  const [eTagIds, setETagIds] = useState<number[]>([]);

  // Loan modal
  const [loanCopy, setLoanCopy] = useState<CopyItem | null>(null);
  const [borrowerName, setBorrowerName] = useState('');
  const [borrowerContact, setBorrowerContact] = useState('');
  const [dueDate, setDueDate] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [b, locs, tgs] = await Promise.all([
        api.getBook(bookId),
        api.listLocations(),
        api.listTags(),
      ]);
      setBook(b);
      setLocations(locs);
      setAllTags(tgs);
      if (b.reading) {
        setRStatus(b.reading.status);
        setRRating(b.reading.rating || 0);
        setRNotes(b.reading.notes || '');
      }
      setETitle(b.title);
      setEAuthors(b.authors.join(', '));
      setEPublisher(b.publisher || '');
      setEYear(b.published_year ? String(b.published_year) : '');
      setEDesc(b.description || '');
      setETagIds(b.tags.map((t) => t.id));
    } finally {
      setLoading(false);
    }
  }, [bookId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSaveReading = async () => {
    setSavingReading(true);
    try {
      await api.upsertReading(bookId, {
        status: rStatus,
        rating: rRating > 0 ? rRating : null,
        notes: rNotes.trim() || null,
      });
      await load();
    } finally {
      setSavingReading(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    await api.updateBook(bookId, {
      title: eTitle.trim(),
      authors: eAuthors
        .split(',')
        .map((a) => a.trim())
        .filter(Boolean),
      publisher: ePublisher.trim() || null,
      published_year: eYear ? Number(eYear) : null,
      description: eDesc.trim() || null,
      tag_ids: eTagIds,
    });
    setEditing(false);
    await load();
  };

  const handleCoverUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await api.uploadCover(bookId, file);
    await load();
  };

  const handleAddCopy = async () => {
    await api.addCopy(bookId, { condition: 'bueno' });
    await load();
  };

  const handleCopyLocation = async (copyId: number, locVal: string) => {
    await api.updateCopy(bookId, copyId, {
      location_id: locVal ? Number(locVal) : null,
    });
    await load();
  };

  const handleDeleteCopy = async (copyId: number) => {
    await api.deleteCopy(bookId, copyId);
    await load();
  };

  const handleCreateLoan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!loanCopy) return;
    await api.createLoan({
      copy_id: loanCopy.id,
      borrower_name: borrowerName.trim(),
      borrower_contact: borrowerContact.trim() || null,
      due_date: dueDate || null,
    });
    setLoanCopy(null);
    setBorrowerName('');
    setBorrowerContact('');
    setDueDate('');
    await load();
  };

  const handleReturnLoan = async (loanId: number) => {
    await api.returnLoan(loanId);
    await load();
  };

  const handleDeleteBook = async () => {
    if (!window.confirm('¿Eliminar este libro y todos sus ejemplares?')) return;
    await api.deleteBook(bookId);
    navigate('/');
  };

  if (loading) {
    return <div className="py-16 text-center text-sm text-[var(--ink-muted)]">Cargando ficha...</div>;
  }

  if (!book) {
    return <div className="py-16 text-center text-sm">Libro no encontrado.</div>;
  }

  return (
    <div className="space-y-6">
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="inline-flex items-center gap-1.5 text-sm text-[var(--ink-muted)] hover:text-[var(--ink)]"
        >
          <ArrowLeft className="w-4 h-4" /> Volver
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-xs font-medium"
          >
            <Edit3 className="w-3.5 h-3.5" /> Editar
          </button>
          <button
            type="button"
            onClick={handleDeleteBook}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-red-500/30 text-red-600 dark:text-red-400 text-xs font-medium"
          >
            <Trash2 className="w-3.5 h-3.5" /> Eliminar
          </button>
        </div>
      </div>

      {/* Main Editorial Header */}
      <div className="grid grid-cols-1 md:grid-cols-[200px_1fr] gap-6 p-5 sm:p-6 rounded-3xl bg-[var(--surface)] border border-[var(--border)]">
        <div className="flex flex-col items-center gap-2">
          <div className="w-40 md:w-full aspect-[2/3] rounded-2xl overflow-hidden bg-[var(--surface-elevated)] border border-[var(--border)] flex items-center justify-center shadow-sm">
            {book.cover_path ? (
              <img src={book.cover_path} alt={book.title} className="w-full h-full object-cover" />
            ) : (
              <BookOpen className="w-10 h-10 text-[var(--ink-muted)]" />
            )}
          </div>
          <div className="flex items-center gap-3">
            <label className="inline-flex items-center gap-1.5 text-xs text-[var(--accent)] font-medium cursor-pointer hover:underline">
              <Camera className="w-3.5 h-3.5" /> Cambiar portada
              <input type="file" accept="image/*" onChange={handleCoverUpload} className="hidden" />
            </label>
            {book.cover_path && (
              <button
                type="button"
                onClick={async () => {
                  await api.updateBook(bookId, { cover_path: null });
                  await load();
                }}
                className="inline-flex items-center gap-1 text-xs text-red-600 dark:text-red-400 hover:underline"
              >
                <Trash2 className="w-3.5 h-3.5" /> Quitar
              </button>
            )}
          </div>
        </div>

        <div className="space-y-3">
          <div>
            <h1 className="font-serif-editorial text-2xl sm:text-3xl font-semibold leading-tight">
              {book.title}
            </h1>
            {book.subtitle && (
              <p className="text-sm text-[var(--ink-muted)] mt-0.5">{book.subtitle}</p>
            )}
            <p className="text-base font-medium text-[var(--accent)] mt-1">
              {book.authors.length ? book.authors.join(', ') : 'Autor desconocido'}
            </p>
          </div>

          <div className="flex flex-wrap gap-2 text-xs text-[var(--ink-muted)]">
            {book.publisher && <span>Editorial: {book.publisher}</span>}
            {book.published_year && <span>· {book.published_year}</span>}
            {book.page_count && <span>· {book.page_count} págs.</span>}
            {book.language && <span>· Idioma: {book.language.toUpperCase()}</span>}
            {book.isbn13 && <span>· ISBN: {book.isbn13}</span>}
          </div>

          {book.tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {book.tags.map((t) => (
                <span
                  key={t.id}
                  className="text-xs px-2.5 py-0.5 rounded-full bg-[var(--surface-elevated)] border border-[var(--border)]"
                >
                  {t.name}
                </span>
              ))}
            </div>
          )}

          {book.description && (
            <p className="text-sm leading-relaxed text-[var(--ink)]/90 whitespace-pre-line pt-1">
              {book.description}
            </p>
          )}
        </div>
      </div>

      {/* Copies & Loans */}
      <section className="p-5 rounded-3xl bg-[var(--surface)] border border-[var(--border)] space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-serif-editorial text-xl font-semibold">
            Ejemplares ({book.copies.length})
          </h2>
          <button
            type="button"
            onClick={handleAddCopy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--accent)] text-white text-xs font-medium"
          >
            <Plus className="w-3.5 h-3.5" /> +1 Ejemplar
          </button>
        </div>

        <div className="space-y-2.5">
          {book.copies.map((copy) => (
            <div
              key={copy.id}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border)]"
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold">Ejemplar #{copy.copy_number}</span>
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--surface)] border border-[var(--border)] capitalize">
                    {copy.condition}
                  </span>
                  {copy.active_loan ? (
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--accent)]/15 text-[var(--accent)] font-medium">
                      Prestado a {copy.active_loan.borrower_name}
                    </span>
                  ) : (
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--sage-soft)] text-[var(--sage)] font-medium">
                      Disponible
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={copy.location_id || ''}
                  onChange={(e) => handleCopyLocation(copy.id, e.target.value)}
                  className="px-2.5 py-1.5 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-xs"
                >
                  <option value="">Sin ubicación</option>
                  {locations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {formatLocationLabel(l)}
                    </option>
                  ))}
                </select>

                {copy.active_loan ? (
                  <button
                    type="button"
                    onClick={() => handleReturnLoan(copy.active_loan!.id)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[var(--sage)] text-white text-xs font-medium"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Marcar devuelto
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setLoanCopy(copy)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[var(--accent)] text-white text-xs font-medium"
                  >
                    <HandHeart className="w-3.5 h-3.5" /> Prestar
                  </button>
                )}

                {book.copies.length > 1 && (
                  <button
                    type="button"
                    onClick={() => handleDeleteCopy(copy.id)}
                    className="p-1.5 rounded-lg text-[var(--ink-muted)] hover:text-red-500"
                    title="Eliminar ejemplar"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Personal Reading Log */}
      <section className="p-5 rounded-3xl bg-[var(--surface)] border border-[var(--border)] space-y-4">
        <h2 className="font-serif-editorial text-xl font-semibold">Mi lectura</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium mb-1">Estado</label>
            <select
              value={rStatus}
              onChange={(e) =>
                setRStatus(e.target.value as 'want_to_read' | 'reading' | 'read' | 'abandoned')
              }
              className="w-full px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
            >
              <option value="want_to_read">Quiero leer</option>
              <option value="reading">Leyendo</option>
              <option value="read">Leído</option>
              <option value="abandoned">Abandonado</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Calificación</label>
            <div className="flex items-center gap-1.5 py-1.5">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setRRating(rRating === n ? 0 : n)}
                  className="p-1"
                >
                  <Star
                    className={`w-6 h-6 ${
                      n <= rRating
                        ? 'fill-amber-500 text-amber-500'
                        : 'text-[var(--ink-muted)]/40'
                    }`}
                  />
                </button>
              ))}
            </div>
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium mb-1">Notas / Reseña personal</label>
            <textarea
              rows={2}
              value={rNotes}
              onChange={(e) => setRNotes(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
            />
          </div>
        </div>
        <div className="flex justify-end">
          <button
            type="button"
            disabled={savingReading}
            onClick={handleSaveReading}
            className="px-4 py-2 rounded-xl bg-[var(--sage)] text-white text-sm font-medium"
          >
            {savingReading ? 'Guardando...' : 'Guardar lectura'}
          </button>
        </div>
      </section>

      {/* Loan Modal */}
      {loanCopy && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          onClick={() => setLoanCopy(null)}
        >
          <form
            onSubmit={handleCreateLoan}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-3xl bg-[var(--surface-elevated)] border border-[var(--border)] p-6 space-y-4"
          >
            <h3 className="font-serif-editorial text-xl font-semibold">
              Prestar ejemplar #{loanCopy.copy_number}
            </h3>
            <div>
              <label className="block text-xs font-medium mb-1">¿A quién se presta? *</label>
              <input
                type="text"
                required
                value={borrowerName}
                onChange={(e) => setBorrowerName(e.target.value)}
                placeholder="Nombre de la persona"
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Contacto (opcional)</label>
              <input
                type="text"
                value={borrowerContact}
                onChange={(e) => setBorrowerContact(e.target.value)}
                placeholder="Teléfono o correo"
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Fecha devolución estimada</label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setLoanCopy(null)}
                className="px-4 py-2 rounded-xl border border-[var(--border)] text-sm"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[var(--accent)] text-white text-sm font-medium"
              >
                Confirmar préstamo
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Book Modal */}
      {editing && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          onClick={() => setEditing(false)}
        >
          <form
            onSubmit={handleSaveEdit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-3xl bg-[var(--surface-elevated)] border border-[var(--border)] p-6 space-y-4"
          >
            <h3 className="font-serif-editorial text-xl font-semibold">Editar libro</h3>
            <div>
              <label className="block text-xs font-medium mb-1">Título *</label>
              <input
                type="text"
                required
                value={eTitle}
                onChange={(e) => setETitle(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Autores (coma)</label>
              <input
                type="text"
                value={eAuthors}
                onChange={(e) => setEAuthors(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Editorial</label>
                <input
                  type="text"
                  value={ePublisher}
                  onChange={(e) => setEPublisher(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Año</label>
                <input
                  type="number"
                  value={eYear}
                  onChange={(e) => setEYear(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-sm"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Sinopsis</label>
              <textarea
                rows={3}
                value={eDesc}
                onChange={(e) => setEDesc(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-sm"
              />
            </div>
            {allTags.length > 0 && (
              <div>
                <label className="block text-xs font-medium mb-1">Etiquetas</label>
                <div className="flex flex-wrap gap-1.5">
                  {allTags.map((t) => {
                    const sel = eTagIds.includes(t.id);
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() =>
                          setETagIds((prev) =>
                            sel ? prev.filter((x) => x !== t.id) : [...prev, t.id]
                          )
                        }
                        className={`text-xs px-2.5 py-1 rounded-full border ${
                          sel
                            ? 'bg-[var(--accent)] text-white border-[var(--accent)]'
                            : 'bg-[var(--surface)] border-[var(--border)]'
                        }`}
                      >
                        {t.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="px-4 py-2 rounded-xl border border-[var(--border)] text-sm"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[var(--accent)] text-white text-sm font-medium"
              >
                Guardar cambios
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
