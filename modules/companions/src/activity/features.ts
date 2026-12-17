import type {SignalBatch} from '@jimmie-potts/event-contracts/v2/presence-data';
import type {Interval, LabeledInterval, Period} from './contract.js';
import {fail} from '../preferences/validation.js';

export const groups = ['point', 'stock', 'secondPro', 'pir', 'static', 'mmwave', 'tracking', 'speed', 'angle', 'resolution', 'distance', 'visual'] as const;
export type Group = typeof groups[number];
export type Features = Partial<Record<Group, boolean>>;
export type Slice = Period & {raw: boolean | undefined; settled: boolean | undefined; features: Features};
export type Example = {label: LabeledInterval; rows: Interval[]; visualConflicts?: Period[]};
export const resolutionMs = 1000;
export const sourceGroups = ['point', 'stock', 'secondPro'] as const;
type SourceGroup = typeof sourceGroups[number];

/** Rebuild the source set before finding coverage boundaries and matching receipts.
 * Keep one fixed Pro across every example, including times when only its peer reports. */
export function reduced(example: Example, group: SourceGroup, firstPro: string | undefined): Example {
  const rows: Interval[] = [];
  const last = new Map<string, Interval>();
  const visualConflicts: Period[] = [];
  for (const row of [...example.rows].sort((a, b) => a.fromAtMs - b.fromAtMs)) {
    if (row.basis === 'estimate') {
      if (row.evidence.visual) rows.push(row);
      continue;
    }
    if (row.evidence.ambiguousTargets) visualConflicts.push({fromAtMs: row.fromAtMs, toAtMs: row.toAtMs});
    const sources = row.evidence.sources.filter(source => group === 'secondPro' ? source.sensorId === firstPro :
      !source.channel.startsWith(group === 'point' ? 'target-' : 'zone-'));
    if (sources.length === 0) continue;
    // Removing a peer can turn a change in support into a continuous band.
    // Never join across a true gap, different track, mapping or visit.
    const identity = sources.map(source => JSON.stringify([source.sensorId, source.channel,
      source.mappingRevision, source.calibrationRevision])).sort();
    const key = JSON.stringify([row.continuityId, row.occupancy, identity]);
    const prior = last.get(key);
    if (prior && prior.toAtMs === row.fromAtMs) prior.toAtMs = row.toAtMs;
    else {
      const selected = {...row, evidence: {...row.evidence, sources}};
      rows.push(selected);
      last.set(key, selected);
    }
  }
  return {label: example.label, rows, visualConflicts};
}

function features(rows: Interval[], signals: SignalBatch[], period: Period): Features {
  const sources = rows.flatMap(row => row.evidence.sources);
  const result: Features = {};
  if (sources.some(source => source.channel.startsWith('target-'))) result.point = true;
  if (sources.some(source => source.channel.startsWith('zone-'))) result.stock = true;
  if (new Set(sources.map(source => source.sensorId)).size > 1) result.secondPro = true;
  const flags = new Map<Group, Set<boolean>>();
  const details = new Map<string, {key: Group; values: Map<number, number>}>();
  const vote = (group: Group, value: boolean) => {
    const values = flags.get(group) ?? new Set<boolean>();
    values.add(value);
    flags.set(group, values);
  };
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
      } else {
        // Changes need two distinct receipts in the same second, view, slot,
        // run, connection and unit. A missing channel gives no false vote.
        const field = name.slice(name.lastIndexOf('-') + 1);
        if ((field !== 'distance' && field !== 'resolution' && field !== 'angle') || typeof item.value !== 'number' ||
          !selected.some(source => source.channel + '-' + field === name)) continue;
        if (field === 'angle' ? !['°', 'deg'].includes(item.unit) : !['mm', 'cm', 'm'].includes(item.unit) || item.value < 0) continue;
        const id = JSON.stringify([batch.sensorId, batch.runId, batch.connection, batch.mappingRevision, calibration, name, item.unit]);
        const entry = details.get(id) ?? {key: field, values: new Map<number, number>()};
        const previous = entry.values.get(item.receivedAtMs);
        entry.values.set(item.receivedAtMs, previous === undefined || previous === item.value ? item.value : Number.NaN);
        details.set(id, entry);
        continue;
      }
      vote(key, observed);
    }
  }
  for (const {key, values} of details.values()) {
    const observed = new Set(values.values());
    if (values.size >= 2 && !observed.has(Number.NaN)) vote(key, observed.size > 1);
  }
  for (const [key, values] of flags) if (values.size === 1) result[key] = values.has(true);
  return result;
}

