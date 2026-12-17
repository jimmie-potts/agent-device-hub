import type {ApartmentZonesRecord, NamedFloorZone} from '@jimmie-potts/event-contracts/v2/families';
import {POSITION_LIFETIME_MS, type PresenceObservation} from '@jimmie-potts/event-contracts/v2/presence-data';
import {object, exact} from '../preferences/validation.js';
import {AREAS, workAreas, type WorkArea, type ActivityConfig, type Area, type Evidence, type Finding, type Reference, type Selection} from './contract.js';

const routing = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 128 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);

export function activityConfig(value: unknown): ActivityConfig | undefined {
  if (value === undefined) return {areas: [], singleOccupant: false};
  if (!object(value) || !Array.isArray(value.areas) || value.areas.length > 32 ||
    Object.keys(value).some(key => key !== 'areas' && key !== 'singleOccupant') ||
    value.singleOccupant !== undefined && typeof value.singleOccupant !== 'boolean') return undefined;
  const areas: Selection[] = [], mapped = new Set<string>();
  for (const entry of value.areas) {
    if (!object(entry) || Object.keys(entry).some(key => key !== 'zoneId' && key !== 'area' && key !== 'reports' && key !== 'workArea')
      || !routing(entry.zoneId) || areas.some(item => item.zoneId === entry.zoneId) || !AREAS.some(area => area === entry.area)) return undefined;
    const workArea = workAreas.find(item => item === entry.workArea);
    if (entry.workArea !== undefined && (workArea === undefined || entry.area !== 'kitchen')) return undefined;
    const reports: Selection['reports'] = [];
    if (entry.reports !== undefined) {
      if (!Array.isArray(entry.reports) || entry.reports.length > 8) return undefined;
      for (const item of entry.reports) {
        if (!object(item) || !exact(item, ['sensorId', 'zoneId']) || !routing(item.sensorId) || !routing(item.zoneId)) return undefined;
        const key = item.sensorId + '/' + item.zoneId;
        if (mapped.has(key)) return undefined;
        mapped.add(key);
        reports.push({sensorId: item.sensorId, zoneId: item.zoneId});
      }
    }
    areas.push({area: entry.area as Area, zoneId: entry.zoneId, reports, ...(workArea !== undefined ? {workArea} : {})});
  }
  return {areas, singleOccupant: value.singleOccupant === true};
}

export type StockBinding = {sensorId: string; channel: string};
export type Support = Finding & {workArea?: WorkArea; evidence: Evidence; until: number; bindings: StockBinding[]};
type Contribution = {until: number; source: Reference; occupied: boolean; point: boolean};
function contains(zone: NamedFloorZone, x: number, z: number): boolean {
  return x > zone.start[0] && x < zone.end[0] && z > zone.start[1] && z < zone.end[1];
}

/** Only the current contributions and their finite expiry boundaries. No coordinate history. */
export type ObservationWindow = {deadlines: number[]; at: (time: number) => Support[]};

