import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, ChevronRight, Edit3, Library, Plus, Printer, Tag, Trash2, X } from 'lucide-react';
import { api } from '../api';
import { formatLocationLabel } from '../utils/format';
import type { LocationItem, TagItem } from '../types';

export function ShelvesPage() {
  const [locations, setLocations] = useState<LocationItem[]>([]);
  const [tags, setTags] = useState<TagItem[]>([]);

  const [locName, setLocName] = useState('');
  const [locRoom, setLocRoom] = useState('');
  const [locShelf, setLocShelf] = useState('');
  const [editingLocId, setEditingLocId] = useState<number | null>(null);
  const [editLocName, setEditLocName] = useState('');
  const [editLocRoom, setEditLocRoom] = useState('');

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
          {locations.map((loc) =>
            editingLocId === loc.id ? (
              <form
                key={loc.id}
                onSubmit={async (e) => {
                  e.preventDefault();
                  await api.updateLocation(loc.id, {
                    name: editLocName.trim(),
                    room: editLocRoom.trim(),
                  });
                  setEditingLocId(null);
                  await load();
                }}
                className="flex flex-wrap items-center gap-2 p-3 rounded-2xl bg-[var(--surface-elevated)] border border-[var(--accent)]"
              >
                <input
                  type="text"
                  required
                  value={editLocName}
                  onChange={(e) => setEditLocName(e.target.value)}
                  placeholder="Ubicación"
                  className="flex-1 min-w-[110px] px-2.5 py-1.5 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-xs"
                />
                <input
                  type="text"
                  required
                  value={editLocRoom}
                  onChange={(e) => setEditLocRoom(e.target.value)}
                  placeholder="Habitación"
                  className="flex-1 min-w-[110px] px-2.5 py-1.5 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-xs"
                />
                <button
                  type="submit"
                  className="p-1.5 rounded-lg bg-[var(--sage)] text-white"
                  title="Guardar"
                >
                  <Check className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setEditingLocId(null)}
                  className="p-1.5 rounded-lg border border-[var(--border)]"
                  title="Cancelar"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </form>
            ) : (
              <div
                key={loc.id}
                className="flex items-center justify-between p-3.5 rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border)] hover:border-[var(--accent)]/60 transition-colors"
              >
                <Link to={`/?location_id=${loc.id}`} className="flex-1 min-w-0 pr-2 group">
                  <div className="font-medium text-sm group-hover:text-[var(--accent)] flex items-center gap-1 truncate">
                    <span className="truncate">{formatLocationLabel(loc)}</span>
                    <ChevronRight className="w-3.5 h-3.5 opacity-50 shrink-0" />
                  </div>
                  <div className="text-xs text-[var(--ink-muted)]">
                    {loc.copy_count} {loc.copy_count === 1 ? 'ejemplar' : 'ejemplares'} · Ver libros
                  </div>
                </Link>
                <div className="flex items-center gap-1">
                  <Link
                    to={`/shelves/${loc.id}/print`}
                    className="p-1.5 rounded-lg text-[var(--ink-muted)] hover:text-[var(--accent)]"
                    title="Inventario imprimible"
                  >
                    <Printer className="w-4 h-4" />
                  </Link>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingLocId(loc.id);
                      setEditLocName(loc.name);
                      setEditLocRoom(loc.room || '');
                    }}
                    className="p-1.5 rounded-lg text-[var(--ink-muted)] hover:text-[var(--accent)]"
                    title="Editar ubicación"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.deleteLocation(loc.id);
                      await load();
                    }}
                    className="p-1.5 rounded-lg text-[var(--ink-muted)] hover:text-red-500"
                    title="Eliminar ubicación"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )
          )}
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
              <Link
                to={`/?tag_id=${tag.id}`}
                className="inline-flex items-center gap-2 hover:text-[var(--accent)]"
              >
                <span
                  className="w-2.5 h-2.5 rounded-full"
                  style={{ backgroundColor: tag.color }}
                />
                <span className="font-medium">{tag.name}</span>
                <span className="text-[var(--ink-muted)]">({tag.book_count})</span>
              </Link>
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