/** Cut at evidence boundaries as well as whole seconds. Features never include label fields or elapsed label time. */
export function slices({label, rows, visualConflicts}: Example, signals: SignalBatch[]): Slice[] {
  const {fromAtMs, toAtMs} = label;
  const sensors = new Set(rows.filter(row => row.basis !== 'estimate').flatMap(row => row.evidence.sources.map(source => source.sensorId)));
  const bySecond = new Map<number, Set<SignalBatch>>();
  for (const batch of signals) if (sensors.has(batch.sensorId)) for (const item of batch.readings) {
    if (item.receivedAtMs < fromAtMs || item.receivedAtMs >= toAtMs) continue;
    const key = Math.floor(item.receivedAtMs / resolutionMs);
    const entries = bySecond.get(key) ?? new Set<SignalBatch>();
    entries.add(batch);
    if (entries.size > 256) fail('capacity');
    bySecond.set(key, entries);
  }
  const edges = new Set([fromAtMs, toAtMs]);
  const rawEdges = new Set([fromAtMs, toAtMs]);
  // Ambiguity still blocks posture at its exact boundaries, but cannot split
  // two readings of a retained anonymous track in the same second.
  for (const conflict of visualConflicts ?? []) {
    edges.add(Math.max(fromAtMs, conflict.fromAtMs));
    edges.add(Math.min(toAtMs, conflict.toAtMs));
  }
  const changes = new Map<number, Interval[]>();
  for (const row of rows) {
    const start = Math.max(fromAtMs, row.fromAtMs);
    const list = changes.get(start) ?? [];
    list.push(row); changes.set(start, list);
    edges.add(start);
    const end = Math.min(toAtMs, row.toAtMs);
    edges.add(end);
    if (row.basis !== 'estimate') {rawEdges.add(start); rawEdges.add(end);}
  }
  for (let at = fromAtMs - fromAtMs % resolutionMs + resolutionMs; at < toAtMs; at += resolutionMs) edges.add(at);
  const boundaries = [...rawEdges].sort((a, b) => a - b);
  let segment = 0;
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
    const settled = estimates.some(row => !row.evidence.visual) ? true : raw === false ? false : undefined;
    // A filter checkpoint may split a scoring bin. It must not change which receipts the learner sees.
    const second = Math.floor(start / resolutionMs);
    // Even an interval that has just ended can separate this slice from a conflicting receipt.
    while ((boundaries[segment + 1] ?? Infinity) <= start) segment++;
    const bin = {fromAtMs: Math.max(boundaries[segment] ?? start, second * resolutionMs),
      toAtMs: Math.min(boundaries[segment + 1] ?? end, (second + 1) * resolutionMs)};
    const input = raw === true ? features(original, [...(bySecond.get(second) ?? [])], bin) : {};
    const posture = new Set(estimates.filter(row => row.evidence.visual).map(row => row.posture));
    if (posture.size === 1) {
      const ambiguous = visualConflicts ? visualConflicts.some(conflict => conflict.fromAtMs < end && conflict.toAtMs > start) :
        original.some(row => row.evidence.ambiguousTargets);
      if (!ambiguous) input.visual = posture.has('sitting');
    }
    result.push({...period, raw, settled, features: input});
    start = end;
  }
  return result;
}
