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
            {book.authors.length ? book.authors.join(', ') : 'Autor desconocido'}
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
      <div className="relative aspect-[2/3] w-full bg-[var(--surface-elevated)] overflow-hidden">
        {book.cover_path ? (
          <img
            src={book.cover_path}
            alt={book.title}
            loading="lazy"
            className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
          />
        ) : (
          <div className="w-full h-full p-4 flex flex-col justify-between bg-gradient-to-br from-[var(--surface)] to-[var(--border)]/60">
            <BookOpen className="w-6 h-6 text-[var(--accent)] opacity-70" />
            <div>
              <div className="font-serif-editorial font-semibold text-sm line-clamp-3 leading-snug">
                {book.title}
              </div>
              {book.authors[0] && (
                <div className="text-[11px] text-[var(--ink-muted)] mt-1 truncate">
                  {book.authors[0]}
                </div>
              )}
            </div>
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

      <div className="p-3 flex-1 flex flex-col justify-between">
        <div>
          <h3 className="font-serif-editorial font-semibold text-sm leading-snug line-clamp-2">
            {book.title}
          </h3>
          <p className="text-xs text-[var(--ink-muted)] truncate mt-0.5">
            {book.authors.length ? book.authors.join(', ') : 'Autor desconocido'}
          </p>
        </div>

        <div className="flex items-center justify-between mt-2 pt-2 border-t border-[var(--border)]/60 text-[11px] text-[var(--ink-muted)]">
          <span>
            {book.copy_count > 0
              ? `${book.copy_count} ${book.copy_count === 1 ? 'ejemplar' : 'ej.'}`
              : progressPct > 0
                ? `${progressPct}% leído`
                : 'Digital'}
          </span>
          {book.reading?.rating ? (
            <span className="flex items-center gap-0.5 text-amber-600 dark:text-amber-400 font-medium">
              <Star className="w-3 h-3 fill-current" />
              {book.reading.rating}
            </span>
          ) : (
            book.copies[0]?.location_name && (
              <span className="truncate max-w-[90px]">{book.copies[0].location_name}</span>
            )
          )}
        </div>
      </div>
    </Link>
  );
}
