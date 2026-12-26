import React, { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  Cpu,
  Download,
  KeyRound,
  LogOut,
  Monitor,
  Moon,
  RefreshCw,
  Sun,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { api } from '../api';
import { engineDescription } from '../visionEngines';
import { AccountSecuritySection } from '../components/AccountSecuritySection';
import { KindleOpdsSection } from '../components/KindleOpdsSection';
import { McpConnectionsSection } from '../components/McpConnectionsSection';
import { MIN_PASSWORD_LENGTH } from '../constants';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import type { BackupStatus, User, VisionStatus } from '../types';

export function SettingsPage() {
  const { user, logout } = useAuth();
  const { theme, setTheme } = useTheme();
  const [vision, setVision] = useState<VisionStatus | null>(null);
  const [backup, setBackup] = useState<BackupStatus | null>(null);
  const [runningBackup, setRunningBackup] = useState(false);
  const [users, setUsers] = useState<User[]>([]);

  const [newUsername, setNewUsername] = useState('');
  const [newDisplay, setNewDisplay] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<'member' | 'admin'>('member');
  const [userError, setUserError] = useState<string | null>(null);

  const [curPassword, setCurPassword] = useState('');
  const [nextPassword, setNextPassword] = useState('');
  const [pwMsg, setPwMsg] = useState<string | null>(null);
  // Remounts the sections whose devices and connections a password change revokes.
  const [passwordChanges, setPasswordChanges] = useState(0);
  const [pwErr, setPwErr] = useState<string | null>(null);

  const loadAdminData = useCallback(async () => {
    if (user?.role === 'admin') {
      try {
        const [uList, bStatus] = await Promise.all([api.listUsers(), api.backupStatus()]);
        setUsers(uList);
        setBackup(bStatus);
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

      {/* Change Own Password */}
      <section className="p-5 rounded-3xl bg-[var(--surface)] border border-[var(--border)] space-y-3">
        <h3 className="font-serif-editorial text-lg font-semibold flex items-center gap-2">
          <KeyRound className="w-5 h-5 text-[var(--accent)]" /> Cambiar mi contraseña
        </h3>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setPwMsg(null);
            setPwErr(null);
            try {
              await api.changePassword({
                current_password: curPassword,
                new_password: nextPassword,
              });
              setCurPassword('');
              setNextPassword('');
              setPasswordChanges((n) => n + 1);
              setPwMsg('Contraseña actualizada. Se cerraron tus otras sesiones, conexiones MCP y dispositivos de lectura.');
            } catch (err) {
              setPwErr(err instanceof Error ? err.message : 'Error al cambiar contraseña');
            }
          }}
          className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 max-w-2xl"
        >
          <input
            type="password"
            required
            placeholder="Contraseña actual"
            value={curPassword}
            onChange={(e) => setCurPassword(e.target.value)}
            className="px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
          />
          <input
            type="password"
            required
            minLength={MIN_PASSWORD_LENGTH}
            placeholder={`Nueva contraseña (mín. ${MIN_PASSWORD_LENGTH})`}
            value={nextPassword}
            onChange={(e) => setNextPassword(e.target.value)}
            className="px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
          />
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-[var(--accent)] text-white text-sm font-medium"
          >
            Actualizar
          </button>
        </form>
        <p className="text-xs text-[var(--ink-muted)]">
          Al cambiarla se cierran tus otras sesiones y se desconectan tus asistentes MCP y
          dispositivos de lectura.
        </p>
        {pwMsg && (
          <p className="text-xs text-[var(--sage)] flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4" /> {pwMsg}
          </p>
        )}
        {pwErr && <p className="text-xs text-red-500">{pwErr}</p>}
      </section>

      <AccountSecuritySection />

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
                {engineDescription(vision)}
              </span>
            </p>
            <p className="text-xs text-[var(--ink-muted)]">
              {vision.gemini_configured
                ? `Si Gemini falla o no hay conexión, se usa ${vision.vlm_configured ? 'el VLM local y luego ' : ''}RapidOCR sin conexión.`
                : vision.vlm_configured
                  ? 'VLM configurado con fallback automático a RapidOCR si no responde. Define GEMINI_API_KEY para usar Gemini primero.'
                  : 'Define GEMINI_API_KEY (o LOCAL_VLM_BASE_URL para un VLM local) en .env para mejorar la lectura de portadas.'}
            </p>
          </div>
        </section>
      )}

      <KindleOpdsSection key={`opds-${passwordChanges}`} />

      <McpConnectionsSection key={`mcp-${passwordChanges}`} />

      {/* Admin: Weekly Backup */}
      {user?.role === 'admin' && backup && (
        <section className="p-5 rounded-3xl bg-[var(--surface)] border border-[var(--border)] space-y-3">
          <h3 className="font-serif-editorial text-lg font-semibold flex items-center gap-2">
            <Archive className="w-5 h-5 text-[var(--accent)]" /> Respaldo automático semanal (.zip)
          </h3>
          <p className="text-xs text-[var(--ink-muted)]">
            Cada 7 días se genera un archivo <code>library-backup-latest.zip</code> con la base de
            datos y todas las portadas, reemplazando automáticamente al respaldo anterior para no
            acumular espacio. Los archivos digitales en <code>/data/ebooks</code> se conservan en el
            volumen persistente pero no se incluyen en este <code>.zip</code> para mantenerlo
            liviano.
          </p>

          <div className="text-sm space-y-1">
            {backup.exists ? (
              <>
                <p>
                  Último respaldo:{' '}
                  <strong>
                    {backup.updated_at ? new Date(backup.updated_at).toLocaleString() : '—'}
                  </strong>{' '}
                  ({(backup.size_bytes / (1024 * 1024)).toFixed(2)} MB)
                </p>
                {backup.next_due_at && (
                  <p className="text-xs text-[var(--ink-muted)]">
                    Próximo respaldo automático: {new Date(backup.next_due_at).toLocaleDateString()}
                  </p>
                )}
              </>
            ) : (
              <p className="text-xs text-[var(--ink-muted)]">Aún no se ha generado el primer respaldo.</p>
            )}
          </div>

          <div className="flex flex-wrap gap-2.5 pt-1">
            <button
              type="button"
              disabled={runningBackup}
              onClick={async () => {
                setRunningBackup(true);
                try {
                  setBackup(await api.runBackup());
                } finally {
                  setRunningBackup(false);
                }
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--accent)] text-white text-xs font-medium disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${runningBackup ? 'animate-spin' : ''}`} />
              {runningBackup ? 'Generando...' : 'Generar respaldo ahora'}
            </button>
            <a
              href="/api/system/backup/download"
              download
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-xs font-medium hover:border-[var(--accent)]"
            >
              <Download className="w-3.5 h-3.5 text-[var(--accent)]" />
              Descargar .zip
            </a>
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
              minLength={MIN_PASSWORD_LENGTH}
              placeholder={`Contraseña (mín. ${MIN_PASSWORD_LENGTH})`}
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
