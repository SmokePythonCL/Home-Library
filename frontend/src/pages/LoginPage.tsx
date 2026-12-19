import React, { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';

export function LoginPage() {
  const { setUser } = useAuth();
  const { pathname } = useLocation();
  const authorizing = pathname === '/oauth/authorize';
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const u = await api.login({ username, password });
      setUser(u);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al iniciar sesión');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-[var(--bg)]">
      <div className="w-full max-w-sm rounded-3xl bg-[var(--surface)] border border-[var(--border)] p-7 shadow-sm space-y-6">
        <div className="flex items-center gap-3">
          <img src="/icon.svg" alt="" className="w-11 h-11 rounded-2xl" />
          <div>
            <h1 className="font-serif-editorial text-2xl font-semibold">Librería Digital</h1>
            <p className="text-xs text-[var(--ink-muted)]">
              {authorizing
                ? 'Inicia sesión para autorizar la conexión de un asistente'
                : 'Inicia sesión para entrar al catálogo'}
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium mb-1">Usuario</label>
            <input
              type="text"
              required
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Contraseña</label>
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
            />
          </div>

          {error && (
            <p className="text-xs text-red-600 dark:text-red-400 bg-red-500/10 px-3 py-2 rounded-xl">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2.5 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white font-medium text-sm transition-colors disabled:opacity-50"
          >
            {submitting ? 'Ingresando...' : 'Entrar'}
          </button>
        </form>
      </div>
    </div>
  );
}
