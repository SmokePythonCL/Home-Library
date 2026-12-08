import React, { useCallback, useEffect, useState } from 'react';
import { Cpu, LogOut, Monitor, Moon, Sun, Trash2, UserPlus, Users } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import type { User, VisionStatus } from '../types';

export function SettingsPage() {
  const { user, logout } = useAuth();
  const { theme, setTheme } = useTheme();
  const [vision, setVision] = useState<VisionStatus | null>(null);
  const [users, setUsers] = useState<User[]>([]);

  const [newUsername, setNewUsername] = useState('');
  const [newDisplay, setNewDisplay] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<'member' | 'admin'>('member');
  const [userError, setUserError] = useState<string | null>(null);

  const loadAdminData = useCallback(async () => {
    if (user?.role === 'admin') {
      try {
        setUsers(await api.listUsers());
      } catch {
        // ignore
      }
    }
  }, [user]);

  useEffect(() => {
    api.visionStatus().then(setVision).catch(() => {});
    void loadAdminData();
  }, [loadAdminData]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setUserError(null);
    try {
      await api.createUser({
        username: newUsername,
        display_name: newDisplay || newUsername,
        password: newPassword,
        role: newRole,
      });
      setNewUsername('');
      setNewDisplay('');
      setNewPassword('');
      await loadAdminData();
    } catch (err) {
      setUserError(err instanceof Error ? err.message : 'Error al crear usuario');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="font-serif-editorial text-2xl sm:text-3xl font-semibold">Ajustes</h2>
          <p className="text-xs sm:text-sm text-[var(--ink-muted)]">
            Apariencia, motor de visión local y administración de cuentas
          </p>
        </div>

        <button
          type="button"
          onClick={logout}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] text-xs font-medium hover:border-[var(--accent)]"
        >
          <LogOut className="w-4 h-4" /> Cerrar sesión
        </button>
      </div>

      {/* Theme */}
      <section className="p-5 rounded-3xl bg-[var(--surface)] border border-[var(--border)] space-y-3">
        <h3 className="font-serif-editorial text-lg font-semibold">Tema visual</h3>
        <div className="grid grid-cols-3 gap-2.5 max-w-md">
          {[
            { id: 'light', label: 'Claro', icon: Sun },
            { id: 'dark', label: 'Oscuro', icon: Moon },
            { id: 'system', label: 'Sistema', icon: Monitor },
          ].map((opt) => {
            const Icon = opt.icon;
            const active = theme === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTheme(opt.id as 'light' | 'dark' | 'system')}
                className={`flex items-center justify-center gap-2 py-2.5 rounded-xl border text-sm font-medium ${
                  active
                    ? 'bg-[var(--accent)] text-white border-[var(--accent)]'
                    : 'bg-[var(--surface-elevated)] border-[var(--border)]'
                }`}
              >
                <Icon className="w-4 h-4" />
                {opt.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Vision Engine Status */}
      {vision && (
        <section className="p-5 rounded-3xl bg-[var(--surface)] border border-[var(--border)] space-y-2">
          <h3 className="font-serif-editorial text-lg font-semibold flex items-center gap-2">
            <Cpu className="w-5 h-5 text-[var(--accent)]" /> Motor de lectura por foto
          </h3>
          <div className="text-sm space-y-1">
            <p>
              Motor principal activo:{' '}
              <span className="font-semibold uppercase text-[var(--sage)]">
                {vision.active_engine === 'vlm'
                  ? `VLM Local (${vision.vlm_model || 'OpenAI-compatible'})`
                  : 'RapidOCR (ONNX local)'}
              </span>
            </p>
            <p className="text-xs text-[var(--ink-muted)]">
              {vision.vlm_configured
                ? 'VLM configurado con fallback automático a RapidOCR si no responde.'
                : 'Para activar un modelo VLM local en tu NPU/GPU en el futuro, define LOCAL_VLM_BASE_URL en .env.'}
            </p>
          </div>
        </section>
      )}

      {/* Admin: Users */}
      {user?.role === 'admin' && (
        <section className="p-5 rounded-3xl bg-[var(--surface)] border border-[var(--border)] space-y-4">
          <h3 className="font-serif-editorial text-lg font-semibold flex items-center gap-2">
            <Users className="w-5 h-5 text-[var(--accent)]" /> Usuarios familiares
          </h3>

          <form onSubmit={handleCreateUser} className="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
            <input
              type="text"
              required
              placeholder="Usuario"
              value={newUsername}
              onChange={(e) => setNewUsername(e.target.value)}
              className="px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
            />
            <input
              type="text"
              placeholder="Nombre visible"
              value={newDisplay}
              onChange={(e) => setNewDisplay(e.target.value)}
              className="px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
            />
            <input
              type="password"
              required
              minLength={6}
              placeholder="Contraseña"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
            />
            <select
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as 'member' | 'admin')}
              className="px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
            >
              <option value="member">Miembro</option>
              <option value="admin">Administrador</option>
            </select>
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--accent)] text-white text-sm font-medium"
            >
              <UserPlus className="w-4 h-4" /> Crear
            </button>
          </form>

          {userError && <p className="text-xs text-red-500">{userError}</p>}

          <div className="space-y-2">
            {users.map((u) => (
              <div
                key={u.id}
                className="flex items-center justify-between p-3 rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border)]"
              >
                <div>
                  <span className="font-medium text-sm">{u.display_name}</span>{' '}
                  <span className="text-xs text-[var(--ink-muted)]">@{u.username}</span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-xs px-2 py-0.5 rounded-full bg-[var(--surface)] border border-[var(--border)] capitalize">
                    {u.role}
                  </span>
                  {u.id !== user.id && (
                    <button
                      type="button"
                      onClick={async () => {
                        await api.deleteUser(u.id);
                        await loadAdminData();
                      }}
                      className="text-[var(--ink-muted)] hover:text-red-500"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
