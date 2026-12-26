import { useState } from 'react';
import { Check, Copy } from 'lucide-react';

export function CopyButton({ text, label = 'Copiar' }: { text: string; label?: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
    } catch {
      setState('failed'); // no permission, or plain http on the LAN
    }
    window.setTimeout(() => setState('idle'), 2500);
  };

  return (
    <button
      type="button"
      onClick={() => void copy()}
      className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] hover:border-[var(--accent)] text-xs font-medium shrink-0"
    >
      {state === 'copied' ? (
        <Check className="w-3.5 h-3.5 text-[var(--sage)]" />
      ) : (
        <Copy className="w-3.5 h-3.5" />
      )}
      {state === 'copied' ? 'Copiado' : state === 'failed' ? 'Cópialo a mano' : label}
    </button>
  );
}
