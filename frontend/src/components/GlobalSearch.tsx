import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { BookOpen, HandHeart, Library, Loader2, Search, Tag, User, X } from 'lucide-react';
import { api } from '../api';
import type { GlobalSearchResponse } from '../types';

type ResultItem = {
  key: string;
  group: string;
  icon: typeof BookOpen;
  title: string;
  detail?: string;
  coverPath?: string | null;
  to: string;
};

function normalize(text: string): string {
  return text.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** Wraps every query token found in `text` (accent-insensitive) in <mark>. */
function Highlight({ text, tokens }: { text: string; tokens: string[] }) {
  if (!tokens.length) return <>{text}</>;
  // NFKD of a precomposed char like "á" yields 2 code units; map normalized positions back.
  const map: number[] = [];
  let norm = '';
  for (let i = 0; i < text.length; i++) {
    const n = normalize(text[i]);
    for (let j = 0; j < n.length; j++) map.push(i);
    norm += n;
  }
  const marks = new Array<boolean>(text.length).fill(false);
  for (const t of tokens) {
    let from = norm.indexOf(t);
    while (from !== -1) {
      for (let k = from; k < from + t.length; k++) marks[map[k]] = true;
      from = norm.indexOf(t, from + t.length);
    }
  }
  const parts: ReactNode[] = [];
  let i = 0;
  while (i < text.length) {
    const on = marks[i];
    let j = i;
    while (j < text.length && marks[j] === on) j++;
    const chunk = text.slice(i, j);
    parts.push(
      on ? (
        <mark key={i} className="bg-[var(--accent)]/20 text-inherit rounded-sm">
          {chunk}
        </mark>
      ) : (
        chunk
      )
    );
    i = j;
  }
  return <>{parts}</>;
}

function toItems(data: GlobalSearchResponse): ResultItem[] {
  const items: ResultItem[] = [];
  for (const b of data.books) {
    const detail = [b.authors.join(', '), b.published_year, b.locations.join(' · ')]
      .filter(Boolean)
      .join(' — ');
    items.push({
      key: `b${b.id}`,
      group: 'Libros',
      icon: BookOpen,
      title: b.subtitle ? `${b.title}: ${b.subtitle}` : b.title,
      detail,
      coverPath: b.cover_path,
      to: `/books/${b.id}`,
    });
  }
  for (const a of data.authors) {
    items.push({
      key: `a${a.name}`,
      group: 'Autores',
      icon: User,
      title: a.name,
      detail: `${a.book_count} ${a.book_count === 1 ? 'libro' : 'libros'}`,
      to: `/?q=${encodeURIComponent(a.name)}`,
    });
  }
  for (const l of data.locations) {
    items.push({
      key: `l${l.id}`,
      group: 'Estanterías',
      icon: Library,
      title: l.name,
      detail: `${l.room ? `${l.room} · ` : ''}${l.book_count} ${l.book_count === 1 ? 'libro' : 'libros'}`,
      to: `/?location_id=${l.id}`,
    });
  }
  for (const t of data.tags) {
    items.push({
      key: `t${t.id}`,
      group: 'Etiquetas',
      icon: Tag,
      title: t.name,
      detail: `${t.book_count} ${t.book_count === 1 ? 'libro' : 'libros'}`,
      to: `/?tag_id=${t.id}`,
    });
  }
  for (const loan of data.loans) {
    items.push({
      key: `p${loan.id}`,
      group: 'Préstamos activos',
      icon: HandHeart,
      title: loan.borrower_name,
      detail: `${loan.book_title}${loan.due_date ? ` · vence ${loan.due_date}` : ''}`,
      to: `/books/${loan.book_id}`,
    });
  }
  return items;
}

export function GlobalSearch({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState('');
  const [data, setData] = useState<GlobalSearchResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);

  useEffect(() => {
    if (!open) return;
    setActive(0);
    inputRef.current?.select();
  }, [open]);

  useEffect(() => {
    const query = q.trim();
    if (!open || query.length < 2) {
      setData(null);
      setLoading(false);
      return;
    }
    const ctrl = new AbortController();
    setLoading(true);
    const timer = setTimeout(() => {
      api
        .globalSearch(query, ctrl.signal)
        .then((res) => {
          setData(res);
          setActive(0);
        })
        .catch(() => {})
        .finally(() => {
          if (!ctrl.signal.aborted) setLoading(false);
        });
    }, 200);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [q, open]);

  const tokens = useMemo(() => normalize(q).match(/[\p{L}\p{N}_]+/gu) ?? [], [q]);
  const items = useMemo(() => (data ? toItems(data) : []), [data]);
  const query = q.trim();
  const seeAllIndex = items.length;
  const optionCount = query.length >= 2 ? items.length + 1 : 0;

  const go = (to: string) => {
    onClose();
    navigate(to);
  };

  const choose = (index: number) => {
    if (index === seeAllIndex) go(`/?q=${encodeURIComponent(query)}`);
    else if (items[index]) go(items[index].to);
  };

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  if (!open) return null;

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown' && optionCount) {
      e.preventDefault();
      setActive((i) => (i + 1) % optionCount);
    } else if (e.key === 'ArrowUp' && optionCount) {
      e.preventDefault();
      setActive((i) => (i - 1 + optionCount) % optionCount);
    } else if (e.key === 'Enter' && optionCount) {
      e.preventDefault();
      choose(active);
    }
  };

  let lastGroup = '';

  return (
    <div
      className="print:hidden fixed inset-0 z-[60] bg-black/45 flex items-start justify-center px-3 pt-[8vh] sm:pt-[12vh]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Buscar en la biblioteca"
        className="w-full max-w-xl rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border)] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <div className="flex items-center gap-2.5 px-4 border-b border-[var(--border)]">
          {loading ? (
            <Loader2 className="w-4 h-4 shrink-0 animate-spin text-[var(--ink-muted)]" />
          ) : (
            <Search className="w-4 h-4 shrink-0 text-[var(--ink-muted)]" />
          )}
          <input
            ref={inputRef}
            autoFocus
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Título, autor, ISBN, etiqueta, estante o prestatario…"
            className="flex-1 py-3.5 bg-transparent text-base sm:text-sm focus:outline-none"
            role="combobox"
            aria-expanded={optionCount > 0}
            aria-controls="global-search-results"
            aria-activedescendant={optionCount ? `gs-opt-${active}` : undefined}
            autoComplete="off"
            enterKeyHint="search"
          />
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-[var(--surface)] text-[var(--ink-muted)]"
            aria-label="Cerrar búsqueda"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div
          ref={listRef}
          id="global-search-results"
          role="listbox"
          className="max-h-[60vh] overflow-y-auto py-1.5"
        >
          {query.length < 2 && (
            <p className="px-4 py-6 text-sm text-center text-[var(--ink-muted)]">
              Escribe al menos 2 letras. Sirven fragmentos: «critura» encuentra «Escritura».
            </p>
          )}

          {query.length >= 2 && data && items.length === 0 && !loading && (
            <p className="px-4 py-6 text-sm text-center text-[var(--ink-muted)]">
              Nada coincide con «{query}».
            </p>
          )}

          {items.map((item, index) => {
            const Icon = item.icon;
            const header = item.group !== lastGroup ? item.group : null;
            lastGroup = item.group;
            return (
              <div key={item.key}>
                {header && (
                  <div className="px-4 pt-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
                    {header}
                  </div>
                )}
                <button
                  type="button"
                  id={`gs-opt-${index}`}
                  role="option"
                  aria-selected={index === active}
                  data-index={index}
                  onMouseMove={() => setActive(index)}
                  onClick={() => choose(index)}
                  className={`w-full flex items-center gap-3 px-4 py-2 text-left ${
                    index === active ? 'bg-[var(--surface)]' : ''
                  }`}
                >
                  {item.coverPath ? (
                    <img
                      src={item.coverPath}
                      alt=""
                      className="w-8 h-11 rounded object-cover shrink-0 border border-[var(--border)]"
                    />
                  ) : (
                    <span className="w-8 h-8 rounded-lg shrink-0 flex items-center justify-center bg-[var(--surface)] text-[var(--accent)]">
                      <Icon className="w-4 h-4" />
                    </span>
                  )}
                  <span className="min-w-0">
                    <span className="block text-sm font-medium truncate">
                      <Highlight text={item.title} tokens={tokens} />
                    </span>
                    {item.detail && (
                      <span className="block text-xs text-[var(--ink-muted)] truncate">
                        <Highlight text={item.detail} tokens={tokens} />
                      </span>
                    )}
                  </span>
                </button>
              </div>
            );
          })}

          {query.length >= 2 && (
            <button
              type="button"
              id={`gs-opt-${seeAllIndex}`}
              role="option"
              aria-selected={active === seeAllIndex}
              data-index={seeAllIndex}
              onMouseMove={() => setActive(seeAllIndex)}
              onClick={() => choose(seeAllIndex)}
              className={`w-full mt-1 px-4 py-2.5 text-left text-sm text-[var(--accent)] font-medium border-t border-[var(--border)] ${
                active === seeAllIndex ? 'bg-[var(--surface)]' : ''
              }`}
            >
              {data?.books_total === 1
                ? 'Ver 1 libro en el catálogo →'
                : data?.books_total
                  ? `Ver los ${data.books_total} libros en el catálogo →`
                  : 'Buscar en el catálogo →'}
            </button>
          )}
        </div>

        <div className="hidden sm:flex gap-4 px-4 py-2 border-t border-[var(--border)] text-[11px] text-[var(--ink-muted)]">
          <span>↑↓ moverse</span>
          <span>Enter abrir</span>
          <span>Esc cerrar</span>
        </div>
      </div>
    </div>
  );
}
