import {activityOf, type ActivityMeasures, type MeasuredSpan as Span, type Interval, type LabeledInterval, type Period} from './contract.js';
import {areaTotals} from './query.js';
import {pacing, type Step} from './movement.js';
import {fail} from '../preferences/validation.js';

type Visit = ActivityMeasures['kitchen']['visits'][number];
type Session = ActivityMeasures['cooking']['sessions'][number];
type Label = LabeledInterval;
type Edge = {at: number; row: Interval; start: boolean};
const precise = (row: Interval): row is Label => row.label?.purpose === 'calibration' && row.label.uncertaintyMs === 0;
const explicitWork = ({label}: Label) => label.activity === 'preparing' || label.activity === 'cooking';
const other = ({label}: Label) => ['cleaning', 'passing', 'visiting'].includes(label.activity);
const owner = ({association}: Interval) => association === 'confirmed-owner';
const length = (span: Period) => span.toAtMs - span.fromAtMs;

function edges(period: Period, rows: Interval[]) {
  const result: Edge[] = [];
  for (const row of rows) {
    if (row.label?.purpose === 'evaluation' || row.toAtMs <= period.fromAtMs || row.fromAtMs >= period.toAtMs) continue;
    result.push({row, at: Math.max(period.fromAtMs, row.fromAtMs), start: true},
      {row, at: Math.min(period.toAtMs, row.toAtMs), start: false});
  }
  return result.sort((a, b) => a.at - b.at);
}

function extend<T extends Span>(spans: T[], from: number, to: number, items: Interval[], create: () => T): T {
  let span = spans.at(-1);
  if (!span || span.toAtMs !== from) {
    span = create();
    spans.push(span);
  }
  span.toAtMs = to;
  for (const {id} of items) if (!span.ids.includes(id)) span.ids.push(id);
  return span;
}

function kitchenSegment(all: Interval[]) {
  const rows = all.filter(row => row.location.area === 'kitchen' && row.basis !== 'estimate' && (!row.label || precise(row)));
  const empty = rows.filter(row => row.occupancy === 'vacant');
  const vacant = new Set(empty.map(row => row.location.zoneId));
  const occupied = rows.filter(row => row.occupancy === 'occupied');
  const present = occupied.filter(row => !vacant.has(row.location.zoneId));
  const reported = present.some(row => row.basis === 'point' || row.basis === 'stock-zone' || row.basis === 'combined');
  const conflict = occupied.length > present.length;
  const clear = occupied.length === 0 && empty.length > 0 && empty.every(row => row.evidence.areaZones.every(id => vacant.has(id)));
  return {present, reported, conflict, clear};
}

/** Task support and room coverage are independent. A wait can be confirmed from another room. */
function tasks(all: Interval[]) {
  const labels = all.filter(precise);
  const negatives = labels.filter(other);
  const work = labels.filter(explicitWork);
  const waits = labels.filter(row => activityOf(row) === 'cooking-wait');
  // The same cook cannot be both passing through and doing hands-on work. Another
  // person's task and an explicitly confirmed simmer can continue independently.
  const conflict = work.some(owner) && negatives.some(owner);
  const supported = conflict ? work.filter(row => !owner(row)) : work;
  return {supported, waits, conflict, excluded: !conflict && negatives.some(row => row.location.area === 'kitchen')};
}

export function measurements(period: Period, rows: Interval[], steps: Step[], revision: number, timeZone: string): ActivityMeasures {
  const kitchen = {presenceMs: 0, reportedMs: 0, vacantMs: 0, conflictingMs: 0, unknownMs: length(period), visits: [] as Visit[]};
  const cooking = {activeMs: 0, elapsedMs: 0, ownerActiveMs: 0, ownerElapsedMs: 0, conflictingMs: 0,
    unknownMs: length(period), sessions: [] as Session[]};
  const active = new Set<Interval>();
  let prior = period.fromAtMs;
  for (const {at, row, start} of edges(period, rows)) {
    if (at > prior && active.size > 0) {
      if (active.size > 64) fail('capacity');
      const all = [...active], ms = at - prior;
      const {present, reported, clear, conflict} = kitchenSegment(all);
      if (reported) kitchen.reportedMs += ms;
      if (clear) kitchen.vacantMs += ms;
      if (conflict) kitchen.conflictingMs += ms;
      if (clear || present.length > 0) kitchen.unknownMs -= ms;
      if (present.length > 0) {
        kitchen.presenceMs += ms;
        const visit = extend(kitchen.visits, prior, at, present, () => ({
          fromAtMs: prior, toAtMs: at, ids: [], kind: 'short-visit' as const}));
        if (length(visit) >= 30000) visit.kind = 'lingering';
        else if (present.some(item => item.label?.activity === 'passing')) visit.kind = 'passing';
      }
      const task = tasks(all);
      if (task.conflict) cooking.conflictingMs += ms;
      const work = task.supported;
      const supported = work.concat(task.waits);
      if (supported.length > 0 || task.excluded) cooking.unknownMs -= ms;
      if (supported.length > 0) {
        const session = extend(cooking.sessions, prior, at, supported, () => ({
          fromAtMs: prior, toAtMs: at, ids: [], activeMs: 0, waitMs: 0}));
        cooking.elapsedMs += ms;
        if (supported.some(owner)) cooking.ownerElapsedMs += ms;
        if (work.length > 0) {
          session.activeMs += ms;
          cooking.activeMs += ms;
          if (work.some(owner)) cooking.ownerActiveMs += ms;
        } else session.waitMs += ms;
      }
    }
    if (start) active.add(row); else active.delete(row);
    prior = at;
  }
  const inputs = rows.filter(row => row.label?.purpose !== 'evaluation').map(row => ({
    id: row.id, revision: row.revision, basis: row.basis, association: row.association,
    ...(row.label ? {activity: activityOf(row as Label), uncertaintyMs: row.label.uncertaintyMs} : {})}));
  const {couch, desk, floor} = areaTotals(period, rows);
  return {schema: 'activity-measures/1.0' as const, ...period, timeZone, revision, inputs, kitchen, places: {couch, desk, floor},
    cooking: {...cooking, status: cooking.elapsedMs > 0 ? 'supported' : cooking.unknownMs > 0 ? 'unknown' : 'excluded'},
    pacing: pacing(period, steps)};
}
