import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Loader2, Sparkles, Undo2, X } from 'lucide-react';
import { api } from '../api';
import { useErrorDialog } from '../context/ErrorDialogContext';
import { geminiAvailable } from '../utils/gemini';
import type { CategorizePreview, TagItem } from '../types';

interface Props {
  tags: TagItem[];
  onApplied: () => Promise<void>;
}

const MODES = [
  {
    reorganize: true,
    title: 'Reorganizar todo',
    detail:
      'Revisa todos los libros, corrige las etiquetas que no calzan y une las repetidas. Tus etiquetas propias se conservan.',
  },
  {
    reorganize: false,
    title: 'Solo libros sin etiquetas',
    detail: 'Etiqueta lo que falta y no toca el resto.',
  },
];

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const changeKey = (bookId: number, tagId: number) => `${bookId}:${tagId}`;

/** Asks Gemini to tag or reorganize the library and lets the user trim the proposal before saving it. */
export function TagCategorizer({ tags, onApplied }: Props) {
  const [available, setAvailable] = useState<boolean | null>(null);
  const [reorganize, setReorganize] = useState(true);
  const [progress, setProgress] = useState<{ seen: number; total: number } | null>(null);
  const [split, setSplit] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState<'asking' | 'applying' | null>(null);
  const showError = useErrorDialog();
  const [done, setDone] = useState<string | null>(null);
  const [preview, setPreview] = useState<CategorizePreview | null>(null);
  const [keep, setKeep] = useState<Set<number>>(new Set());
  // Changes the user turned off, as `changeKey`; they stay visible so a stray tap can be undone.
  const [undone, setUndone] = useState<Set<string>>(new Set());
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    void geminiAvailable().then((ok) => mounted.current && setAvailable(ok));
    return () => {
      mounted.current = false;
    };
  }, []);

  const tagById = new Map(tags.map((t) => [t.id, t]));
  const toDelete = preview?.obsolete_tags.filter((t) => !keep.has(t.id)) ?? [];
  const toTag = (preview?.suggestions ?? [])
    .map(({ book_id, tag_ids, remove_tag_ids }) => ({
      book_id,
      tag_ids: tag_ids.filter((id) => !undone.has(changeKey(book_id, id))),
      remove_tag_ids: remove_tag_ids.filter((id) => !undone.has(changeKey(book_id, id))),
    }))
    .filter((s) => s.tag_ids.length > 0 || s.remove_tag_ids.length > 0);
  const toMerge = preview?.merges.filter((m) => !split.has(m.tag_id)) ?? [];

  /** Goes through the library in short runs, so no request outlives the tunnel's timeout. */
  const ask = async () => {
    setBusy('asking');
    setDone(null);
    setProgress(null);
    let found: CategorizePreview | null = null;
    try {
      do {
        const seen: number = found ? found.reviewed + found.failed : 0;
        const run: CategorizePreview = await api.categorizeTags({
          reorganize,
          skip: seen,
          merges: found && !found.merges_failed ? found.merges : null,
        });
        // Left the page: stop spending Gemini's quota on a proposal nobody will see.
        if (!mounted.current) return;
        found = found
          ? {
              ...run,
              suggestions: [...found.suggestions, ...run.suggestions],
              reviewed: found.reviewed + run.reviewed,
              failed: found.failed + run.failed,
            }
          : run;
        const reached = found.reviewed + found.failed;
        setProgress({ seen: reached, total: reached + found.remaining });
      } while (found.remaining > 0);
    } catch (err) {
      if (!mounted.current) return;
      // What was already reviewed is still worth showing; `remaining` tells what is missing.
      showError('No se pudo revisar toda la biblioteca', err);
    } finally {
      if (found) {
        setPreview(found);
        setKeep(new Set());
        setSplit(new Set());
        setUndone(new Set());
      }
      setBusy(null);
    }
  };

  const apply = async () => {
    setBusy('applying');
    try {
      const res = await api.applyCategorization({
        assignments: toTag,
        merges: toMerge,
        delete_tag_ids: toDelete.map((t) => t.id),
      });
      setPreview(null);
      setProgress(null);
      setDone(
        `Listo: ${plural(res.books_updated, 'libro actualizado', 'libros actualizados')} y ${plural(res.tags_deleted, 'etiqueta eliminada', 'etiquetas eliminadas')}.`
      );
    } catch (err) {
      showError('No se pudieron guardar los cambios', err);
      setBusy(null);
      return;
    }
    try {
      await onApplied();
    } catch (err) {
      showError('Los cambios se guardaron, pero no se pudo actualizar la lista', err);
    } finally {
      setBusy(null);
    }
  };

  const toggled = <T,>(prev: Set<T>, id: T) => {
    const next = new Set(prev);
    if (!next.delete(id)) next.add(id);
    return next;
  };

  const messages = (
    <>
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
            <h3 className="text-sm font-semibold">Ordenar categorías con IA</h3>
            <p className="text-xs text-[var(--ink-muted)]">
              {available
                ? 'Gemini lee título, autores y sinopsis de tus libros y propone cómo etiquetarlos. Revisas todo antes de guardar.'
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
              {busy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              {!busy
                ? 'Proponer cambios'
                : progress
                  ? `Revisados ${progress.seen} de ${progress.total}`
                  : 'Revisando libros...'}
            </button>
          )}
        </div>
        {available && (
          <fieldset className="grid sm:grid-cols-2 gap-2">
            <legend className="sr-only">Qué libros revisar</legend>
            {MODES.map((mode) => (
              <label
                key={mode.title}
                className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer ${
                  reorganize === mode.reorganize
                    ? 'border-[var(--accent)]'
                    : 'border-[var(--border)]'
                }`}
              >
                <input
                  type="radio"
                  name="categorize-mode"
                  checked={reorganize === mode.reorganize}
                  disabled={busy !== null}
                  onChange={() => setReorganize(mode.reorganize)}
                  className="accent-[var(--accent)] w-4 h-4 mt-0.5 shrink-0"
                />
                <span>
                  <span className="block text-sm font-medium">{mode.title}</span>
                  <span className="block text-xs text-[var(--ink-muted)]">{mode.detail}</span>
                </span>
              </label>
            ))}
          </fieldset>
        )}
        {messages}
      </section>
    );
  }

  const nothingToDo =
    preview.suggestions.length === 0 &&
    preview.merges.length === 0 &&
    preview.obsolete_tags.length === 0;

  return (
    <section className="p-4 rounded-2xl bg-[var(--surface)] border border-[var(--accent)]/60 space-y-4">
      <div>
        <h3 className="text-sm font-semibold">Revisa la propuesta</h3>
        <p className="text-xs text-[var(--ink-muted)]">
          {plural(preview.reviewed, 'libro revisado', 'libros revisados')}, {toTag.length} con
          cambios. Lo tachado se quita; toca una etiqueta para deshacer ese cambio y otra vez para
          recuperarlo. Nada se guarda hasta que apliques.
        </p>
        {preview.failed > 0 && (
          <p className="text-xs text-red-600 dark:text-red-400">
            Gemini no respondió para {plural(preview.failed, 'libro', 'libros')}; vuelve a
            categorizar después.
          </p>
        )}
        {preview.merges_failed && (
          <p className="text-xs text-red-600 dark:text-red-400">
            No se pudo revisar si hay etiquetas repetidas; vuelve a intentarlo después.
          </p>
        )}
        {preview.remaining > 0 && (
          <p className="text-xs text-[var(--ink-muted)]">
            Faltó revisar {plural(preview.remaining, 'libro', 'libros')}.
          </p>
        )}
      </div>

      {nothingToDo && (
        <p className="py-4 text-center text-sm text-[var(--ink-muted)]">
          No hay cambios que proponer.
        </p>
      )}

      {preview.merges.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs">
            <strong>Etiquetas repetidas que se unirán.</strong>{' '}
            <span className="text-[var(--ink-muted)]">
              Desmarca las que quieras dejar separadas.
            </span>
          </p>
          <ul className="space-y-1">
            {preview.merges.map((m) => {
              const from = tagById.get(m.tag_id);
              const into = tagById.get(m.into_tag_id);
              if (!from || !into) return null;
              return (
                <li key={m.tag_id}>
                  <label className="flex flex-wrap items-center gap-2 py-1.5 text-sm cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!split.has(m.tag_id)}
                      onChange={() => setSplit((prev) => toggled(prev, m.tag_id))}
                      className="accent-[var(--accent)] w-4 h-4"
                    />
                    <span>{from.name}</span>
                    <ArrowRight className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden />
                    <span className="sr-only">pasa a</span>
                    <span className="font-medium">{into.name}</span>
                    <span className="text-xs text-[var(--ink-muted)]">
                      {plural(from.book_count, 'libro', 'libros')}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </div>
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
              <span className="flex flex-wrap gap-2 sm:justify-end sm:max-w-[60%]">
                {s.remove_tag_ids.map((id) => {
                  const tag = tagById.get(id);
                  if (!tag) return null;
                  const key = changeKey(s.book_id, id);
                  const kept = undone.has(key);
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={!kept}
                      onClick={() => setUndone((prev) => toggled(prev, key))}
                      aria-label={`Quitar ${tag.name} de ${s.title}`}
                      className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-full border text-xs ${
                        kept
                          ? 'border-[var(--sage)] text-[var(--sage)]'
                          : 'border-dashed border-[var(--border)] text-[var(--ink-muted)]'
                      }`}
                    >
                      <span className={kept ? '' : 'line-through'}>{tag.name}</span>
                      {!kept && <Undo2 className="w-3 h-3" aria-hidden />}
                    </button>
                  );
                })}
                {s.tag_ids.map((id) => {
                  const tag = tagById.get(id);
                  if (!tag) return null;
                  const key = changeKey(s.book_id, id);
                  const skipped = undone.has(key);
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={!skipped}
                      onClick={() => setUndone((prev) => toggled(prev, key))}
                      aria-label={`Agregar ${tag.name} a ${s.title}`}
                      className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-full border border-[var(--border)] text-xs ${
                        skipped ? 'opacity-60' : 'bg-[var(--surface-elevated)]'
                      }`}
                    >
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: tag.color }}
                      />
                      {skipped ? `No agregar ${tag.name}` : tag.name}
                      {!skipped && <X className="w-3 h-3 text-[var(--ink-muted)]" aria-hidden />}
                    </button>
                  );
                })}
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
                  onClick={() => setKeep((prev) => toggled(prev, t.id))}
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
          disabled={busy !== null}
          onClick={() => setPreview(null)}
          className="disabled:opacity-50 px-4 py-2 rounded-xl border border-[var(--border)] text-sm"
        >
          {nothingToDo ? 'Cerrar' : 'Descartar'}
        </button>
        {!nothingToDo && (
          <button
            type="button"
            disabled={busy !== null || toTag.length + toMerge.length + toDelete.length === 0}
            onClick={() => void apply()}
            className="px-4 py-2 rounded-xl bg-[var(--accent)] text-white text-sm font-medium disabled:opacity-50"
          >
            {busy ? 'Guardando...' : 'Aplicar cambios'}
          </button>
        )}
      </div>
    </section>
  );
}
