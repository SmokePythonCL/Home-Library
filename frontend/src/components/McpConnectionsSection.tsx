import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, PlugZap, Trash2 } from 'lucide-react';
import { api } from '../api';
import type { McpConnection } from '../types';

function formatDate(value: string | null): string {
  if (!value) return 'nunca';
  return new Date(`${value}Z`).toLocaleString('es-CL', { dateStyle: 'medium', timeStyle: 'short' });
}

export function McpConnectionsSection() {
  const [connections, setConnections] = useState<McpConnection[] | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mcpUrl = `${window.location.origin}/api/mcp`;

  const load = useCallback(() => {
    api
      .listMcpConnections()
      .then(setConnections)
      .catch(() => setConnections([]));
  }, []);

  useEffect(load, [load]);

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(mcpUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setError('No se pudo copiar; selecciona la URL manualmente.');
    }
  };

  const revoke = async (conn: McpConnection) => {
    if (!window.confirm(`¿Revocar el acceso de ${conn.client_name}? Tendrá que autorizarse de nuevo.`)) {
      return;
    }
    setError(null);
    try {
      await api.revokeMcpConnection(conn.id);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo revocar la conexión');
    }
  };

  return (
    <section className="p-5 rounded-3xl bg-[var(--surface)] border border-[var(--border)] space-y-3">
      <h3 className="font-serif-editorial text-lg font-semibold flex items-center gap-2">
        <PlugZap className="w-5 h-5 text-[var(--accent)]" /> Conexiones MCP
      </h3>
      <p className="text-xs text-[var(--ink-muted)]">
        Agrega esta URL como servidor MCP remoto en Claude, Gemini u otro asistente. Al conectar te
        pedirá iniciar sesión y autorizar el acceso; podrá buscar, agregar y editar libros, préstamos
        y tu lectura, pero no borrar.
      </p>
      <div className="flex gap-2">
        <code className="flex-1 min-w-0 truncate px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-xs">
          {mcpUrl}
        </code>
        <button
          type="button"
          onClick={copyUrl}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] text-xs font-medium"
        >
          {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
          {copied ? 'Copiada' : 'Copiar'}
        </button>
      </div>

      {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}

      {connections && connections.length === 0 && (
        <p className="text-xs text-[var(--ink-muted)]">No hay asistentes conectados.</p>
      )}
      {connections && connections.length > 0 && (
        <ul className="divide-y divide-[var(--border)] rounded-2xl border border-[var(--border)]">
          {connections.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
              <div className="min-w-0">
                <div className="text-sm font-medium truncate">
                  {c.client_name}
                  {!c.is_mine && (
                    <span className="ml-1.5 text-xs font-normal text-[var(--ink-muted)]">
                      · {c.user_name}
                    </span>
                  )}
                </div>
                <div className="text-xs text-[var(--ink-muted)]">
                  Autorizada {formatDate(c.created_at)} · último uso {formatDate(c.last_used_at)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => revoke(c)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-red-600 dark:text-red-400 hover:bg-red-500/10 shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" /> Revocar
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
