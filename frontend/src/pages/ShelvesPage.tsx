import React, { useCallback, useEffect, useState } from 'react';
import { Library, Plus, Tag, Trash2 } from 'lucide-react';
import { api } from '../api';
import { formatLocationLabel } from '../utils/format';
import type { LocationItem, TagItem } from '../types';

export function ShelvesPage() {
  const [locations, setLocations] = useState<LocationItem[]>([]);
  const [tags, setTags] = useState<TagItem[]>([]);

  const [locName, setLocName] = useState('');
  const [locRoom, setLocRoom] = useState('');
  const [locShelf, setLocShelf] = useState('');

  const [tagName, setTagName] = useState('');
  const [tagColor, setTagColor] = useState('#B4533C');

  const load = useCallback(async () => {
    const [locs, tgs] = await Promise.all([api.listLocations(), api.listTags()]);
    setLocations(locs);
    setTags(tgs);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAddLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!locName.trim()) return;
    await api.createLocation({
      name: locName.trim(),
      room: locRoom.trim(),
      shelf: locShelf.trim() || undefined,
    });
    setLocName('');
    setLocRoom('');
    setLocShelf('');
    await load();
  };

  const handleAddTag = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tagName.trim()) return;
    await api.createTag({ name: tagName.trim(), color: tagColor });
    setTagName('');
    await load();
  };

  return (
    <div className="space-y-8">
      <div>
        <h2 className="font-serif-editorial text-2xl sm:text-3xl font-semibold">
          Estanterías y Etiquetas
        </h2>
        <p className="text-xs sm:text-sm text-[var(--ink-muted)]">
          Organiza las ubicaciones físicas de tu casa y colecciones temáticas
        </p>
      </div>

      {/* Locations */}
      <section className="p-5 rounded-3xl bg-[var(--surface)] border border-[var(--border)] space-y-4">
        <h3 className="font-serif-editorial text-xl font-semibold flex items-center gap-2">
          <Library className="w-5 h-5 text-[var(--accent)]" /> Ubicaciones físicas
        </h3>

        <form onSubmit={handleAddLocation} className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
          <input
            type="text"
            required
            value={locName}
            onChange={(e) => setLocName(e.target.value)}
            placeholder="Ubicación / Estante * (ej. Estante 2)"
            className="sm:col-span-2 px-3.5 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
          />
          <input
            type="text"
            required
            value={locRoom}
            onChange={(e) => setLocRoom(e.target.value)}
            placeholder="Habitación * (ej. Living)"
            className="px-3.5 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
          />
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--accent)] text-white text-sm font-medium"
          >
            <Plus className="w-4 h-4" /> Agregar
          </button>
        </form>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {locations.map((loc) => (
            <div
              key={loc.id}
              className="flex items-center justify-between p-3.5 rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border)]"
            >
              <div>
                <div className="font-medium text-sm">{formatLocationLabel(loc)}</div>
                <div className="text-xs text-[var(--ink-muted)]">
                  {loc.copy_count} {loc.copy_count === 1 ? 'ejemplar' : 'ejemplares'}
                </div>
              </div>
              <button
                type="button"
                onClick={async () => {
                  await api.deleteLocation(loc.id);
                  await load();
                }}
                className="p-1.5 rounded-lg text-[var(--ink-muted)] hover:text-red-500"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* Tags */}
      <section className="p-5 rounded-3xl bg-[var(--surface)] border border-[var(--border)] space-y-4">
        <h3 className="font-serif-editorial text-xl font-semibold flex items-center gap-2">
          <Tag className="w-5 h-5 text-[var(--accent)]" /> Etiquetas y colecciones
        </h3>

        <form onSubmit={handleAddTag} className="flex flex-wrap gap-2.5">
          <input
            type="text"
            required
            value={tagName}
            onChange={(e) => setTagName(e.target.value)}
            placeholder="Nueva etiqueta (ej. Ciencia Ficción)"
            className="flex-1 min-w-[200px] px-3.5 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-sm"
          />
          <input
            type="color"
            value={tagColor}
            onChange={(e) => setTagColor(e.target.value)}
            className="w-11 h-10 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] p-1 cursor-pointer"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--accent)] text-white text-sm font-medium"
          >
            <Plus className="w-4 h-4" /> Crear
          </button>
        </form>

        <div className="flex flex-wrap gap-2">
          {tags.map((tag) => (
            <div
              key={tag.id}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-[var(--surface-elevated)] border border-[var(--border)] text-xs"
            >
              <span
                className="w-2.5 h-2.5 rounded-full"
                style={{ backgroundColor: tag.color }}
              />
              <span className="font-medium">{tag.name}</span>
              <span className="text-[var(--ink-muted)]">({tag.book_count})</span>
              <button
                type="button"
                onClick={async () => {
                  await api.deleteTag(tag.id);
                  await load();
                }}
                className="text-[var(--ink-muted)] hover:text-red-500 ml-1"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
