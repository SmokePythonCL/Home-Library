import { useEffect, useState } from 'react';
import { Loader2, Sparkles, X } from 'lucide-react';
import { api } from '../api';
import { geminiAvailable } from '../utils/gemini';
import type { CategorizePreview, TagItem } from '../types';

interface Props {
  tags: TagItem[];
  onApplied: () => Promise<void>;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Asks Gemini to tag the library and lets the user trim the proposal before saving it. */
export function TagCategorizer({ tags, onApplied }: Props) {
  const [available, setAvailable] = useState<boolean | null>(null);
  const [includeTagged, setIncludeTagged] = useState(false);
  const [busy, setBusy] = useState<'asking' | 'applying' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [preview, setPreview] = useState<CategorizePreview | null>(null);
  const [keep, setKeep] = useState<Set<number>>(new Set());

  useEffect(() => {
    let alive = true;
    void geminiAvailable().then((ok) => alive && setAvailable(ok));
    return () => {
      alive = false;
    };
  }, []);

  const tagById = new Map(tags.map((t) => [t.id, t]));
  const toDelete = preview?.obsolete_tags.filter((t) => !keep.has(t.id)) ?? [];
  const toTag = preview?.suggestions.filter((s) => s.tag_ids.length > 0) ?? [];

  const ask = async () => {
    setBusy('asking');
    setError(null);
    setDone(null);
    try {
      setPreview(await api.categorizeTags(includeTagged));
      setKeep(new Set());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo categorizar la biblioteca');
    } finally {
      setBusy(null);
    }
  };

  const apply = async () => {
    setBusy('applying');
    setError(null);
    try {
      const res = await api.applyCategorization({
        assignments: toTag.map(({ book_id, tag_ids }) => ({ book_id, tag_ids })),
        delete_tag_ids: toDelete.map((t) => t.id),
      });
      setPreview(null);
      setDone(
        `Listo: ${plural(res.books_updated, 'libro etiquetado', 'libros etiquetados')} y ${plural(res.tags_deleted, 'etiqueta eliminada', 'etiquetas eliminadas')}.`
      );
      await onApplied();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudieron guardar los cambios');
    } finally {
      setBusy(null);
    }
  };

  const removeSuggestion = (bookId: number, tagId: number) =>
    setPreview(
      (prev) =>
        prev && {
          ...prev,
          suggestions: prev.suggestions.map((s) =>
            s.book_id === bookId ? { ...s, tag_ids: s.tag_ids.filter((t) => t !== tagId) } : s
          ),
        }
    );

  const toggleKeep = (tagId: number) =>
    setKeep((prev) => {
      const next = new Set(prev);
      if (!next.delete(tagId)) next.add(tagId);
      return next;
    });

  const messages = (
    <>
      {error && (
        <p role="alert" className="text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      {done && (
        <p role="status" className="text-xs text-[var(--sage)]">
          {done}
        </p>
      )}
    </>
  );

  if (available === null) return null;

  if (!preview) {
    return (
      <section className="p-4 rounded-2xl bg-[var(--surface)] border border-[var(--border)] space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold">Categorizar la biblioteca</h3>
            <p className="text-xs text-[var(--ink-muted)]">
              {available
                ? 'Gemini recibe título, autores y sinopsis de tus libros y propone etiquetas de esta lista. Revisas todo antes de guardar.'
                : 'Configura GEMINI_API_KEY en el servidor para etiquetar tus libros con IA.'}
            </p>
          </div>
          {available && (
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void ask()}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--accent)] text-white text-sm font-medium shrink-0 disabled:opacity-60"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              {busy ? 'Categorizando...' : 'Categorizar con IA'}
            </button>
          )}
        </div>
        {available && (
          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={includeTagged}
              onChange={(e) => setIncludeTagged(e.target.checked)}
              className="accent-[var(--accent)] w-4 h-4"
            />
            Incluir libros que ya tienen etiquetas de la lista
          </label>
        )}
        {messages}
      </section>
    );
  }

  const nothingToDo = preview.suggestions.length === 0 && preview.obsolete_tags.length === 0;

  return (
    <section className="p-4 rounded-2xl bg-[var(--surface)] border border-[var(--accent)]/60 space-y-4">
      <div>
        <h3 className="text-sm font-semibold">Revisa la propuesta</h3>
        <p className="text-xs text-[var(--ink-muted)]">
          {plural(preview.reviewed, 'libro revisado', 'libros revisados')}. Nada se guarda hasta que
          apliques.
        </p>
        {preview.failed > 0 && (
          <p className="text-xs text-red-600 dark:text-red-400">
            Gemini no respondió para {plural(preview.failed, 'libro', 'libros')}; vuelve a
            categorizar después.
          </p>
        )}
        {preview.remaining > 0 && (
          <p className="text-xs text-[var(--ink-muted)]">
            Quedan {plural(preview.remaining, 'libro', 'libros')} para la próxima pasada.
          </p>
        )}
      </div>

      {nothingToDo && (
        <p className="py-4 text-center text-sm text-[var(--ink-muted)]">
          No hay etiquetas nuevas que proponer.
        </p>
      )}

      {preview.suggestions.length > 0 && (
        <ul className="max-h-96 overflow-y-auto divide-y divide-[var(--border)]">
          {preview.suggestions.map((s) => (
            <li key={s.book_id} className="py-2.5 flex flex-col sm:flex-row sm:items-center gap-2">
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-medium truncate">{s.title}</span>
                <span className="block text-xs text-[var(--ink-muted)] truncate">
                  {s.authors.join(', ') || 'Autor desconocido'}
                </span>
              </span>
              <span className="flex flex-wrap gap-1.5">
                {s.tag_ids.map((id) => {
                  const tag = tagById.get(id);
                  if (!tag) return null;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => removeSuggestion(s.book_id, id)}
                      aria-label={`Quitar ${tag.name} de ${s.title}`}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--surface-elevated)] border border-[var(--border)] hover:border-red-500/60 text-xs"
                    >
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: tag.color }}
                      />
                      {tag.name}
                      <X className="w-3 h-3 text-[var(--ink-muted)]" />
                    </button>
                  );
                })}
                {s.tag_ids.length === 0 && (
                  <span className="text-xs text-[var(--ink-muted)]">Sin cambios</span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}

      {preview.obsolete_tags.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs">
            <strong>Etiquetas automáticas que se eliminarán.</strong>{' '}
            <span className="text-[var(--ink-muted)]">
              Venían de los catálogos externos. Toca las que quieras conservar.
            </span>
          </p>
          <div className="flex flex-wrap gap-1.5">
            {preview.obsolete_tags.map((t) => {
              const kept = keep.has(t.id);
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={kept}
                  onClick={() => toggleKeep(t.id)}
                  className={`px-2.5 py-1 rounded-full border text-xs ${
                    kept
                      ? 'border-[var(--sage)] text-[var(--sage)]'
                      : 'border-[var(--border)] text-[var(--ink-muted)] line-through'
                  }`}
                >
                  {t.name}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {messages}

      <div className="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          onClick={() => setPreview(null)}
          className="px-4 py-2 rounded-xl border border-[var(--border)] text-sm"
        >
          {nothingToDo ? 'Cerrar' : 'Descartar'}
        </button>
        {!nothingToDo && (
          <button
            type="button"
            disabled={busy !== null || (toTag.length === 0 && toDelete.length === 0)}
            onClick={() => void apply()}
            className="px-4 py-2 rounded-xl bg-[var(--accent)] text-white text-sm font-medium disabled:opacity-50"
          >
            {busy
              ? 'Guardando...'
              : `Etiquetar ${plural(toTag.length, 'libro', 'libros')} y eliminar ${plural(toDelete.length, 'etiqueta', 'etiquetas')}`}
          </button>
        )}
      </div>
    </section>
  );
}
