import React, { useEffect, useState } from 'react';
import { Check, CheckCircle2, Copy, Mail, Rss, Tablet } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import type { KindleStatus } from '../types';

export function KindleOpdsSection() {
  const { user, setUser } = useAuth();
  const [status, setStatus] = useState<KindleStatus | null>(null);
  const [kindleEmail, setKindleEmail] = useState(user?.kindle_email || '');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setKindleEmail(user?.kindle_email || '');
  }, [user?.kindle_email]);

  useEffect(() => {
    api.kindleStatus().then(setStatus).catch(() => {});
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMsg(null);
    setErr(null);
    try {
      const updated = await api.updateMe({ kindle_email: kindleEmail.trim() || null });
      setUser(updated);
      setMsg('Correo de Kindle guardado.');
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Error al guardar correo');
    } finally {
      setSaving(false);
    }
  };

  const handleCopyOpds = async () => {
    if (!status?.opds_url) return;
    try {
      await navigator.clipboard.writeText(status.opds_url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <section className="p-5 rounded-3xl bg-[var(--surface)] border border-[var(--border)] space-y-4">
      <div className="space-y-1">
        <h3 className="font-serif-editorial text-lg font-semibold flex items-center gap-2">
          <Tablet className="w-5 h-5 text-[var(--accent)]" /> Kindle y catálogo OPDS
        </h3>
        <p className="text-xs text-[var(--ink-muted)]">
          Envía EPUB y PDF directo a tu Kindle por correo, o navega todos tus formatos digitales
          desde KOReader y apps compatibles con OPDS 1.2.
        </p>
      </div>

      {/* Personal Kindle email */}
      <form onSubmit={handleSave} className="space-y-2 max-w-xl">
        <label className="block text-xs font-medium flex items-center gap-1.5">
          <Mail className="w-3.5 h-3.5 text-[var(--accent)]" /> Mi correo Send-to-Kindle
        </label>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="email"
            placeholder="tu-usuario@kindle.com"
            value={kindleEmail}
            onChange={(e) => setKindleEmail(e.target.value)}
            className="flex-1 px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
          />
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 rounded-xl bg-[var(--accent)] text-white text-sm font-medium disabled:opacity-50"
          >
            {saving ? 'Guardando...' : 'Guardar'}
          </button>
        </div>
        {msg && (
          <p className="text-xs text-[var(--sage)] flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4" /> {msg}
          </p>
        )}
        {err && <p className="text-xs text-red-500">{err}</p>}
      </form>

      {/* SMTP status */}
      {status && (
        <div className="p-3.5 rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border)] space-y-1 text-xs">
          <div>
            Estado SMTP:{' '}
            {status.smtp_configured ? (
              <span className="font-semibold text-[var(--sage)]">
                Activo ({status.smtp_from} · máx. {status.max_attachment_mb} MB)
              </span>
            ) : (
              <span className="font-semibold text-amber-600 dark:text-amber-400">
                Sin configurar
              </span>
            )}
          </div>
          <p className="text-[var(--ink-muted)]">
            {status.smtp_configured
              ? `Recuerda agregar ${status.smtp_from} en la lista de correos aprobados de Amazon (amazon.com/mycd → Preferencias → Documentos personales).`
              : 'Define SMTP_HOST, SMTP_USER, SMTP_PASSWORD y SMTP_FROM en .env para habilitar el botón «Enviar a Kindle».'}
          </p>
        </div>
      )}

      {/* OPDS URL */}
      {status?.opds_url && (
        <div className="space-y-1.5 pt-1">
          <div className="text-xs font-medium flex items-center gap-1.5">
            <Rss className="w-3.5 h-3.5 text-[var(--accent)]" /> Catálogo OPDS (KOReader / Moon+ / PocketBook)
          </div>
          <div className="flex items-center gap-2 max-w-xl">
            <code className="flex-1 px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-xs truncate">
              {status.opds_url}
            </code>
            <button
              type="button"
              onClick={handleCopyOpds}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] hover:border-[var(--accent)] text-xs font-medium shrink-0"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-[var(--sage)]" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copiada' : 'Copiar'}
            </button>
          </div>
          <p className="text-[11px] text-[var(--ink-muted)]">
            Inicia sesión en tu lector con tu mismo usuario y contraseña de Librería Digital (HTTP Basic Auth).
          </p>
        </div>
      )}
    </section>
  );
}
