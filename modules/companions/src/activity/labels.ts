import type {ApartmentZonesRecord} from '@jimmie-potts/event-contracts/v2/families';
import {exact, fail, id, integer, object} from '../preferences/validation.js';
import {ACTIVITIES, type ActivityConfig, type Coverage, type Interval, type Label, type LabeledInterval,
  type LabelInput, type LabelView, type MapSelection, type Period, type Reference} from './contract.js';
import {validPeriod} from './query.js';

export function selectionOf(map: ApartmentZonesRecord): MapSelection {
  return {planId: map.planId, floorId: map.floorId, zoneRevision: map.revision};
}
export function choices(config: ActivityConfig | undefined, map: ApartmentZonesRecord | undefined): Pick<LabelView, 'selection' | 'zones'> {
  if (!config || !map) return {selection: null, zones: []};
  return {selection: selectionOf(map), zones: config.areas.flatMap(({area, zoneId}) => {
    const zone = map.zones.find(item => item.id === zoneId);
    return zone ? [{area, zoneId, name: zone.name}] : [];
  })};
}

function fields(value: Record<string, unknown>): boolean {
  return ACTIVITIES.some(activity => value.activity === activity) && (value.purpose === 'calibration' || value.purpose === 'evaluation') &&
    integer(value.uncertaintyMs) && value.uncertaintyMs <= 86_400_000;
}
export function validLabel(value: unknown): value is Label {
  return object(value) && exact(value, ['author', 'source', 'purpose', 'activity', 'uncertaintyMs']) &&
    value.author === 'operator' && value.source === 'manual' && fields(value);
}
export function labelInput(value: unknown): LabelInput {
  if (!object(value) || !exact(value, ['action', 'id', 'expectedRevision', 'selection', 'zoneId', 'fromAtMs', 'toAtMs', 'posture',
    'association', 'activity', 'purpose', 'uncertaintyMs']) || value.action !== 'label' || !id(value.id) || !integer(value.expectedRevision)
    || !object(value.selection) || !exact(value.selection, ['planId', 'floorId', 'zoneRevision']) ||
    !id(value.selection.planId) || !id(value.selection.floorId) || !integer(value.selection.zoneRevision) || !id(value.zoneId) ||
    !validPeriod({fromAtMs: value.fromAtMs, toAtMs: value.toAtMs}) || !fields(value) ||
    !['standing', 'sitting', 'other', 'unknown'].some(name => name === value.posture) ||
    !['confirmed-owner', 'other', 'anonymous', 'one-human'].some(name => name === value.association)) fail('invalid-request');
  return value as LabelInput;
}

function matches(row: Interval, zoneId: string, selection: MapSelection): boolean {
  const {planId, floorId, zoneRevision} = row.evidence;
  return row.location.zoneId === zoneId && planId === selection.planId && floorId === selection.floorId &&
    zoneRevision === selection.zoneRevision && (row.basis === 'point' || row.basis === 'combined' || row.basis === 'stock-zone');
}

/** Sum nonoverlapping spans for this one zone. Never use a label or a prediction as a report. */
export function coverage(period: Period, zoneId: string, selection: MapSelection, rows: Interval[]): Coverage {
  const {fromAtMs, toAtMs} = period;
  const result: Coverage = {schema: 'activity-coverage/1.0', zoneId, selection, fromAtMs, toAtMs,
    reportedMs: 0, vacantMs: 0, conflictingMs: 0, missingMs: 0};
  const edges = rows.filter(row => matches(row, zoneId, selection) && row.fromAtMs < toAtMs && row.toAtMs > fromAtMs)
    .flatMap(row => [{at: Math.max(fromAtMs, row.fromAtMs), occupancy: row.occupancy, delta: 1},
      {at: Math.min(toAtMs, row.toAtMs), occupancy: row.occupancy, delta: -1}]).sort((a, b) => a.at - b.at);
  const counts = {occupied: 0, vacant: 0};
  let prior = fromAtMs;
  for (const {at, occupancy, delta} of edges) {
    if (counts.occupied > 0 && counts.vacant > 0) result.conflictingMs += at - prior;
    else if (counts.occupied > 0) result.reportedMs += at - prior;
    else if (counts.vacant > 0) result.vacantMs += at - prior;
    else result.missingMs += at - prior;
    counts[occupancy] += delta;
    prior = at;
  }
  result.missingMs += toAtMs - prior;
  return result;
}

export function reference(input: LabelInput, now: number, config: ActivityConfig, map: ApartmentZonesRecord, rows: Interval[]): LabeledInterval {
  const {fromAtMs, toAtMs, id, zoneId, selection, association, posture, activity, purpose, uncertaintyMs} = input;
  if (toAtMs > now) fail('invalid-request');
  if (selection.planId !== map.planId || selection.floorId !== map.floorId || selection.zoneRevision !== map.revision) fail('revision-conflict');
  const location = config.areas.find(entry => entry.zoneId === zoneId);
  if (!location || !map.zones.some(zone => zone.id === zoneId)) fail('revision-conflict');
  const {area} = location;
  const selected = rows.filter(row => matches(row, zoneId, selection));
  const sources = new Map<string, Reference>();
  for (const item of selected) for (const source of item.evidence.sources) {
    const key = [source.sensorId, source.channel, source.mappingRevision, source.calibrationRevision].join('/');
    const earlier = sources.get(key);
    const first = !earlier || earlier.firstReceivedAtMs > source.firstReceivedAtMs ? source : earlier;
    const last = !earlier || earlier.receivedAtMs < source.receivedAtMs ? source : earlier;
    sources.set(key, {...last, firstReceivedAtMs: first.firstReceivedAtMs, firstRevision: first.firstRevision});
  }
  if (sources.size > 16) fail('capacity');
  return {schema: 'activity-interval/1.0', id, continuityId: id, revision: 0, fromAtMs, toAtMs, recordedAtMs: now,
    location: {area, zoneId}, occupancy: 'occupied', posture, association, basis: 'reference',
    label: {author: 'operator', source: 'manual', activity, purpose, uncertaintyMs},
    evidence: {...selection, algorithm: 'manual-v1', sources: [...sources.values()],
      areaZones: config.areas.filter(entry => entry.area === area).map(entry => entry.zoneId),
      ...(config.areas.some(entry => entry.area === 'kitchen') ? {kitchenSelected: true as const} : {}),
      ambiguousTargets: selected.some(row => row.evidence.ambiguousTargets)}};
}
