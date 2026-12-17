import type {SignalBatch} from '@jimmie-potts/event-contracts/v2/presence-data';
import type {Interval, LabeledInterval, Period} from './contract.js';
import {fail} from '../preferences/validation.js';

export const groups = ['point', 'stock', 'secondPro', 'pir', 'static', 'mmwave', 'tracking', 'speed', 'visual'] as const;
export type Group = typeof groups[number];
export type Features = Partial<Record<Group, boolean>>;
export type Slice = Period & {raw: boolean | undefined; settled: boolean | undefined; features: Features};
export type Example = {label: LabeledInterval; rows: Interval[]};
export const resolutionMs = 1000;

function features(rows: Interval[], signals: SignalBatch[], period: Period): Features {
  const sources = rows.flatMap(row => row.evidence.sources);
  const result: Features = {point: sources.some(source => source.channel.startsWith('target-')),
    stock: sources.some(source => source.channel.startsWith('zone-')), secondPro: new Set(sources.map(source => source.sensorId)).size > 1};
  const flags = new Map<Group, Set<boolean>>();
  for (const batch of signals) {
    if (batch.event !== 'readings' || batch.dropped !== 0) continue;
    const calibration = batch.calibrationRevision.status === 'known' ? batch.calibrationRevision.value : null;
    const selected = sources.filter(source => source.sensorId === batch.sensorId && source.mappingRevision === batch.mappingRevision &&
      (source.calibrationRevision === null || source.calibrationRevision === calibration));
    if (selected.length === 0) continue;
    for (const item of batch.readings) {
      if (item.status !== 'reported' || item.possiblyCached || item.receivedAtMs < period.fromAtMs || item.receivedAtMs >= period.toAtMs) continue;
      const name = item.channel;
      let key: Group, observed: boolean;
      if ((name === 'pir' || name === 'static' || name === 'mmwave' || name === 'tracking') &&
          item.unit === 'binary' && typeof item.value === 'boolean') {
        key = name; observed = item.value;
      } else if (name.endsWith('-speed') && selected.some(source => source.channel + '-speed' === name) &&
          typeof item.value === 'number' && (item.unit === 'mm/s' || item.unit === 'cm/s' || item.unit === 'm/s')) {
        key = 'speed'; observed = item.value !== 0;
      } else continue;
      const values = flags.get(key) ?? new Set<boolean>();
      values.add(observed);
      flags.set(key, values);
    }
  }
  for (const [key, values] of flags) if (values.size === 1) result[key] = values.has(true);
  return result;
}

/** Cut at evidence boundaries as well as whole seconds. Features never include label fields or elapsed label time. */
export function slices({label, rows}: Example, signals: SignalBatch[]): Slice[] {
  const {fromAtMs, toAtMs} = label;
  const bySecond = new Map<number, Set<SignalBatch>>();
  for (const batch of signals) for (const item of batch.readings) {
    if (item.receivedAtMs < fromAtMs || item.receivedAtMs >= toAtMs) continue;
    const key = Math.floor(item.receivedAtMs / resolutionMs);
    const entries = bySecond.get(key) ?? new Set<SignalBatch>();
    entries.add(batch);
    if (entries.size > 256) fail('capacity');
    bySecond.set(key, entries);
  }
  const edges = new Set([fromAtMs, toAtMs]);
  const changes = new Map<number, Interval[]>();
  for (const row of rows) {
    const {floorId, planId, zoneRevision} = row.evidence;
    if (row.location.zoneId !== label.location.zoneId || row.location.area !== label.location.area ||
        floorId !== label.evidence.floorId || planId !== label.evidence.planId || zoneRevision !== label.evidence.zoneRevision) continue;
    const start = Math.max(fromAtMs, row.fromAtMs);
    const list = changes.get(start) ?? [];
    list.push(row); changes.set(start, list);
    edges.add(start);
    edges.add(Math.min(toAtMs, row.toAtMs));
  }
  for (let at = fromAtMs - fromAtMs % resolutionMs + resolutionMs; at < toAtMs; at += resolutionMs) edges.add(at);
  const result: Slice[] = [];
  let active: Interval[] = [], start = fromAtMs;
  for (const end of [...edges].sort((a, b) => a - b)) {
    if (end === start) continue;
    active = active.filter(row => row.toAtMs > start).concat(changes.get(start) ?? []);
    if (active.length > 32) fail('capacity');
    const period = {fromAtMs: start, toAtMs: end};
    const original = active.filter(row => row.basis !== 'estimate');
    const votes = new Set(original.map(row => row.occupancy));
    const raw = votes.size === 1 ? votes.has('occupied') : undefined;
    const estimates = active.filter(row => row.basis === 'estimate');
    const settled = raw === false ? false : raw === true && estimates.some(row => !row.evidence.visual) ? true : undefined;
    // A filter checkpoint may split a scoring bin. It must not change which receipts the learner sees.
    const second = Math.floor(start / resolutionMs);
    const bin = {fromAtMs: Math.max(fromAtMs, second * resolutionMs, ...original.map(row => row.fromAtMs)),
      toAtMs: Math.min(toAtMs, (second + 1) * resolutionMs, ...original.map(row => row.toAtMs))};
    const input = raw === true ? features(original, [...(bySecond.get(second) ?? [])], bin) : {};
    const posture = new Set(estimates.filter(row => row.evidence.visual).map(row => row.posture));
    if (settled === true && posture.size === 1 && !active.some(row => row.evidence.ambiguousTargets)) input.visual = posture.has('sitting');
    result.push({...period, raw, settled, features: input});
    start = end;
  }
  return result;
}
