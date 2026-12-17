import type {ApartmentZonesRecord} from '@jimmie-potts/event-contracts/v2/families';
import {exact, fail, id, integer, object} from '../preferences/validation.js';
import {ACTIVITIES, cookingWait, type ActivityConfig, type Coverage, type Interval, type Label, type LabeledInterval,
  type LabelInput, type LabelView, type MapSelection, type Period, type Reference} from './contract.js';
import {bands, matches, summary, validCoverage} from './coverage.js';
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

function fields(value: Record<string, unknown>, input = false): boolean {
  return (ACTIVITIES.some(activity => value.activity === activity) || input && value.activity === 'cooking-wait') && (value.purpose === 'calibration' || value.purpose === 'evaluation') &&
    integer(value.uncertaintyMs) && value.uncertaintyMs <= 86_400_000;
}
export function validLabel(value: unknown, from: number, to: number): value is Label {
  return object(value) && exact(value, ['author', 'source', 'purpose', 'activity', 'uncertaintyMs', 'coverage', 'spans']) &&
    value.author === 'operator' && value.source === 'manual' && fields(value) && validCoverage(value, from, to);
}
export function labelInput(value: unknown): LabelInput {
  if (!object(value) || !exact(value, ['action', 'id', 'expectedRevision', 'selection', 'zoneId', 'fromAtMs', 'toAtMs', 'posture',
    'association', 'activity', 'purpose', 'uncertaintyMs']) || value.action !== 'label' || !id(value.id) || !integer(value.expectedRevision)
    || !object(value.selection) || !exact(value.selection, ['planId', 'floorId', 'zoneRevision']) ||
    !id(value.selection.planId) || !id(value.selection.floorId) || !integer(value.selection.zoneRevision) || !id(value.zoneId) ||
    !validPeriod({fromAtMs: value.fromAtMs, toAtMs: value.toAtMs}) || !fields(value, true) ||
    !['standing', 'sitting', 'other', 'unknown'].some(name => name === value.posture) ||
    !['confirmed-owner', 'other', 'anonymous', 'one-human'].some(name => name === value.association)) fail('invalid-request');
  return value as LabelInput;
}

export function coverage(period: Period, zoneId: string, selection: MapSelection, rows: Interval[]): Coverage {
  const evidence = rows.filter(row => matches(row, zoneId, selection));
  return {schema: 'activity-coverage/1.0', zoneId, selection, fromAtMs: period.fromAtMs, toAtMs: period.toAtMs,
    ...summary(bands(period, evidence))};
}

export function reference(input: LabelInput, now: number, config: ActivityConfig, map: ApartmentZonesRecord, rows: Interval[]): LabeledInterval {
  const {fromAtMs, toAtMs, id, zoneId, selection, association, posture, activity, purpose, uncertaintyMs} = input;
  if (toAtMs > now) fail('invalid-request');
  if (selection.planId !== map.planId || selection.floorId !== map.floorId || selection.zoneRevision !== map.revision) fail('revision-conflict');
  const location = config.areas.find(entry => entry.zoneId === zoneId);
  if (!location || !map.zones.some(zone => zone.id === zoneId)) fail('revision-conflict');
  const {area} = location;
  const selected = rows.filter(row => matches(row, zoneId, selection));
  const spans = bands(input, selected);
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
    label: {author: 'operator', source: 'manual', activity: activity === 'cooking-wait' ? 'waiting' : activity, purpose, uncertaintyMs, spans, coverage: summary(spans)},
    evidence: {...selection, algorithm: activity === 'cooking-wait' ? cookingWait : 'manual-v1', sources: [...sources.values()],
      areaZones: config.areas.filter(entry => entry.area === area).map(entry => entry.zoneId),
      ...(config.areas.some(entry => entry.area === 'kitchen') ? {kitchenSelected: true as const} : {}),
      ambiguousTargets: selected.some(row => row.evidence.ambiguousTargets)}};
}
