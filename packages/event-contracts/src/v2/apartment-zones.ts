import type {Message} from './index.js';
import {defineFamily} from './registry.js';

export type NamedFloorZone = {
  preferredSensorId?: string | null;
  id: string; name: string; roomId: string; start: [number, number]; end: [number, number];
};
type ZoneSet = {planId: string; floorId: string; zones: NamedFloorZone[]};
export type ApartmentZonesRecord = ZoneSet & {id: 'apartment'; revision: number};
export type ApartmentZonesSetRequest = ZoneSet & {requestId: string; expectedRevision: number};

function checkZones(message: Message): string | undefined {
  if (message.subject !== 'apartment') return 'envelope /subject must be apartment';
  if (message.kind === 'state' && message.source !== 'bunny/core') return 'envelope /source not the core';
  const {zones} = message.data as ZoneSet;
  const names = new Set<string>(), ids = new Set<string>();
  for (const zone of zones) {
    const key = zone.name.normalize('NFKC').trim().toLowerCase();
    if (key === '' || zone.name !== zone.name.trim() || names.has(key) || ids.has(zone.id)) return 'invalid or duplicate zone name or id';
    if (!(zone.start[0] < zone.end[0] && zone.start[1] < zone.end[1])) return 'zone corners must be ordered';
    names.add(key);
    ids.add(zone.id);
  }
  return undefined;
}

export const apartmentZoneFamilies = [
  defineFamily('apartment-zones', 'state', 'org.bunny.apartment-zones.updated', checkZones),
  defineFamily('apartment-zones-set', 'command', 'org.bunny.apartment-zones.set.requested', checkZones),
  defineFamily('apartment-zones', 'state', 'org.bunny.apartment-zones.updated', checkZones, '2.1'),
  defineFamily('apartment-zones-set', 'command', 'org.bunny.apartment-zones.set.requested', checkZones, '2.1'),
] as const;
