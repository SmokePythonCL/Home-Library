import React, { useState } from 'react';
import { api } from '../api';
import type { LocationItem } from '../types';

interface Props {
  /** Shelf to edit; omit to create a new one. */
  shelf?: LocationItem;
  /** Room prefilled when creating a shelf from a room row. */
  initialRoom?: string;
  rooms: string[];
  onClose: () => void;
  onSaved: () => void;
}

const INPUT_CLASS =
  'w-full px-3.5 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-sm';

export function ShelfFormModal({ shelf, initialRoom = '', rooms, onClose, onSaved }: Props) {
  const [name, setName] = useState(shelf?.name ?? '');
  const [room, setRoom] = useState(shelf?.room ?? initialRoom);
  const [description, setDescription] = useState(shelf?.description ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = { name: name.trim(), room: room.trim(), description: description.trim() };
    if (!body.name || !body.room) return;
    setSaving(true);
    setError(null);
    try {
      if (shelf) await api.updateLocation(shelf.id, body);
      else await api.createLocation(body);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar el estante');
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
      onClick={onClose}
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="shelf-form-title"
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-3xl bg-[var(--surface-elevated)] border border-[var(--border)] p-6 space-y-4"
      >
        <h3 id="shelf-form-title" className="font-serif-editorial text-xl font-semibold">
          {shelf ? 'Editar estante' : 'Nuevo estante'}
        </h3>
        <label className="block text-xs font-medium space-y-1">
          <span>Habitación *</span>
          <input
            type="text"
            required
            maxLength={100}
            list="shelf-rooms"
            autoFocus={!shelf && !initialRoom}
            value={room}
            onChange={(e) => setRoom(e.target.value)}
            placeholder="Living"
            className={INPUT_CLASS}
          />
          <datalist id="shelf-rooms">
            {rooms.map((r) => (
              <option key={r} value={r} />
            ))}
          </datalist>
        </label>
        <label className="block text-xs font-medium space-y-1">
          <span>Nombre del estante *</span>
          <input
            type="text"
            required
            maxLength={120}
            autoFocus={Boolean(shelf || initialRoom)}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Repisa superior"
            className={INPUT_CLASS}
          />
        </label>
        <label className="block text-xs font-medium space-y-1">
          <span>Descripción (opcional)</span>
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className={INPUT_CLASS}
          />
        </label>
        {error && (
          <p role="alert" className="text-xs text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-[var(--border)] text-sm"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 rounded-xl bg-[var(--accent)] text-white text-sm font-medium disabled:opacity-50"
          >
            {saving ? 'Guardando...' : 'Guardar'}
          </button>
        </div>
      </form>
    </div>
  );
}
