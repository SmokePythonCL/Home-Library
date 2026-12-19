import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Check, Loader2, ShieldAlert, X } from 'lucide-react';
import { api } from '../api';
import type { OAuthRequestInfo } from '../types';
import { useAuth } from '../context/AuthContext';

const PERMISSIONS = [
  'Buscar y leer el catálogo, estanterías, etiquetas, préstamos y estadísticas',
  'Agregar libros y ejemplares, corregir fichas y mover ejemplares de estantería',
  'Registrar préstamos y devoluciones',
  'Actualizar tu estado de lectura, calificaciones y notas',
];

export function OAuthAuthorizePage() {
  const [params] = useSearchParams();
  const { user } = useAuth();
  const [info, setInfo] = useState<OAuthRequestInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<'allow' | 'deny' | null>(null);

  const request = {
    client_id: params.get('client_id') || '',
    redirect_uri: params.get('redirect_uri') || '',
    response_type: params.get('response_type') || '',
    code_challenge: params.get('code_challenge') || '',
    code_challenge_method: params.get('code_challenge_method') || '',
  };

  useEffect(() => {
    api
      .validateOAuthRequest(request)
      .then(setInfo)
      .catch((err) => setError(err instanceof Error ? err.message : 'Solicitud no válida'));
    // The query string is fixed for the life of this page.
  }, []);

  const decide = async (decision: 'allow' | 'deny') => {
    setSubmitting(decision);
    try {
      const res = await api.authorizeOAuth({
        client_id: request.client_id,
        redirect_uri: request.redirect_uri,
        code_challenge: request.code_challenge,
        code_challenge_method: request.code_challenge_method,
        state: params.get('state'),
        scope: params.get('scope'),
        resource: params.get('resource'),
        decision,
      });
      window.location.assign(res.redirect_to);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo completar la autorización');
      setSubmitting(null);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-[var(--bg)] text-[var(--ink)]">
      <div className="w-full max-w-md rounded-3xl bg-[var(--surface)] border border-[var(--border)] p-7 shadow-sm space-y-5">
        <div className="flex items-center gap-3">
          <img src="/icon.svg" alt="" className="w-11 h-11 rounded-2xl" />
          <div>
            <h1 className="font-serif-editorial text-2xl font-semibold">Conectar con tu biblioteca</h1>
            <p className="text-xs text-[var(--ink-muted)]">Sesión de {user?.display_name}</p>
          </div>
        </div>

        {error && (
          <div className="flex gap-2.5 p-3.5 rounded-2xl bg-red-500/10 border border-red-500/30 text-sm text-red-600 dark:text-red-400">
            <ShieldAlert className="w-4 h-4 mt-0.5 shrink-0" />
            <div>
              <p className="font-medium">No se puede autorizar esta conexión</p>
              <p className="text-xs mt-0.5">{error}</p>
            </div>
          </div>
        )}

        {!info && !error && (
          <div className="flex items-center gap-2 text-sm text-[var(--ink-muted)]">
            <Loader2 className="w-4 h-4 animate-spin" /> Verificando la solicitud…
          </div>
        )}

        {info && (
          <>
            <div className="space-y-2">
              <p className="text-sm">
                Una aplicación que se presenta como <strong>«{info.client_name}»</strong> quiere
                acceder a la biblioteca en tu nombre.
              </p>
              <div className="p-3 rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border)]">
                <p className="text-[11px] uppercase tracking-wide text-[var(--ink-muted)]">
                  Al autorizar volverás a
                </p>
                <p className="font-mono text-base font-semibold break-all">{info.redirect_host}</p>
                <p className="text-xs text-[var(--ink-muted)] mt-1">
                  {info.redirect_is_loopback
                    ? 'Es una aplicación en tu propio equipo (por ejemplo Claude Code).'
                    : 'El nombre lo elige la propia aplicación y no está verificado: autoriza solo si este dominio es del asistente que acabas de conectar tú.'}
                </p>
              </div>
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-[var(--ink-muted)] mb-2">
                Podrá
              </p>
              <ul className="space-y-1.5">
                {PERMISSIONS.map((p) => (
                  <li key={p} className="flex gap-2 text-sm">
                    <Check className="w-4 h-4 mt-0.5 shrink-0 text-[var(--sage)]" />
                    {p}
                  </li>
                ))}
                <li className="flex gap-2 text-sm text-[var(--ink-muted)]">
                  <X className="w-4 h-4 mt-0.5 shrink-0" />
                  No puede borrar libros, ejemplares ni estanterías
                </li>
              </ul>
            </div>
            <p className="text-xs text-[var(--ink-muted)]">
              Puedes revocar el acceso cuando quieras en Ajustes → Conexiones MCP.
            </p>
            <div className="flex gap-2.5">
              <button
                type="button"
                onClick={() => decide('deny')}
                disabled={submitting !== null}
                className="flex-1 py-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] text-sm font-medium disabled:opacity-50"
              >
                {submitting === 'deny' ? 'Cancelando…' : 'Cancelar'}
              </button>
              <button
                type="button"
                onClick={() => decide('allow')}
                disabled={submitting !== null}
                className="flex-1 py-2.5 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-sm font-medium disabled:opacity-50"
              >
                {submitting === 'allow' ? 'Autorizando…' : 'Autorizar acceso'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