/** A fresh receipt bounds location only. A single active slot does not establish a single human. */
export function observations(config: ActivityConfig, map: ApartmentZonesRecord, sensors: readonly PresenceObservation[], now: number,
  since: number, editedAt: ReadonlyMap<string, number>): ObservationWindow {
  const zones = map.zones.filter(zone => config.areas.some(selection => selection.zoneId === zone.id));
  const contributions = new Map<string, Contribution[]>(), blockedUntil = new Map<string, number>();
  const deadlines = new Set<number>();
  const bindings = new Map<string, StockBinding[]>();
  const usable = (zone: NamedFloorZone, at: number, latest: number): boolean => {
    if (!Number.isSafeInteger(at) || !Number.isSafeInteger(latest) || at < since || latest > now ||
      at <= (editedAt.get(zone.id) ?? -1) || at + POSITION_LIFETIME_MS <= now) return false;
    deadlines.add(at + POSITION_LIFETIME_MS);
    return true;
  };
  const block = (zone: NamedFloorZone, at: number) => {
    blockedUntil.set(zone.id, Math.max(blockedUntil.get(zone.id) ?? 0, at + POSITION_LIFETIME_MS));
  };
  const targets = sensors.map(sensor => ({sensorId: sensor.sensorId, channels: sensor.targets
    .filter(target => target.active.value.status === 'known' && target.active.value.value)
    .map(target => 'target-' + String(target.slot))}));
  for (const sensor of sensors) {
    if (sensor.connection !== 'connected' || sensor.held.value.status !== 'known' || sensor.held.value.value) continue;
    const add = (zone: NamedFloorZone, channel: string, at: number, occupied: boolean, calibrationRevision: number | null) => {
      const items = contributions.get(zone.id) ?? [];
      items.push({until: at + POSITION_LIFETIME_MS, occupied, point: calibrationRevision !== null, source: {
        channel, sensorId: sensor.sensorId, revision: sensor.revision, mappingRevision: sensor.mappingRevision,
        calibrationRevision, receivedAtMs: at, firstReceivedAtMs: at, firstRevision: sensor.revision,
      }});
      contributions.set(zone.id, items);
    };
    for (const selection of config.areas) {
      const zone = zones.find(item => item.id === selection.zoneId);
      if (!zone) continue;
      for (const report of selection.reports) {
        if (report.sensorId !== sensor.sensorId) continue;
        const stock = sensor.zones.find(item => item.id === report.zoneId && item.roomId === zone.roomId);
        if (!stock) continue;
        // An explicitly bound report can contradict a point even before it contributes duration.
        const selected = bindings.get(zone.id) ?? [];
        selected.push({sensorId: sensor.sensorId, channel: 'zone-' + stock.id});
        bindings.set(zone.id, selected);
        if (stock.value === 'unknown' || stock.receivedAtMs.status !== 'known') continue;
        const at = stock.receivedAtMs.value;
        if (!usable(zone, at, at)) continue;
        if (sensor.occupancy.value === 'vacant' && stock.value === 'occupied') block(zone, at);
        else add(zone, 'zone-' + stock.id, at, stock.value === 'occupied', null);
      }
    }
    if (sensor.occupancy.value !== 'occupied') continue;
    for (const target of sensor.targets) {
      const {xReceivedAtMs: x, yReceivedAtMs: y} = target.rawMm;
      if (target.rawMm.x.status !== 'known' || target.rawMm.y.status !== 'known' ||
        target.active.value.status !== 'known' || !target.active.value.value || target.apartmentMeters.status !== 'known' ||
        target.calibrationRevision.status !== 'known' || x.status !== 'known' || y.status !== 'known') continue;
      const {x: right, z: forward} = target.apartmentMeters.value;
      const hits = zones.filter(zone => contains(zone, right, forward));
      const at = Math.min(x.value, y.value), latest = Math.max(x.value, y.value);
      for (const zone of hits) {
        if (!usable(zone, at, latest)) continue;
        if (hits.length > 1) block(zone, at);
        else add(zone, 'target-' + String(target.slot), at, true, target.calibrationRevision.value);
      }
    }
  }
  const {revision: zoneRevision, planId, floorId} = map;
  const kitchen = config.areas.some(entry => entry.area === 'kitchen') ? {kitchenSelected: true as const} : {};
  function at(time: number): Support[] {
    const results: Support[] = [];
    for (const {zoneId, area, workArea} of config.areas) {
      if ((blockedUntil.get(zoneId) ?? 0) > time) continue;
      const values = contributions.get(zoneId)?.filter(value => value.until > time), initial = values?.[0];
      if (!values || values.length > 16 || !initial || values.some(item => item.occupied !== initial.occupied)) continue;
      const sources = values.map(item => ({...item.source})).sort((a, b) => a.sensorId === b.sensorId
        ? a.channel.localeCompare(b.channel) : a.sensorId.localeCompare(b.sensorId));
      // Keep the ambiguity bit, never the position of an unselected target.
      const ambiguousTargets = targets.some(({sensorId, channels}) => channels.length > 1 ||
        channels.some(channel => !sources.some(source => source.sensorId === sensorId && source.channel === channel)));
      const areaZones = config.areas.filter(selection => selection.area === area).map(selection => selection.zoneId);
      results.push({bindings: bindings.get(zoneId) ?? [], ...(workArea !== undefined ? {workArea} : {}), location: {area, zoneId}, occupancy: initial.occupied ? 'occupied' : 'vacant', posture: 'unknown', association: 'anonymous',
        basis: sources.length > 1 ? 'combined' : initial.point ? 'point' : 'stock-zone',
        until: Math.min(...values.map(item => item.until)),
        evidence: {sources, areaZones, ambiguousTargets, ...kitchen, zoneRevision, planId, floorId, algorithm: 'zone-v1'}});
    }
    return results;
  }
  return {at, deadlines: [...deadlines].sort((a, b) => a - b)};
}
