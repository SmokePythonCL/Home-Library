import React from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, Check, Star } from 'lucide-react';
import type { Book } from '../types';

interface BookCardProps {
  book: Book;
  viewMode: 'grid' | 'list';
  selectionMode?: boolean;
  selected?: boolean;
  onToggleSelect?: (id: number) => void;
  onQuickReadingChange?: (
    bookId: number,
    status: 'want_to_read' | 'reading' | 'read' | 'abandoned'
  ) => void;
}

/** Cloth-binding colors for books without a cover, so a shelf of them can be told apart. */
const COVER_TINTS = ['bg-[#7A3B2C]', 'bg-[#33564A]', 'bg-[#4A4038]', 'bg-[#34465A]', 'bg-[#6B5328]'];

export function BookCard({
  book,
  viewMode,
  selectionMode = false,
  selected = false,
  onToggleSelect,
  onQuickReadingChange,
}: BookCardProps) {
  const loanedCount = book.copy_count - book.available_count;
  const maxProgress = book.ebooks.reduce(
    (acc, eb) => Math.max(acc, eb.progress?.progress ?? 0),
    0
  );
  const progressPct = Math.round(maxProgress * 100);

  const authors = book.authors.length ? book.authors.join(', ') : 'Autor desconocido';
  const whereabouts =
    book.copy_count > 0
      ? book.copies[0]?.location_name || 'Sin estantería'
      : progressPct > 0
        ? `${progressPct}% leído`
        : 'Digital';

  const handleCardClick = (e: React.MouseEvent) => {
    if (selectionMode && onToggleSelect) {
      e.preventDefault();
      onToggleSelect(book.id);
    }
  };

  if (viewMode === 'list') {
    return (
      <Link
        to={`/books/${book.id}`}
        onClick={handleCardClick}
        className={`flex items-center gap-3.5 p-3 rounded-2xl border transition-colors ${
          selected
            ? 'bg-[var(--accent)]/10 border-[var(--accent)]'
            : 'bg-[var(--surface)] border-[var(--border)] hover:border-[var(--accent)]/60'
        }`}
      >
        {selectionMode && (
          <span
            className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
              selected
                ? 'bg-[var(--accent)] border-[var(--accent)] text-white'
                : 'border-[var(--border)] bg-[var(--surface-elevated)]'
            }`}
          >
            {selected && <Check className="w-3.5 h-3.5" />}
          </span>
        )}
        <div className="w-12 h-17 rounded-lg overflow-hidden shrink-0 bg-[var(--surface-elevated)] border border-[var(--border)] flex items-center justify-center">
          {book.cover_path ? (
            <img
              src={book.cover_path}
              alt={book.title}
              loading="lazy"
              className="w-full h-full object-cover"
            />
          ) : (
            <BookOpen className="w-5 h-5 text-[var(--ink-muted)]" />
          )}
        </div>
        <div className="flex-1 min-w-0">
          <h3 className="font-serif-editorial font-semibold text-base truncate">{book.title}</h3>
          <p className="text-xs text-[var(--ink-muted)] truncate">
            {authors}
          </p>
          <div className="flex flex-wrap items-center gap-2 mt-1.5 text-[11px]">
            {book.copy_count > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-[var(--surface-elevated)] border border-[var(--border)]">
                {book.copy_count} {book.copy_count === 1 ? 'ejemplar' : 'ejemplares'}
              </span>
            )}
            {book.digital_formats.map((fmt) => (
              <span
                key={fmt}
                className="px-2 py-0.5 rounded-full bg-[var(--sage-soft)] text-[var(--sage)] font-semibold uppercase tracking-wide"
              >
                {fmt}
              </span>
            ))}
            {progressPct > 0 && progressPct < 100 && (
              <span className="text-[var(--ink-muted)] font-medium">{progressPct}% leído</span>
            )}
            {loanedCount > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-[var(--accent)]/15 text-[var(--accent)] font-medium">
                {loanedCount} prestado{loanedCount > 1 ? 's' : ''}
              </span>
            )}
            {book.reading?.status === 'read' && (
              <span className="px-2 py-0.5 rounded-full bg-[var(--sage-soft)] text-[var(--sage)] font-medium">
                Leído
              </span>
            )}
          </div>
        </div>
        <div className="flex flex-col items-end gap-1.5 shrink-0">
          {book.reading?.rating && (
            <div className="flex items-center gap-1 text-xs font-medium text-amber-600 dark:text-amber-400">
              <Star className="w-3.5 h-3.5 fill-current" />
              {book.reading.rating}
            </div>
          )}
          {!selectionMode && onQuickReadingChange && (
            <select
              value={book.reading?.status || ''}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onChange={(e) => {
                e.preventDefault();
                e.stopPropagation();
                const val = e.target.value as
                  | ''
                  | 'want_to_read'
                  | 'reading'
                  | 'read'
                  | 'abandoned';
                if (val) onQuickReadingChange(book.id, val);
              }}
              className="px-2 py-1 rounded-lg bg-[var(--surface-elevated)] border border-[var(--border)] text-[11px]"
              title="Cambiar estado de lectura"
            >
              <option value="" disabled>
                Lectura...
              </option>
              <option value="want_to_read">Quiero leer</option>
              <option value="reading">Leyendo</option>
              <option value="read">Leído</option>
              <option value="abandoned">Abandonado</option>
            </select>
          )}
        </div>
      </Link>
    );
  }

  return (
    <Link
      to={`/books/${book.id}`}
      onClick={handleCardClick}
      className={`group flex flex-col rounded-2xl border overflow-hidden transition-all ${
        selected
          ? 'bg-[var(--accent)]/10 border-[var(--accent)] ring-2 ring-[var(--accent)]/40'
          : 'bg-[var(--surface)] border-[var(--border)] hover:border-[var(--accent)]/60'
      }`}
    >
      <div
        className={`relative w-full aspect-[2/3] bg-[var(--surface-elevated)] overflow-hidden ${
          // Without a cover the title goes on it, not repeated below, and it takes that space.
          book.cover_path ? '' : 'grow'
        }`}
      >
        {book.cover_path ? (
          <img
            src={book.cover_path}
            alt={book.title}
            loading="lazy"
            className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
          />
        ) : (
          <div
            className={`absolute inset-0 px-3.5 pt-11 pb-10 flex flex-col text-[#F2ECE1] ${
              COVER_TINTS[book.id % COVER_TINTS.length]
            }`}
          >
            <h3 className="font-serif-editorial font-semibold text-base leading-tight line-clamp-5 break-words hyphens-auto">
              {book.title}
            </h3>
            <p className="text-xs text-[#F2ECE1]/80 mt-2 line-clamp-2">{authors}</p>
          </div>
        )}

        {selectionMode && (
          <span
            className={`absolute top-2 left-2 w-6 h-6 rounded-lg border flex items-center justify-center shadow ${
              selected
                ? 'bg-[var(--accent)] border-[var(--accent)] text-white'
                : 'bg-black/45 border-white/80 text-transparent'
            }`}
          >
            <Check className="w-4 h-4" />
          </span>
        )}

        {loanedCount > 0 && (
          <span className="absolute top-2 right-2 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[var(--accent)] text-white shadow">
            Prestado
          </span>
        )}
        {!selectionMode && book.reading?.status === 'read' && (
          <span className="absolute top-2 left-2 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[var(--sage)] text-white shadow">
            Leído
          </span>
        )}
        {book.digital_formats.length > 0 && (
          <div className="absolute bottom-2 left-2 flex items-center gap-1">
            {book.digital_formats.slice(0, 2).map((fmt) => (
              <span
                key={fmt}
                className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded-md bg-black/70 text-white backdrop-blur-xs"
              >
                {fmt}
              </span>
            ))}
            {book.digital_formats.length > 2 && (
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-black/70 text-white">
                +{book.digital_formats.length - 2}
              </span>
            )}
          </div>
        )}
      </div>

      <div className={`p-3 flex flex-col justify-between gap-2 ${book.cover_path ? 'grow' : ''}`}>
        {book.cover_path && (
          <div>
            <h3 className="font-serif-editorial font-semibold text-sm leading-snug line-clamp-2">
              {book.title}
            </h3>
            <p className="text-xs text-[var(--ink-muted)] truncate mt-0.5">{authors}</p>
          </div>
        )}
        <div className="flex items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
          <span className="truncate">{whereabouts}</span>
          {book.reading?.rating ? (
            <span className="shrink-0 flex items-center gap-0.5 text-amber-600 dark:text-amber-400 font-medium">
              <Star className="w-3 h-3 fill-current" />
              {book.reading.rating}
            </span>
          ) : (
            book.copy_count > 1 && (
              <span className="shrink-0" title={`${book.copy_count} ejemplares`}>
                ×{book.copy_count}
              </span>
            )
          )}
        </div>
      </div>
    </Link>
  );
}
