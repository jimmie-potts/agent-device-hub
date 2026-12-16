import type {ApartmentZonesRecord, NamedFloorZone} from '@jimmie-potts/event-contracts/v2/families';
import {POSITION_LIFETIME_MS, type PresenceObservation} from '@jimmie-potts/event-contracts/v2/presence-data';
import {object, exact} from '../preferences/validation.js';
import {AREAS, type ActivityConfig, type Area, type Evidence, type Finding, type Reference, type Selection} from './contract.js';

const routing = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 128 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);

export function activityConfig(value: unknown): ActivityConfig | undefined {
  if (value === undefined) return {areas: [], singleOccupant: false};
  if (!object(value) || !Array.isArray(value.areas) || value.areas.length > 32 ||
    Object.keys(value).some(key => key !== 'areas' && key !== 'singleOccupant') ||
    value.singleOccupant !== undefined && typeof value.singleOccupant !== 'boolean') return undefined;
  const areas: Selection[] = [], mapped = new Set<string>();
  for (const entry of value.areas) {
    if (!object(entry) || Object.keys(entry).some(key => key !== 'zoneId' && key !== 'area' && key !== 'reports')
      || !routing(entry.zoneId) || areas.some(item => item.zoneId === entry.zoneId) || !AREAS.some(area => area === entry.area)) return undefined;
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
    areas.push({area: entry.area as Area, zoneId: entry.zoneId, reports});
  }
  return {areas, singleOccupant: value.singleOccupant === true};
}

export type Support = Finding & {evidence: Evidence; until: number};
type Contribution = {until: number; source: Reference; occupied: boolean; point: boolean};
function contains(zone: NamedFloorZone, x: number, z: number): boolean {
  return x > zone.start[0] && x < zone.end[0] && z > zone.start[1] && z < zone.end[1];
}

/** A fresh receipt bounds a location only. Even a single active slot is not evidence of a single human. */
export function supported(config: ActivityConfig, map: ApartmentZonesRecord, sensors: readonly PresenceObservation[], now: number,
  since: number): Support[] {
  const zones = map.zones.filter(zone => config.areas.some(selection => selection.zoneId === zone.id));
  const observations = new Map<string, Contribution[]>(), ambiguous = new Set<string>();
  for (const sensor of sensors) {
    if (sensor.connection !== 'connected' || sensor.held.value.status !== 'known' || sensor.held.value.value) continue;
    const add = (zone: NamedFloorZone, channel: string, at: number, latest: number, occupied: boolean, calibrationRevision: number | null) => {
      if (at < since || latest > now || !Number.isSafeInteger(at) || !Number.isSafeInteger(latest) || at + POSITION_LIFETIME_MS <= now) return;
      const items = observations.get(zone.id) ?? [];
      items.push({until: at + POSITION_LIFETIME_MS, occupied, point: calibrationRevision !== null, source: {
        channel, sensorId: sensor.sensorId, revision: sensor.revision, mappingRevision: sensor.mappingRevision,
        calibrationRevision, receivedAtMs: at, firstReceivedAtMs: at, firstRevision: sensor.revision,
      }});
      observations.set(zone.id, items);
    };
    for (const selection of config.areas) {
      const zone = zones.find(item => item.id === selection.zoneId);
      if (!zone) continue;
      for (const report of selection.reports) {
        if (report.sensorId !== sensor.sensorId) continue;
        const stock = sensor.zones.find(item => item.id === report.zoneId && item.roomId === zone.roomId);
        if (!stock || stock.value === 'unknown' || stock.receivedAtMs.status !== 'known') continue;
        if (stock.receivedAtMs.value < since || stock.receivedAtMs.value > now || stock.receivedAtMs.value + POSITION_LIFETIME_MS <= now) continue;
        if (sensor.occupancy.value === 'vacant' && stock.value === 'occupied') { ambiguous.add(zone.id); continue; }
        add(zone, 'zone-' + stock.id, stock.receivedAtMs.value, stock.receivedAtMs.value, stock.value === 'occupied', null);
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
      if (at < since || latest > now || at + POSITION_LIFETIME_MS <= now) continue;
      if (hits.length > 1) for (const zone of hits) ambiguous.add(zone.id);
      else if (hits[0]) add(hits[0], 'target-' + String(target.slot), at, latest, true, target.calibrationRevision.value);
    }
  }
  const results: Support[] = [];
  for (const {zoneId, area} of config.areas) {
    const values = observations.get(zoneId), initial = values?.[0];
    if (!values || values.length > 16 || !initial || ambiguous.has(zoneId) || values.some(item => item.occupied !== initial.occupied)) continue;
    const sources = values.map(item => item.source).sort((a, b) => a.sensorId === b.sensorId ? a.channel.localeCompare(b.channel) : a.sensorId.localeCompare(b.sensorId));
    // Keep the ambiguity bit, never the position of an unselected target.
    const ambiguousTargets = sensors.some(sensor => {
      const active = sensor.targets.filter(target => target.active.value.status === 'known' && target.active.value.value);
      return active.length > 1 || active.some(target => !sources.some(source => source.sensorId === sensor.sensorId &&
        source.channel === 'target-' + String(target.slot)));
    });
    const areaZones = config.areas.filter(selection => selection.area === area).map(selection => selection.zoneId);
    results.push({location: {area, zoneId}, occupancy: initial.occupied ? 'occupied' : 'vacant', posture: 'unknown', association: 'anonymous',
      basis: sources.length > 1 ? 'combined' : initial.point ? 'point' : 'stock-zone',
      until: Math.min(...values.map(item => item.until)),
      evidence: {sources, areaZones, ambiguousTargets, zoneRevision: map.revision, planId: map.planId, floorId: map.floorId, algorithm: 'zone-v1'}});
  }
  return results;
}
