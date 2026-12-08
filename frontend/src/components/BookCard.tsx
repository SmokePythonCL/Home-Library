import { Link } from 'react-router-dom';
import { BookOpen, Star } from 'lucide-react';
import type { Book } from '../types';

interface BookCardProps {
  book: Book;
  viewMode: 'grid' | 'list';
}

export function BookCard({ book, viewMode }: BookCardProps) {
  const loanedCount = book.copy_count - book.available_count;

  if (viewMode === 'list') {
    return (
      <Link
        to={`/books/${book.id}`}
        className="flex items-center gap-4 p-3 rounded-2xl bg-[var(--surface)] border border-[var(--border)] hover:border-[var(--accent)]/60 transition-colors"
      >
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
            <span className="px-2 py-0.5 rounded-full bg-[var(--surface-elevated)] border border-[var(--border)]">
              {book.copy_count} {book.copy_count === 1 ? 'ejemplar' : 'ejemplares'}
            </span>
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
        {book.reading?.rating && (
          <div className="flex items-center gap-1 text-xs font-medium text-amber-600 dark:text-amber-400">
            <Star className="w-3.5 h-3.5 fill-current" />
            {book.reading.rating}
          </div>
        )}
      </Link>
    );
  }

  return (
    <Link
      to={`/books/${book.id}`}
      className="group flex flex-col rounded-2xl bg-[var(--surface)] border border-[var(--border)] overflow-hidden hover:border-[var(--accent)]/60 transition-all"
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

        {loanedCount > 0 && (
          <span className="absolute top-2 right-2 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[var(--accent)] text-white shadow">
            Prestado
          </span>
        )}
        {book.reading?.status === 'read' && (
          <span className="absolute top-2 left-2 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[var(--sage)] text-white shadow">
            Leído
          </span>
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
            {book.copy_count} {book.copy_count === 1 ? 'ejemplar' : 'ej.'}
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
