import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, CheckCircle2, FileUp, Loader2, Tablet, XCircle } from 'lucide-react';
import { api } from '../api';

const ACCEPTED_EXTS = '.epub,.pdf,.azw3,.mobi,.cbz,.fb2';

interface UploadEntry {
  id: string;
  filename: string;
  status: 'uploading' | 'created' | 'attached_existing' | 'error';
  message?: string;
  bookId?: number;
  ebookId?: number;
  title?: string;
  format?: string;
}

export function EbookUploadPanel() {
  const [entries, setEntries] = useState<UploadEntry[]>([]);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);

  const processFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (!files.length) return;
    setBusy(true);

    const initial: UploadEntry[] = files.map((f, idx) => ({
      id: `${Date.now()}-${idx}-${f.name}`,
      filename: f.name,
      status: 'uploading',
    }));
    setEntries((prev) => [...initial, ...prev]);

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const entryId = initial[i].id;
      try {
        const res = await api.importEbook(file);
        setEntries((prev) =>
          prev.map((e) =>
            e.id === entryId
              ? {
                  ...e,
                  status: res.action,
                  bookId: res.book.id,
                  ebookId: res.ebook.id,
                  title: res.book.title,
                  format: res.ebook.format,
                  message:
                    res.action === 'attached_existing'
                      ? 'Adjuntado a la ficha existente (coincidió ISBN)'
                      : 'Libro digital creado con metadatos y portada',
                }
              : e
          )
        );
      } catch (err) {
        setEntries((prev) =>
          prev.map((e) =>
            e.id === entryId
              ? {
                  ...e,
                  status: 'error',
                  message: err instanceof Error ? err.message : 'Error al subir archivo',
                }
              : e
          )
        );
      }
    }
    setBusy(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files?.length) {
      void processFiles(e.dataTransfer.files);
    }
  };

  return (
    <div className="p-5 rounded-3xl bg-[var(--surface)] border border-[var(--border)] space-y-4">
      <div className="space-y-1">
        <h3 className="font-serif-editorial text-xl font-semibold flex items-center gap-2">
          <Tablet className="w-5 h-5 text-[var(--accent)]" /> Subir libros digitales
        </h3>
        <p className="text-xs sm:text-sm text-[var(--ink-muted)]">
          Sube uno o varios archivos en formato <strong>EPUB, PDF, AZW3, MOBI, CBZ o FB2</strong>.
          Extraemos título, autor, ISBN y portada automáticamente; si ya tienes el libro físico con
          el mismo ISBN, se adjunta a la misma ficha.
        </p>
      </div>

      <label
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={`flex flex-col items-center justify-center gap-2 p-8 rounded-2xl border-2 border-dashed cursor-pointer transition-colors text-center ${
          dragging
            ? 'border-[var(--accent)] bg-[var(--accent)]/10'
            : 'border-[var(--border)] bg-[var(--surface-elevated)] hover:border-[var(--accent)]'
        }`}
      >
        {busy ? (
          <Loader2 className="w-8 h-8 text-[var(--accent)] animate-spin" />
        ) : (
          <FileUp className="w-8 h-8 text-[var(--accent)]" />
        )}
        <div className="text-sm font-medium">
          {busy ? 'Procesando archivos...' : 'Toca para elegir o arrastra archivos aquí'}
        </div>
        <div className="text-xs text-[var(--ink-muted)]">
          EPUB · PDF · AZW3 · MOBI · CBZ · FB2 (sin DRM)
        </div>
        <input
          type="file"
          multiple
          accept={ACCEPTED_EXTS}
          disabled={busy}
          onChange={(e) => {
            if (e.target.files?.length) {
              void processFiles(e.target.files);
              e.target.value = '';
            }
          }}
          className="hidden"
        />
      </label>

      {entries.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
              Resultados ({entries.length})
            </span>
            <button
              type="button"
              onClick={() => setEntries([])}
              className="text-xs text-[var(--ink-muted)] hover:text-[var(--ink)]"
            >
              Limpiar lista
            </button>
          </div>
          <div className="space-y-2">
            {entries.map((entry) => (
              <div
                key={entry.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border)]"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  {entry.status === 'uploading' && (
                    <Loader2 className="w-4 h-4 mt-0.5 text-[var(--accent)] animate-spin shrink-0" />
                  )}
                  {(entry.status === 'created' || entry.status === 'attached_existing') && (
                    <CheckCircle2 className="w-4 h-4 mt-0.5 text-[var(--sage)] shrink-0" />
                  )}
                  {entry.status === 'error' && (
                    <XCircle className="w-4 h-4 mt-0.5 text-red-500 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="text-sm font-medium truncate">
                      {entry.title || entry.filename}
                      {entry.format && (
                        <span className="ml-2 text-[10px] uppercase px-1.5 py-0.5 rounded bg-[var(--surface)] border border-[var(--border)]">
                          {entry.format}
                        </span>
                      )}
                    </div>
                    {entry.message && (
                      <div
                        className={`text-xs ${
                          entry.status === 'error' ? 'text-red-500' : 'text-[var(--ink-muted)]'
                        }`}
                      >
                        {entry.message}
                      </div>
                    )}
                  </div>
                </div>

                {entry.bookId && entry.ebookId && (
                  <div className="flex items-center gap-2 shrink-0">
                    <Link
                      to={`/books/${entry.bookId}`}
                      className="px-3 py-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] text-xs font-medium hover:border-[var(--accent)]"
                    >
                      Ver ficha
                    </Link>
                    <Link
                      to={`/read/${entry.ebookId}`}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[var(--accent)] text-white text-xs font-medium"
                    >
                      <BookOpen className="w-3.5 h-3.5" /> Leer
                    </Link>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
