import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { TriangleAlert } from 'lucide-react';

interface ErrorInfo {
  title: string;
  message: string;
}

type ShowError = (title: string, error: unknown) => void;

const ErrorDialogContext = createContext<ShowError | null>(null);

export function ErrorDialogProvider({ children }: { children: React.ReactNode }) {
  const [info, setInfo] = useState<ErrorInfo | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  const showError = useCallback<ShowError>((title, error) => {
    const message = error instanceof Error ? error.message : String(error);
    setInfo({ title, message });
  }, []);

  useEffect(() => {
    if (info && !dialogRef.current?.open) dialogRef.current?.showModal();
  }, [info]);

  return (
    <ErrorDialogContext.Provider value={showError}>
      {children}
      <dialog
        ref={dialogRef}
        role="alertdialog"
        aria-labelledby="error-dialog-title"
        aria-describedby="error-dialog-message"
        onClose={() => setInfo(null)}
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-3xl bg-[var(--surface-elevated)] text-[var(--ink)] border border-[var(--border)] p-6 backdrop:bg-black/50"
      >
        <h3
          id="error-dialog-title"
          className="flex items-center gap-2 font-serif-editorial text-xl font-semibold"
        >
          <TriangleAlert className="w-5 h-5 shrink-0 text-red-600 dark:text-red-400" aria-hidden />
          {info?.title}
        </h3>
        <p
          id="error-dialog-message"
          className="mt-3 max-h-[50vh] overflow-y-auto text-sm whitespace-pre-line break-words"
        >
          {info?.message}
        </p>
        <form method="dialog" className="mt-5 flex justify-end">
          <button
            type="submit"
            autoFocus
            className="px-4 py-2.5 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-sm font-medium"
          >
            Cerrar
          </button>
        </form>
      </dialog>
    </ErrorDialogContext.Provider>
  );
}

export function useErrorDialog(): ShowError {
  const ctx = useContext(ErrorDialogContext);
  if (!ctx) throw new Error('useErrorDialog must be used inside ErrorDialogProvider');
  return ctx;
}
