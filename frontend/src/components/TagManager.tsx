import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Trash2 } from 'lucide-react';
import { api } from '../api';
import { foldText } from '../utils/format';
import type { TagItem } from '../types';

interface Props {
  tags: TagItem[];
  onChange: () => Promise<void>;
}

/** One field both filters the list and names the tag to create. */
export function TagManager({ tags, onChange }: Props) {
  const [text, setText] = useState('');
  const [color, setColor] = useState('#B4533C');
  const [error, setError] = useState<string | null>(null);

  const needle = foldText(text.trim());
  const visible = useMemo(
    () =>
      tags
        .filter((t) => foldText(t.name).includes(needle))
        .sort((a, b) => b.book_count - a.book_count || a.name.localeCompare(b.name, 'es')),
    [tags, needle]
  );
  const exists = tags.some((t) => foldText(t.name) === needle);

  const run = async (action: () => Promise<unknown>) => {
    setError(null);
    try {
      await action();
      await onChange();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar la etiqueta');
    }
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const name = text.trim();
    if (!name || exists) return;
    void run(async () => {
      await api.createTag({ name, color });
      setText('');
    });
  };

  const handleDelete = (tag: TagItem) => {
    const usage =
      tag.book_count > 0
        ? ` Se quitará de ${tag.book_count} ${tag.book_count === 1 ? 'libro' : 'libros'}; los libros no se borran.`
        : '';
    if (!window.confirm(`¿Eliminar la etiqueta "${tag.name}"?${usage}`)) return;
    void run(() => api.deleteTag(tag.id));
  };

  return (
    <div className="space-y-3">
      <form onSubmit={handleCreate} className="flex gap-2">
        <input
          type="text"
          value={text}
          maxLength={80}
          onChange={(e) => setText(e.target.value)}
          placeholder="Filtrar o crear etiqueta"
          aria-label="Filtrar o crear etiqueta"
          className="flex-1 min-w-0 px-3.5 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-sm"
        />
        {needle && !exists && (
          <>
            <input
              type="color"
              value={color}
              onChange={(e) => setColor(e.target.value)}
              aria-label="Color de la etiqueta"
              className="w-11 h-10 rounded-xl bg-[var(--surface)] border border-[var(--border)] p-1 cursor-pointer"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--accent)] text-white text-sm font-medium"
            >
              <Plus className="w-4 h-4" /> Crear
            </button>
          </>
        )}
      </form>

      {error && (
        <p role="alert" className="text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      )}

      {visible.length === 0 ? (
        <p className="py-8 text-center text-sm text-[var(--ink-muted)]">
          {needle ? 'Ninguna etiqueta coincide.' : 'Aún no hay etiquetas.'}
        </p>
      ) : (
        <ul className="rounded-2xl bg-[var(--surface)] border border-[var(--border)] divide-y divide-[var(--border)]">
          {visible.map((tag) => (
            <li key={tag.id} className="flex items-center gap-2 pl-4 pr-2">
              <Link
                to={`/?tag_id=${tag.id}`}
                className="flex-1 min-w-0 flex items-center gap-3 py-3 text-sm hover:text-[var(--accent)]"
              >
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: tag.color }}
                />
                <span className="flex-1 min-w-0 truncate font-medium">{tag.name}</span>
                <span className="text-xs text-[var(--ink-muted)] shrink-0">
                  {tag.book_count} {tag.book_count === 1 ? 'libro' : 'libros'}
                </span>
              </Link>
              <button
                type="button"
                onClick={() => handleDelete(tag)}
                className="p-2 rounded-lg text-[var(--ink-muted)] hover:text-red-500"
                aria-label={`Eliminar etiqueta ${tag.name}`}
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
