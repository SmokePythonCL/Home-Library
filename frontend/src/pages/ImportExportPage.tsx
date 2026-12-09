import React, { useEffect, useState } from 'react';
import { CheckCircle2, Download, FileSpreadsheet, Loader2, Upload } from 'lucide-react';
import { api } from '../api';
import { formatLocationLabel } from '../utils/format';
import type { LocationItem } from '../types';

const FIELD_LABELS: Record<string, string> = {
  '': 'Ignorar columna',
  title: 'Título',
  subtitle: 'Subtítulo',
  authors: 'Autores',
  isbn: 'ISBN',
  publisher: 'Editorial',
  published_year: 'Año publicación',
  page_count: 'Páginas',
  language: 'Idioma',
  description: 'Sinopsis',
  location: 'Ubicación / Estantería',
  tags: 'Etiquetas',
  condition: 'Estado físico',
  owner_name: 'Propietario',
  notes: 'Notas',
};

export function ImportExportPage() {
  const [file, setFile] = useState<File | null>(null);
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [targetFields, setTargetFields] = useState<string[]>([]);
  const [previewRows, setPreviewRows] = useState<Record<string, string>[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [enrichIsbn, setEnrichIsbn] = useState(true);
  const [defaultLocationId, setDefaultLocationId] = useState<string>('');
  const [locations, setLocations] = useState<LocationItem[]>([]);

  const [loadingPreview, setLoadingPreview] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [result, setResult] = useState<{
    imported_books: number;
    added_copies: number;
    skipped: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.listLocations().then(setLocations).catch(() => {});
  }, []);

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setFile(f);
    setResult(null);
    setError(null);
    setLoadingPreview(true);
    try {
      const prev = await api.importPreview(f);
      setHeaders(prev.headers);
      setMapping(prev.suggested_mapping);
      setTargetFields(prev.target_fields);
      setPreviewRows(prev.preview_rows);
      setTotalRows(prev.total_rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo leer el archivo');
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleCommit = async () => {
    if (!file) return;
    setCommitting(true);
    setError(null);
    try {
      const res = await api.importCommit(
        file,
        mapping,
        enrichIsbn,
        defaultLocationId ? Number(defaultLocationId) : null
      );
      setResult(res);
      setHeaders([]);
      setFile(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al importar');
    } finally {
      setCommitting(false);
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <h2 className="font-serif-editorial text-2xl sm:text-3xl font-semibold">
          Importar y Exportar
        </h2>
        <p className="text-xs sm:text-sm text-[var(--ink-muted)]">
          Carga planillas Excel (.xlsx) o CSV y descarga respaldos completos de tu biblioteca
        </p>
      </div>

      {/* Export Section */}
      <section className="p-5 rounded-3xl bg-[var(--surface)] border border-[var(--border)] space-y-3">
        <h3 className="font-serif-editorial text-xl font-semibold flex items-center gap-2">
          <Download className="w-5 h-5 text-[var(--accent)]" /> Exportar respaldo
        </h3>
        <p className="text-xs text-[var(--ink-muted)]">
          Descarga todos los libros, ejemplares, ubicaciones, etiquetas y préstamos activos.
        </p>
        <div className="flex flex-wrap gap-2.5 pt-1">
          {(['xlsx', 'csv', 'json'] as const).map((fmt) => (
            <a
              key={fmt}
              href={`/api/export?format=${fmt}`}
              download
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] hover:border-[var(--accent)] text-sm font-medium"
            >
              <FileSpreadsheet className="w-4 h-4 text-[var(--accent)]" />
              Descargar .{fmt.toUpperCase()}
            </a>
          ))}
        </div>
      </section>

      {/* Import Section */}
      <section className="p-5 rounded-3xl bg-[var(--surface)] border border-[var(--border)] space-y-5">
        <h3 className="font-serif-editorial text-xl font-semibold flex items-center gap-2">
          <Upload className="w-5 h-5 text-[var(--accent)]" /> Importar planilla Excel / CSV
        </h3>

        <label className="flex flex-col items-center justify-center p-6 rounded-2xl border-2 border-dashed border-[var(--border)] bg-[var(--surface-elevated)] cursor-pointer hover:border-[var(--accent)] transition-colors">
          <FileSpreadsheet className="w-8 h-8 text-[var(--accent)] mb-2" />
          <span className="text-sm font-medium">
            {file ? file.name : 'Seleccionar archivo .xlsx o .csv'}
          </span>
          <span className="text-xs text-[var(--ink-muted)] mt-0.5">
            Paso 1: Sube el archivo para previsualizar y mapear las columnas
          </span>
          <input
            type="file"
            accept=".xlsx,.csv"
            onChange={handleFileSelect}
            className="hidden"
          />
        </label>

        {loadingPreview && (
          <div className="flex items-center gap-2 text-sm text-[var(--ink-muted)]">
            <Loader2 className="w-4 h-4 animate-spin" /> Analizando columnas...
          </div>
        )}

        {error && (
          <div className="p-3.5 rounded-xl bg-red-500/10 text-red-600 dark:text-red-400 text-sm">
            {error}
          </div>
        )}

        {result && (
          <div className="p-4 rounded-2xl bg-[var(--sage-soft)] border border-[var(--sage)]/30 flex items-center gap-3 text-sm">
            <CheckCircle2 className="w-5 h-5 text-[var(--sage)] shrink-0" />
            <div>
              Importación completada: <strong>{result.imported_books}</strong> libros nuevos,{' '}
              <strong>{result.added_copies}</strong> ejemplares agregados ({result.skipped}{' '}
              omitidos).
            </div>
          </div>
        )}

        {headers.length > 0 && (
          <div className="space-y-5">
            <div>
              <h4 className="text-sm font-semibold mb-2">
                Paso 2: Mapeo de columnas ({totalRows} filas detectadas)
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {headers.map((h) => (
                  <div
                    key={h}
                    className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] space-y-1"
                  >
                    <div className="text-xs font-medium truncate" title={h}>
                      Columna: {h}
                    </div>
                    <select
                      value={mapping[h] || ''}
                      onChange={(e) =>
                        setMapping((prev) => ({ ...prev, [h]: e.target.value }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-xs"
                    >
                      <option value="">Ignorar columna</option>
                      {targetFields.map((tf) => (
                        <option key={tf} value={tf}>
                          {FIELD_LABELS[tf] || tf}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </div>

            {/* Preview table */}
            {previewRows.length > 0 && (
              <div className="overflow-x-auto rounded-xl border border-[var(--border)]">
                <table className="w-full text-xs text-left">
                  <thead className="bg-[var(--surface-elevated)] border-b border-[var(--border)]">
                    <tr>
                      {headers.map((h) => (
                        <th key={h} className="px-3 py-2 font-medium whitespace-nowrap">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {previewRows.slice(0, 5).map((row, i) => (
                      <tr key={i} className="border-b border-[var(--border)]/50">
                        {headers.map((h) => (
                          <td key={h} className="px-3 py-2 max-w-[180px] truncate">
                            {row[h]}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Step 3: Options + Commit */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2 border-t border-[var(--border)]">
              <div className="space-y-2">
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enrichIsbn}
                    onChange={(e) => setEnrichIsbn(e.target.checked)}
                    className="w-4 h-4 accent-[var(--accent)]"
                  />
                  Enriquecer portadas y metadatos por ISBN (puede tardar unos segundos)
                </label>
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-[var(--ink-muted)]">Estantería por defecto:</span>
                  <select
                    value={defaultLocationId}
                    onChange={(e) => setDefaultLocationId(e.target.value)}
                    className="px-2.5 py-1 rounded-lg bg-[var(--surface-elevated)] border border-[var(--border)]"
                  >
                    <option value="">Ninguna</option>
                    {locations.map((l) => (
                      <option key={l.id} value={l.id}>
                        {formatLocationLabel(l)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <button
                type="button"
                disabled={committing}
                onClick={handleCommit}
                className="px-5 py-2.5 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-sm font-medium disabled:opacity-50 shrink-0"
              >
                {committing ? 'Importando...' : `Confirmar e importar (${totalRows})`}
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
