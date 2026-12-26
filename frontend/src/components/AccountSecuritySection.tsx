import React, { useEffect, useState } from 'react';
import { CheckCircle2, ShieldCheck } from 'lucide-react';
import QRCode from 'qrcode';
import { api } from '../api';
import { CopyButton } from './CopyButton';
import { useAuth } from '../context/AuthContext';

type Step =
  | { name: 'idle' }
  | { name: 'password' }
  | { name: 'confirm'; secret: string; uri: string }
  | { name: 'codes'; codes: string[] }
  | { name: 'disable' };

const INPUT =
  'mt-1 w-full px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm';
const PRIMARY =
  'px-4 py-2 rounded-xl bg-[var(--accent)] text-white text-xs font-medium disabled:opacity-50';
const SECONDARY =
  'px-4 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-xs font-medium hover:border-[var(--accent)] disabled:opacity-50';

function QrCode({ value }: { value: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let active = true;
    QRCode.toDataURL(value, { width: 180, margin: 2 })
      .then((url) => active && setSrc(url))
      .catch(() => {}); // the key below the QR works too
    return () => {
      active = false;
    };
  }, [value]);
  return src ? (
    <img src={src} width={180} height={180} alt="QR para la app de autenticación" className="rounded-xl" />
  ) : null;
}

/** Second factor and open sessions of the signed-in user. */
export function AccountSecuritySection() {
  const { user, setUser } = useAuth();
  const [step, setStep] = useState<Step>({ name: 'idle' });
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (!user) return null;
  const enabled = Boolean(user.totp_enabled);

  const go = (next: Step) => {
    setStep(next);
    setPassword('');
    setCode('');
    setError(null);
  };

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo completar');
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      if (step.name === 'password') {
        go({ name: 'confirm', ...(await api.setupTotp(password)) });
      } else if (step.name === 'confirm') {
        const { recovery_codes } = await api.enableTotp(code);
        go({ name: 'codes', codes: recovery_codes });
        setUser({ ...user, totp_enabled: true });
      } else if (step.name === 'disable') {
        await api.disableTotp({ password, code });
        go({ name: 'idle' });
        setUser({ ...user, totp_enabled: false });
        setNotice('Verificación en dos pasos desactivada.');
      }
    });
  };

  const passwordField = (
    <label className="block text-xs font-medium">
      Tu contraseña
      <input
        type="password"
        required
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        className={INPUT}
      />
    </label>
  );
  const codeField = (label: string) => (
    <label className="block text-xs font-medium">
      {label}
      <input
        type="text"
        required
        maxLength={20}
        autoComplete="one-time-code"
        value={code}
        onChange={(e) => setCode(e.target.value)}
        className={INPUT}
      />
    </label>
  );
  const buttons = (label: string) => (
    <div className="flex gap-2">
      <button type="submit" disabled={busy} className={PRIMARY}>
        {label}
      </button>
      <button type="button" disabled={busy} onClick={() => go({ name: 'idle' })} className={SECONDARY}>
        Cancelar
      </button>
    </div>
  );

  return (
    <section className="p-5 rounded-3xl bg-[var(--surface)] border border-[var(--border)] space-y-3">
      <h3 className="font-serif-editorial text-lg font-semibold flex items-center gap-2">
        <ShieldCheck className="w-5 h-5 text-[var(--accent)]" /> Seguridad de tu cuenta
      </h3>
      <p className="text-xs text-[var(--ink-muted)]">
        Verificación en dos pasos: <strong>{enabled ? 'activada' : 'desactivada'}</strong>.
        {!enabled && ' Pide un código de tu teléfono además de la contraseña.'}
      </p>

      {step.name === 'idle' && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setNotice(null);
              go({ name: enabled ? 'disable' : 'password' });
            }}
            className={enabled ? SECONDARY : PRIMARY}
          >
            {enabled ? 'Desactivar dos pasos' : 'Activar dos pasos'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await api.logoutAll();
                setNotice('Se cerraron tus sesiones en los demás dispositivos.');
              })
            }
            className={SECONDARY}
          >
            Cerrar mis otras sesiones
          </button>
        </div>
      )}

      {step.name === 'password' && (
        <form onSubmit={submit} className="space-y-3 max-w-xs">
          {passwordField}
          {buttons('Continuar')}
        </form>
      )}

      {step.name === 'confirm' && (
        <form onSubmit={submit} className="space-y-3 max-w-xs">
          <p className="text-xs text-[var(--ink-muted)]">
            Escanea el QR con tu app de autenticación y escribe el código que muestra.
          </p>
          <QrCode value={step.uri} />
          <p className="text-xs text-[var(--ink-muted)]">
            ¿Estás en el mismo teléfono?{' '}
            <a href={step.uri} className="text-[var(--accent)] underline">
              Abrir en la app
            </a>{' '}
            o copia la clave: <code className="break-all select-all">{step.secret}</code>
          </p>
          {codeField('Código de 6 dígitos')}
          {buttons('Activar')}
        </form>
      )}

      {step.name === 'codes' && (
        <div className="space-y-3">
          <p className="text-xs">
            Guarda estos códigos de recuperación fuera del teléfono. Cada uno sirve una vez, por si
            pierdes la app. <strong>No se volverán a mostrar.</strong>
          </p>
          <pre className="w-fit p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm select-all">
            {step.codes.join('\n')}
          </pre>
          <div className="flex gap-2">
            <CopyButton text={step.codes.join('\n')} label="Copiar códigos" />
            <button type="button" onClick={() => go({ name: 'idle' })} className={PRIMARY}>
              Ya los guardé
            </button>
          </div>
        </div>
      )}

      {step.name === 'disable' && (
        <form onSubmit={submit} className="space-y-3 max-w-xs">
          {passwordField}
          {codeField('Código de la app o de recuperación')}
          {buttons('Desactivar')}
        </form>
      )}

      {error && (
        <p role="alert" className="text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="text-xs text-[var(--sage)] flex items-center gap-1.5">
          <CheckCircle2 className="w-4 h-4" /> {notice}
        </p>
      )}
    </section>
  );
}
