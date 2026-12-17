import {createHash} from 'node:crypto';
import type {ErrorBody} from '@jimmie-potts/event-contracts/v2';
import type {SignalBatch} from '@jimmie-potts/event-contracts/v2/presence-data';
import {localDate} from '../local-day.js';
import {fail} from '../preferences/validation.js';
import {queryOf} from './query.js';
import {algorithm, variants, savedFilters} from './filter.js';
import type {Interval, LabeledInterval, Period, Purpose} from './contract.js';
import type {ActivityStore} from './store.js';
import {evaluate, settings, type Example} from './evaluation.js';

export type SignalRead = (windows: readonly Period[], signal: AbortSignal) => Promise<SignalBatch[] | ErrorBody>;
type Params = Readonly<Record<string, string>>;
function selection(params: Params, zone: string): Period {
  const {fromDay, untilDay, expected, destination, evidence} = params;
  if (destination !== undefined && destination !== 'local') fail('forbidden');
  if (Object.keys(params).some(key => !['fromDay', 'untilDay', 'expected', 'destination', 'evidence'].includes(key)) ||
    fromDay === undefined || untilDay === undefined || [expected, evidence].some(value => value !== undefined && !/^[a-f0-9]{64}$/.test(value))) fail('invalid-request');
  const result = queryOf({fromDay, untilDay}, zone).period ?? fail('invalid-request');
  if (localDate(result.fromAtMs, zone) !== fromDay || localDate(result.toAtMs, zone) !== untilDay) fail('invalid-request');
  if (result.toAtMs - result.fromAtMs > 32 * 86400000) fail('capacity');
  return result;
}

function inputs(store: ActivityStore, period: Period, zone: string) {
  const examples: Example[] = [];
  const split = new Map<string, Purpose>();
  const visits = new Map<string, Purpose>();
  const assign = (key: string, purpose: Purpose) => {
    const prior = split.get(key);
    if (prior !== undefined && prior !== purpose) fail('revision-conflict');
    split.set(key, purpose);
  };
  let duration = 0, count = 0, priorEnd = 0;
  const labels = store.comparisonLabels(period);
  const windows = labels.map(label => ({fromAtMs: Math.max(period.fromAtMs, label.fromAtMs),
    toAtMs: Math.min(period.toAtMs, label.toAtMs)}));
  const evidence = store.comparisonEvidence(windows);
  for (const label of labels) {
    const {fromAtMs, toAtMs, label: {purpose}} = label;
    // Partial references still reserve every selected day they touch.
    const overlap = {fromAtMs: Math.max(period.fromAtMs, fromAtMs), toAtMs: Math.min(period.toAtMs, toAtMs)};
    const firstDay = Date.parse(localDate(overlap.fromAtMs, zone));
    const lastDay = Date.parse(localDate(overlap.toAtMs - 1, zone));
    for (let day = firstDay; day <= lastDay; day += 86400000) assign('day/' + String(day), purpose);
    const rows = evidence.filter(row => row.fromAtMs < overlap.toAtMs && row.toAtMs > overlap.fromAtMs && contributes(row, label));
    count += rows.length;
    if (count > 4096) fail('capacity');
    for (const row of rows) if (row.occupancy === 'occupied') {
      assign('visit/' + row.continuityId, purpose);
      visits.set(row.continuityId, purpose);
    }
    // A clipped reference can still overlap a complete visit within this selection.
    if (fromAtMs < period.fromAtMs || toAtMs > period.toAtMs || !eligible(label)) continue;
    duration += toAtMs - fromAtMs;
    if (duration > 8 * 3600000) fail('capacity');
    if (fromAtMs < priorEnd) fail('revision-conflict');
    priorEnd = toAtMs;
    examples.push({label, rows});
  }
  const extensions = store.comparisonExtensions([...visits.keys()], period);
  if (extensions.length === 0) return examples;
  const external = store.comparisonLabels({fromAtMs: Math.min(...extensions.map(row => row.fromAtMs)),
    toAtMs: Math.max(...extensions.map(row => row.toAtMs))});
  for (const row of extensions) {
    const purpose = visits.get(row.continuityId);
    for (const label of external) {
      if (label.fromAtMs < row.toAtMs && label.toAtMs > row.fromAtMs &&
        label.label.purpose !== purpose && contributes(row, label)) fail('revision-conflict');
    }
  }
  return examples;
}

function contributes(row: Interval, label: LabeledInterval): boolean {
  const {floorId, planId, zoneRevision} = row.evidence;
  return row.location.zoneId === label.location.zoneId && row.location.area === label.location.area &&
    floorId === label.evidence.floorId && planId === label.evidence.planId && zoneRevision === label.evidence.zoneRevision;
}

function eligible(row: LabeledInterval): boolean {
  return row.location.area !== 'kitchen' && (row.label.activity === 'stationary' || row.label.activity === 'passing' ||
    row.posture === 'sitting' || row.posture === 'standing');
}

function observationsOf({label, rows}: Example) {
  const raw = rows.filter(row => row.basis !== 'estimate');
  // A filter checkpoint may rewrite its row ID, revision, source links or end reason.
  // Only the qualified cue and its actual observation window are model inputs.
  const visual = rows.filter(row => row.basis === 'estimate' && row.evidence.visual !== undefined).map(row => ({
    fromAtMs: row.fromAtMs, toAtMs: row.toAtMs, location: row.location, posture: row.posture, cue: row.evidence.visual,
  })).map(item => JSON.stringify(item)).sort();
  return {label, raw, visual};
}

/** No model state survives a read. The digest covers input order, versions and the fixed split. */
export async function compare(store: ActivityStore, params: Params, zone: string, read: SignalRead, signal: AbortSignal) {
  if (signal.aborted) fail('unavailable');
  const period = selection(params, zone), revision = store.revision();
  const examples = inputs(store, period, zone);
  const windows = examples.map(({label: {fromAtMs, toAtMs}}) => ({fromAtMs, toAtMs}));
  const signals = windows.length === 0 ? [] : await read(windows, signal);
  if (signal.aborted) fail('unavailable');
  if ('error' in signals) fail(signals.error.code);
  if (!store.examplesCurrent(revision)) fail('revision-conflict');
  if (signals.length > 8192) fail('capacity');
  const versions = new Set(examples.flatMap(example => example.rows
    .filter(row => row.basis === 'estimate').map(row => row.evidence.algorithm)));
  if (versions.size > 1) fail('revision-conflict');
  const [saved] = versions;
  const methods = {raw: 'zone-v1', rules: saved ?? null, parameters: saved !== undefined ? savedFilters.get(saved) : null,
    working: {algorithm, parameters: {...variants.robust}}, ...settings};
  // A second digest lets an operator compare changed rules against the same reports and labels.
  const observations = examples.map(observationsOf);
  const evidence = createHash('sha256').update(JSON.stringify({period, zone, observations, signals})).digest('hex');
  if (params.evidence !== undefined && params.evidence !== evidence) fail('revision-conflict');
  const fingerprint = createHash('sha256').update(JSON.stringify({period, zone, methods, examples, signals})).digest('hex');
  if (params.expected !== undefined && params.expected !== fingerprint) fail('revision-conflict');
  const results = evaluate(examples, signals);
  const decision = results.every(result => result.decision === 'insufficient-data') ? 'insufficient-data' : 'scored';
  return {schema: 'activity-comparison/1.0', period, timeZone: zone, revision, fingerprint, evidence, methods, promoted: false, decision, results};
}
