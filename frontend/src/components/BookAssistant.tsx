import React, { useEffect, useRef, useState } from 'react';
import { Check, Loader2, Send, Sparkles } from 'lucide-react';
import { api, ApiError } from '../api';
import type { AssistField, AssistMessage, BookDraft } from '../types';

const FIELD_LABELS: Record<AssistField, string> = {
  title: 'Título',
  subtitle: 'Subtítulo',
  authors: 'Autores',
  publisher: 'Editorial',
  published_year: 'Año',
  page_count: 'Páginas',
  language: 'Idioma',
  description: 'Sinopsis',
  isbn13: 'ISBN',
  categories: 'Géneros',
};

const SUGGESTIONS = [
  'Revisa que la ficha sea coherente',
  'Completa la sinopsis',
  'Corrige mayúsculas y tildes',
];

interface Turn extends AssistMessage {
  changes?: Partial<BookDraft>;
  // Form values when the proposal arrived, so the diff stays readable after applying it.
  before?: BookDraft;
  applied?: boolean;
}

let geminiStatus: Promise<boolean> | null = null;
function geminiAvailable(): Promise<boolean> {
  geminiStatus ??= api
    .visionStatus()
    .then((s) => s.gemini_configured)
    .catch(() => false);
  return geminiStatus;
}

function formatValue(value: unknown): string {
  if (Array.isArray(value)) return value.join(', ') || '—';
  if (value === null || value === undefined || value === '') return '—';
  return String(value);
}

interface Props {
  draft: BookDraft;
  fields: AssistField[];
  coverPath?: string | null;
  onApply: (changes: Partial<BookDraft>) => void;
}

/** Chat with Gemini about an unsaved record; proposed changes are applied to the form, never saved. */
export default function BookAssistant({ draft, fields, coverPath, onApply }: Props) {
  const [available, setAvailable] = useState(false);
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Record<number, Set<string>>>({});
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    void geminiAvailable().then((ok) => alive && setAvailable(ok));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [turns, sending]);

  if (!available) return null;

  const send = async (text: string) => {
    const message = text.trim();
    if (!message || sending) return;
    const history: Turn[] = [...turns, { role: 'user', text: message }];
    setTurns(history);
    setInput('');
    setError(null);
    setSending(true);
    try {
      const res = await api.assistBook({
        draft,
        // The server keeps no state: send the last turns as plain text.
        messages: history.slice(-20).map(({ role, text: t }) => ({ role, text: t.slice(0, 2000) })),
        cover_path: coverPath?.startsWith('/covers/') ? coverPath : null,
        fields,
      });
      const changeKeys = Object.keys(res.changes);
      setTurns([...history, { role: 'model', text: res.reply, changes: res.changes, before: draft }]);
      setSelected((prev) => ({ ...prev, [history.length]: new Set(changeKeys) }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo contactar al asistente');
      setTurns(turns);
      setInput(message);
    } finally {
      setSending(false);
    }
  };

  const toggle = (turnIdx: number, field: string) => {
    setSelected((prev) => {
      const next = new Set(prev[turnIdx]);
      if (next.has(field)) next.delete(field);
      else next.add(field);
      return { ...prev, [turnIdx]: next };
    });
  };

  const apply = (turnIdx: number) => {
    const turn = turns[turnIdx];
    const picked = selected[turnIdx] ?? new Set<string>();
    const changes = Object.fromEntries(
      Object.entries(turn.changes ?? {}).filter(([k]) => picked.has(k))
    ) as Partial<BookDraft>;
    onApply(changes);
    setTurns((prev) => prev.map((t, i) => (i === turnIdx ? { ...t, applied: true } : t)));
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] hover:border-[var(--accent)] text-xs font-medium"
      >
        <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" /> Ajustar con Gemini
      </button>
    );
  }

  return (
    <div className="rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border)] overflow-hidden">
      <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-[var(--border)]">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
          <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" /> Ajustar con Gemini
        </span>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="text-xs text-[var(--ink-muted)] hover:text-[var(--ink)]"
        >
          Cerrar
        </button>
      </div>

      <div ref={listRef} className="max-h-80 overflow-y-auto p-3.5 space-y-3 text-sm">
        {turns.length === 0 && (
          <div className="space-y-2">
            <p className="text-xs text-[var(--ink-muted)]">
              Dile qué corregir o pregúntale por la edición. Los cambios propuestos se aplican al
              formulario solo si los aceptas; nada se guarda hasta que pulses Guardar.
            </p>
            <div className="flex flex-wrap gap-1.5">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => void send(s)}
                  className="px-2.5 py-1 rounded-full border border-[var(--border)] hover:border-[var(--accent)] text-xs"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {turns.map((turn, idx) => {
          const entries = Object.entries(turn.changes ?? {}) as [AssistField, unknown][];
          const picked = selected[idx] ?? new Set<string>();
          return (
            <div key={idx} className={turn.role === 'user' ? 'flex justify-end' : ''}>
              <div
                className={
                  turn.role === 'user'
                    ? 'max-w-[85%] px-3 py-2 rounded-2xl bg-[var(--accent)] text-white whitespace-pre-wrap'
                    : 'max-w-[95%] space-y-2'
                }
              >
                <p className="whitespace-pre-wrap">{turn.text}</p>
                {entries.length > 0 && (
                  <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-2.5 space-y-1.5">
                    {entries.map(([field, value]) => (
                      <label key={field} className="flex items-start gap-2 text-xs cursor-pointer">
                        <input
                          type="checkbox"
                          checked={picked.has(field)}
                          disabled={turn.applied}
                          onChange={() => toggle(idx, field)}
                          className="mt-0.5"
                        />
                        <span className="min-w-0">
                          <span className="font-semibold">{FIELD_LABELS[field] ?? field}:</span>{' '}
                          <span className="text-[var(--ink-muted)] line-through">
                            {formatValue((turn.before ?? draft)[field])}
                          </span>{' '}
                          → <span className="break-words">{formatValue(value)}</span>
                        </span>
                      </label>
                    ))}
                    <button
                      type="button"
                      disabled={turn.applied || picked.size === 0}
                      onClick={() => apply(idx)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--sage)] text-white text-xs font-medium disabled:opacity-50"
                    >
                      <Check className="w-3.5 h-3.5" />
                      {turn.applied ? 'Aplicado' : 'Aplicar al formulario'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {sending && (
          <div className="inline-flex items-center gap-1.5 text-xs text-[var(--ink-muted)]">
            <Loader2 className="w-3.5 h-3.5 animate-spin" /> Pensando…
          </div>
        )}
        {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
      </div>

      <div className="flex items-end gap-2 p-2.5 border-t border-[var(--border)]">
        <textarea
          value={input}
          rows={1}
          maxLength={2000}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e: React.KeyboardEvent<HTMLTextAreaElement>) => {
            // Enter sends; it must not submit the surrounding book form.
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void send(input);
            }
          }}
          placeholder="Ej.: el autor es Isabel Allende y es la edición de 2015"
          className="flex-1 resize-none px-3 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-sm"
        />
        <button
          type="button"
          disabled={sending || !input.trim()}
          onClick={() => void send(input)}
          className="p-2.5 rounded-xl bg-[var(--accent)] text-white disabled:opacity-50"
          title="Enviar"
        >
          <Send className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
