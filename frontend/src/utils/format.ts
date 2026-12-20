import type { LocationItem } from '../types';

export function formatLocationLabel(loc: Pick<LocationItem, 'name' | 'room'>): string {
  return loc.room ? `${loc.name} — ${loc.room}` : loc.name;
}

export function splitAuthors(text: string): string[] {
  return text
    .split(',')
    .map((a) => a.trim())
    .filter(Boolean);
}
