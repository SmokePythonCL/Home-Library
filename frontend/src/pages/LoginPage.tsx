import React, { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api, ApiError } from '../api';
import { TurnstileWidget } from '../components/TurnstileWidget';
import { useAuth } from '../context/AuthContext';

export function LoginPage() {
  const { setUser, captchaSiteKey } = useAuth();
  const { pathname } = useLocation();
  const authorizing = pathname === '/oauth/authorize';
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaRound, setCaptchaRound] = useState(0);
  // Set after a correct password on an account with a second factor.
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.login({ username, password, captcha_token: captchaToken });
      if ('needs_totp' in res) {
        setChallenge(res.challenge);
        setPassword('');
      } else {
        setUser(res);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al iniciar sesión');
    } finally {
      // Each captcha token works once, whatever the outcome.
      setCaptchaToken(null);
      setCaptchaRound((n) => n + 1);
      setSubmitting(false);
    }
  };

  const backToPassword = () => {
    setChallenge(null);
    setCode('');
  };

  const handleCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!challenge) return;
    setError(null);
    setSubmitting(true);
    try {
      setUser(await api.loginTotp({ challenge, code }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al iniciar sesión');
      setCode('');
      if (err instanceof ApiError && err.status === 410) backToPassword();
    } finally {
      setSubmitting(false);
    }
  };

  const errorBox = error && (
    <p
      role="alert"
      className="text-xs text-red-600 dark:text-red-400 bg-red-500/10 px-3 py-2 rounded-xl"
    >
      {error}
    </p>
  );

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-[var(--bg)]">
      <div className="w-full max-w-sm rounded-3xl bg-[var(--surface)] border border-[var(--border)] p-7 shadow-sm space-y-6">
        <div className="flex items-center gap-3">
          <img src="/icon.svg" alt="" className="w-11 h-11 rounded-2xl" />
          <div>
            <h1 className="font-serif-editorial text-2xl font-semibold">Librería Digital</h1>
            <p className="text-xs text-[var(--ink-muted)]">
              {challenge
                ? 'Verificación en dos pasos'
                : authorizing
                ? 'Inicia sesión para autorizar la conexión de un asistente'
                : 'Inicia sesión para entrar al catálogo'}
            </p>
          </div>
        </div>

        {challenge ? (
          <form onSubmit={handleCode} className="space-y-4">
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
            {errorBox}
            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white font-medium text-sm transition-colors disabled:opacity-50"
            >
              {submitting ? 'Verificando...' : 'Verificar'}
            </button>
            <button
              type="button"
              onClick={backToPassword}
              className="w-full text-xs text-[var(--ink-muted)] underline"
            >
              Usar otra cuenta
            </button>
          </form>
        ) : (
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

          {captchaSiteKey && (
            <TurnstileWidget key={captchaRound} siteKey={captchaSiteKey} onToken={setCaptchaToken} />
          )}

          {errorBox}

          <button
            type="submit"
            disabled={submitting || (captchaSiteKey !== null && !captchaToken)}
            className="w-full py-2.5 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white font-medium text-sm transition-colors disabled:opacity-50"
          >
            {submitting ? 'Ingresando...' : 'Entrar'}
          </button>
        </form>
        )}
      </div>
    </div>
  );
}
