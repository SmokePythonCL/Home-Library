import type { LocationItem } from '../types';

export function formatLocationLabel(loc: Pick<LocationItem, 'name' | 'room'>): string {
  return loc.room ? `${loc.name} — ${loc.room}` : loc.name;
}
