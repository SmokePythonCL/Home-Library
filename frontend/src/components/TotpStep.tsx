import React, { useState } from 'react';
import { api, ApiError } from '../api';
import type { User } from '../types';

/** Second step of the login, for accounts with a second factor. */
export function TotpStep({
  challenge,
  onDone,
  onExpired,
  onCancel,
}: {
  challenge: string;
  onDone: (user: User) => void;
  /** The password step has to be repeated. */
  onExpired: (message: string) => void;
  onCancel: () => void;
}) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      onDone(await api.loginTotp({ challenge, code }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Error al iniciar sesión';
      if (err instanceof ApiError && err.status === 410) {
        onExpired(message);
        return;
      }
      setError(message);
      setCode('');
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label htmlFor="totp-code" className="block text-xs font-medium mb-1">
          Código
        </label>
        <input
          id="totp-code"
          type="text"
          required
          autoFocus
          maxLength={20}
          autoComplete="one-time-code"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
        />
        <p className="mt-1 text-xs text-[var(--ink-muted)]">
          El de tu app de autenticación, o uno de recuperación.
        </p>
      </div>
      {error && (
        <p
          role="alert"
          className="text-xs text-red-600 dark:text-red-400 bg-red-500/10 px-3 py-2 rounded-xl"
        >
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={submitting}
        className="w-full py-2.5 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white font-medium text-sm transition-colors disabled:opacity-50"
      >
        {submitting ? 'Verificando...' : 'Verificar'}
      </button>
      <button
        type="button"
        disabled={submitting}
        onClick={onCancel}
        className="w-full text-xs text-[var(--ink-muted)] underline disabled:opacity-50"
      >
        Usar otra cuenta
      </button>
    </form>
  );
}
