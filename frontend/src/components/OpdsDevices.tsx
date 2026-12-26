import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { api } from '../api';
import { CopyButton } from './CopyButton';
import { useAuth } from '../context/AuthContext';
import type { OpdsDevice } from '../types';
import { formatDateTime } from '../utils/format';

/** E-readers allowed into the OPDS catalog, each with its own password. */
export function OpdsDevices({ opdsUrl }: { opdsUrl: string }) {
  const { user } = useAuth();
  const [devices, setDevices] = useState<OpdsDevice[] | null>(null);
  const [name, setName] = useState('');
  const [created, setCreated] = useState<{ id: number; name: string; password: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setDevices(await api.listOpdsDevices());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudieron cargar los dispositivos');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const device = await api.createOpdsDevice(name);
      setCreated({ id: device.id, name: device.name, password: device.password });
      setName('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo agregar el dispositivo');
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (device: OpdsDevice) => {
    if (!window.confirm(`¿Quitar ${device.name}? Dejará de poder abrir el catálogo.`)) return;
    setError(null);
    try {
      await api.deleteOpdsDevice(device.id);
      if (created?.id === device.id) setCreated(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo quitar el dispositivo');
    }
  };

  return (
    <div className="space-y-3 max-w-xl">
      <p className="text-xs text-[var(--ink-muted)]">
        Cada lector entra con su propia contraseña; la de tu cuenta no sirve aquí. Sin dispositivos
        agregados, nadie puede abrir tu catálogo desde una app de lectura.
      </p>

      <form onSubmit={handleAdd} className="flex flex-col sm:flex-row gap-2">
        <input
          type="text"
          required
          maxLength={80}
          aria-label="Nombre del dispositivo"
          placeholder="Nombre, ej. Kobo del dormitorio"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="flex-1 px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
        />
        <button
          type="submit"
          disabled={busy}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--accent)] text-white text-sm font-medium disabled:opacity-50"
        >
          <Plus className="w-4 h-4" /> Agregar dispositivo
        </button>
      </form>

      {created && (
        <div
          role="status"
          className="p-3.5 rounded-2xl bg-[var(--surface-elevated)] border border-[var(--accent)] space-y-2 text-xs"
        >
          <p>
            Escribe estos datos en <strong>{created.name}</strong>. La contraseña{' '}
            <strong>no se volverá a mostrar</strong>.
          </p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            <dt className="text-[var(--ink-muted)]">URL</dt>
            <dd className="break-all select-all">{opdsUrl}</dd>
            <dt className="text-[var(--ink-muted)]">Usuario</dt>
            <dd className="select-all">{user?.username}</dd>
            <dt className="text-[var(--ink-muted)]">Contraseña</dt>
            <dd className="font-mono text-sm select-all">{created.password}</dd>
          </dl>
          <div className="flex items-center gap-3">
            <CopyButton text={created.password} label="Copiar contraseña" />
            <button
              type="button"
              onClick={() => setCreated(null)}
              className="font-medium text-[var(--accent)] underline"
            >
              Listo
            </button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      )}

      {devices && devices.length > 0 && (
        <ul className="divide-y divide-[var(--border)] rounded-2xl border border-[var(--border)]">
          {devices.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
              <div className="min-w-0">
                <div className="text-sm font-medium truncate">{d.name}</div>
                <div className="text-xs text-[var(--ink-muted)]">
                  Agregado {formatDateTime(d.created_at)} · último uso {formatDateTime(d.last_used_at)}
                </div>
              </div>
              <button
                type="button"
                aria-label={`Quitar ${d.name}`}
                onClick={() => void handleRemove(d)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-red-600 dark:text-red-400 hover:bg-red-500/10 shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" /> Quitar
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
