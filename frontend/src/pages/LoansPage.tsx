import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Check, CheckCircle2, Copy, RotateCcw } from 'lucide-react';
import { api } from '../api';
import type { LoanItem } from '../types';

export function LoansPage() {
  const [loans, setLoans] = useState<LoanItem[]>([]);
  const [activeOnly, setActiveOnly] = useState(true);
  const [loading, setLoading] = useState(true);
  const [copiedId, setCopiedId] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setLoans(await api.listLoans(activeOnly));
    } finally {
      setLoading(false);
    }
  }, [activeOnly]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleReturn = async (id: number) => {
    await api.returnLoan(id);
    await load();
  };

  const handleCopyReminder = async (loan: LoanItem) => {
    const duePart = loan.due_date ? `, con fecha acordada para el ${loan.due_date}` : '';
    const msg = `Hola ${loan.borrower_name}, te recuerdo con cariño el préstamo del libro "${loan.book_title}" (prestado el ${loan.loaned_at}${duePart}). ¡Cuando puedas me avisas!`;
    try {
      await navigator.clipboard.writeText(msg);
      setCopiedId(loan.id);
      setTimeout(() => setCopiedId((prev) => (prev === loan.id ? null : prev)), 2200);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-serif-editorial text-2xl sm:text-3xl font-semibold">Préstamos</h2>
          <p className="text-xs sm:text-sm text-[var(--ink-muted)]">
            Control de ejemplares prestados fuera de casa
          </p>
        </div>

        <div className="inline-flex rounded-xl bg-[var(--surface)] border border-[var(--border)] p-1">
          <button
            type="button"
            onClick={() => setActiveOnly(true)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
              activeOnly ? 'bg-[var(--accent)] text-white' : 'text-[var(--ink-muted)]'
            }`}
          >
            Activos
          </button>
          <button
            type="button"
            onClick={() => setActiveOnly(false)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
              !activeOnly ? 'bg-[var(--accent)] text-white' : 'text-[var(--ink-muted)]'
            }`}
          >
            Historial completo
          </button>
        </div>
      </div>

      {loading ? (
        <div className="py-12 text-center text-sm text-[var(--ink-muted)]">Cargando préstamos...</div>
      ) : loans.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-[var(--border)] bg-[var(--surface)]/60 p-10 text-center text-sm text-[var(--ink-muted)]">
          {activeOnly
            ? 'No hay libros prestados en este momento.'
            : 'Aún no hay historial de préstamos.'}
        </div>
      ) : (
        <div className="space-y-3">
          {loans.map((loan) => (
            <div
              key={loan.id}
              className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl border ${
                loan.is_overdue
                  ? 'bg-red-500/5 border-red-500/40'
                  : 'bg-[var(--surface)] border-[var(--border)]'
              }`}
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    to={`/books/${loan.book_id}`}
                    className="font-serif-editorial font-semibold text-base hover:text-[var(--accent)]"
                  >
                    {loan.book_title}
                  </Link>
                  <span className="text-xs text-[var(--ink-muted)]">Ej. #{loan.copy_number}</span>
                  {loan.is_overdue && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-red-500 text-white">
                      <AlertTriangle className="w-3 h-3" /> Vencido
                    </span>
                  )}
                </div>
                <p className="text-xs text-[var(--ink-muted)]">
                  Prestado a <strong className="text-[var(--ink)]">{loan.borrower_name}</strong>
                  {loan.borrower_contact ? ` (${loan.borrower_contact})` : ''} · Desde{' '}
                  {loan.loaned_at}
                  {loan.due_date ? ` · Vence ${loan.due_date}` : ''}
                </p>
              </div>

              {loan.returned_at ? (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--sage)]">
                  <CheckCircle2 className="w-4 h-4" /> Devuelto el {loan.returned_at}
                </span>
              ) : (
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleCopyReminder(loan)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] hover:border-[var(--accent)] text-xs font-medium"
                    title="Copiar recordatorio para WhatsApp o correo"
                  >
                    {copiedId === loan.id ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[var(--sage)]" /> ¡Copiado!
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-[var(--accent)]" /> Recordatorio
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleReturn(loan.id)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[var(--sage)] text-white text-xs font-medium"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Marcar devuelto
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
