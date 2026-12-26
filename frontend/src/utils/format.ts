import type { LocationItem } from '../types';

export function formatLocationLabel(loc: Pick<LocationItem, 'name' | 'room'>): string {
  return loc.room ? `${loc.name} — ${loc.room}` : loc.name;
}

/** The API sends UTC timestamps without a zone. */
export function formatDateTime(value: string | null): string {
  if (!value) return 'nunca';
  return new Date(`${value}Z`).toLocaleString('es-CL', { dateStyle: 'medium', timeStyle: 'short' });
}

export function splitAuthors(text: string): string[] {
  return text
    .split(',')
    .map((a) => a.trim())
    .filter(Boolean);
}

/** Lowercase without accents, for comparing user-typed text. */
export function foldText(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

export interface RoomGroup {
  key: string;
  name: string;
  shelves: LocationItem[];
  copyCount: number;
}

/** Rooms are free text, so "living" and "Living " count as the same one. Roomless shelves go last. */
export function groupByRoom(locations: LocationItem[]): RoomGroup[] {
  const groups = new Map<string, RoomGroup>();
  for (const loc of locations) {
    const name = loc.room?.trim() ?? '';
    const key = foldText(name);
    const group = groups.get(key) ?? { key, name, shelves: [], copyCount: 0 };
    group.shelves.push(loc);
    group.copyCount += loc.copy_count;
    groups.set(key, group);
  }
  const compare = new Intl.Collator('es', { numeric: true }).compare;
  for (const group of groups.values()) group.shelves.sort((a, b) => compare(a.name, b.name));
  return [...groups.values()].sort(
    (a, b) => Number(!a.name) - Number(!b.name) || compare(a.name, b.name)
  );
}
