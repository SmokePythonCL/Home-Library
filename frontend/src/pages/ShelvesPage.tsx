import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FolderPlus } from 'lucide-react';
import { api } from '../api';
import { ShelfFormModal } from '../components/ShelfFormModal';
import { ShelfTree } from '../components/ShelfTree';
import { TagCategorizer } from '../components/TagCategorizer';
import { TagManager } from '../components/TagManager';
import { groupByRoom } from '../utils/format';
import type { LocationItem, TagItem } from '../types';

export function ShelvesPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const showTags = searchParams.get('tab') === 'tags';

  const [locations, setLocations] = useState<LocationItem[]>([]);
  const [tags, setTags] = useState<TagItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  // Room prefilled in the "new shelf" modal; null keeps it closed.
  const [newShelfRoom, setNewShelfRoom] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [locs, tgs] = await Promise.all([api.listLocations(), api.listTags()]);
    setLocations(locs);
    setTags(tgs);
  }, []);

  useEffect(() => {
    load()
      .catch(() => setLoadError(true))
      .finally(() => setLoading(false));
  }, [load]);

  const tabs = [
    { label: 'Estantes', count: locations.length, active: !showTags, params: '' },
    { label: 'Etiquetas', count: tags.length, active: showTags, params: 'tab=tags' },
  ];

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-serif-editorial text-2xl sm:text-3xl font-semibold">Estanterías</h2>
        {!showTags && (
          <button
            type="button"
            onClick={() => setNewShelfRoom('')}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-sm font-medium shrink-0"
          >
            <FolderPlus className="w-4 h-4" /> Nuevo estante
          </button>
        )}
      </div>

      <div className="flex gap-5 border-b border-[var(--border)]">
        {tabs.map((t) => (
          <button
            key={t.label}
            type="button"
            aria-current={t.active ? 'page' : undefined}
            onClick={() => setSearchParams(t.params, { replace: true })}
            className={`-mb-px py-2.5 border-b-2 text-sm font-medium ${
              t.active
                ? 'border-[var(--accent)] text-[var(--ink)]'
                : 'border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]'
            }`}
          >
            {t.label} <span className="text-xs text-[var(--ink-muted)]">{t.count}</span>
          </button>
        ))}
      </div>

      {loading ? (
        <p className="py-12 text-center text-sm text-[var(--ink-muted)]">Cargando estanterías...</p>
      ) : loadError ? (
        <p role="alert" className="py-12 text-center text-sm text-red-600 dark:text-red-400">
          No se pudieron cargar las estanterías. Recarga la página.
        </p>
      ) : showTags ? (
        <div className="space-y-4">
          <TagCategorizer tags={tags} onApplied={load} />
          <TagManager tags={tags} onChange={load} />
        </div>
      ) : locations.length === 0 ? (
        <p className="rounded-3xl border border-dashed border-[var(--border)] p-10 text-center text-sm text-[var(--ink-muted)]">
          Crea tu primer estante para registrar dónde está cada libro.
        </p>
      ) : (
        <ShelfTree locations={locations} onAddShelf={setNewShelfRoom} />
      )}

      {newShelfRoom !== null && (
        <ShelfFormModal
          initialRoom={newShelfRoom}
          rooms={groupByRoom(locations).map((r) => r.name).filter(Boolean)}
          onClose={() => setNewShelfRoom(null)}
          onSaved={() => {
            setNewShelfRoom(null);
            void load();
          }}
        />
      )}
    </div>
  );
}
