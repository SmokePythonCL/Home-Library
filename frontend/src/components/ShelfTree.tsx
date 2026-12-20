import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, ChevronRight, Home, Library, Plus } from 'lucide-react';
import { groupByRoom } from '../utils/format';
import type { LocationItem } from '../types';

interface Props {
  locations: LocationItem[];
  onAddShelf: (room: string) => void;
}

function CountBadge({ count }: { count: number }) {
  return (
    <span
      className="px-2 py-0.5 rounded-full bg-[var(--surface-elevated)] border border-[var(--border)] text-xs font-semibold shrink-0"
      title={`${count} ${count === 1 ? 'ejemplar' : 'ejemplares'}`}
    >
      {count}
    </span>
  );
}

/** Room → shelf tree. Rooms start open; only the ones the user closes are tracked. */
export function ShelfTree({ locations, onAddShelf }: Props) {
  const rooms = useMemo(() => groupByRoom(locations), [locations]);
  const [closed, setClosed] = useState<Record<string, boolean>>({});

  return (
    <ul className="space-y-3">
      {rooms.map((room) => {
        const isOpen = !closed[room.key];
        return (
          <li key={room.key} className="space-y-1.5">
            <div className="flex items-center gap-2 px-3 py-2.5 rounded-2xl bg-[var(--surface)] border border-[var(--border)]">
              <button
                type="button"
                onClick={() => setClosed((prev) => ({ ...prev, [room.key]: isOpen }))}
                aria-expanded={isOpen}
                className="flex-1 min-w-0 flex items-center gap-2 text-left"
              >
                {isOpen ? (
                  <ChevronDown className="w-4 h-4 shrink-0 text-[var(--ink-muted)]" />
                ) : (
                  <ChevronRight className="w-4 h-4 shrink-0 text-[var(--ink-muted)]" />
                )}
                <Home className="w-4 h-4 shrink-0 text-[var(--accent)]" />
                <span className="font-semibold text-sm truncate">
                  {room.name || 'Sin habitación'}
                </span>
                <span className="text-xs text-[var(--ink-muted)] shrink-0">
                  {room.shelves.length} {room.shelves.length === 1 ? 'estante' : 'estantes'}
                </span>
              </button>
              <CountBadge count={room.copyCount} />
              {room.name && (
                <button
                  type="button"
                  onClick={() => onAddShelf(room.name)}
                  className="p-2 rounded-lg text-[var(--accent)] hover:bg-[var(--surface-elevated)]"
                  aria-label={`Agregar estante en ${room.name}`}
                  title="Agregar estante"
                >
                  <Plus className="w-4 h-4" />
                </button>
              )}
            </div>

            {isOpen && (
              <ul className="ml-5 sm:ml-7 space-y-1.5">
                {room.shelves.map((shelf) => (
                  <li key={shelf.id}>
                    <Link
                      to={`/shelves/${shelf.id}`}
                      className="flex items-center gap-2.5 px-3 py-3 rounded-2xl bg-[var(--surface)] border border-[var(--border)] hover:border-[var(--accent)] transition-colors"
                    >
                      <Library className="w-4 h-4 shrink-0 text-[var(--ink-muted)]" />
                      <span className="flex-1 min-w-0">
                        <span className="block text-sm font-medium truncate">{shelf.name}</span>
                        {shelf.description && (
                          <span className="block text-xs text-[var(--ink-muted)] truncate">
                            {shelf.description}
                          </span>
                        )}
                      </span>
                      <CountBadge count={shelf.copy_count} />
                      <ChevronRight className="w-4 h-4 shrink-0 text-[var(--ink-muted)]" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}
