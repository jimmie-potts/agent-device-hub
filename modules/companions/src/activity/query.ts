import {localDate, midnight} from '../local-day.js';
import {fail, id, integer} from '../preferences/validation.js';
import {AREAS, type ActivityDocument, type Area, type Interval, type Period, type Session, type Totals} from './contract.js';

type Query = Readonly<Record<string, string>>;
export const validInstant = (value: unknown): value is number => integer(value) && value < 253_402_300_800_000;
export const validPeriod = (value: {fromAtMs: unknown; toAtMs: unknown}): boolean =>
  validInstant(value.fromAtMs) && validInstant(value.toAtMs) && value.fromAtMs < value.toAtMs;

function dateValue(day: string): number {
  const instant = Date.parse(day + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !validInstant(instant) || new Date(instant).toISOString().slice(0, 10) !== day) fail('invalid-request');
  return instant;
}

/** Both date and timestamp ranges have an exclusive upper bound. */
export function queryOf(query: Query, zone: string): {view: 'summary' | 'inspect' | 'export'; period?: Period; session?: string} {
  if (query.destination !== undefined && query.destination !== 'local') fail('forbidden');
  const {day, fromDay, untilDay, fromAtMs, toAtMs, session, view = 'summary'} = query;
  const fields = Object.keys(query).filter(key => key !== 'destination' && key !== 'view');
  if (view !== 'summary' && view !== 'inspect' && view !== 'export') fail('invalid-request');
  if (fields.length === 1 && id(session)) return {view, session};
  let period: Period;
  if (fields.length === 1 && day !== undefined) {
    const date = dateValue(day);
    const next = new Date(date + 86_400_000).toISOString().slice(0, 10);
    period = {fromAtMs: midnight(day, zone), toAtMs: midnight(next, zone)};
    if (localDate(period.fromAtMs, zone) !== day) fail('invalid-request');
  } else if (fields.length === 2 && fromDay !== undefined && untilDay !== undefined) {
    dateValue(fromDay); dateValue(untilDay);
    period = {fromAtMs: midnight(fromDay, zone), toAtMs: midnight(untilDay, zone)};
  } else if (fields.length === 2 && fromAtMs !== undefined && toAtMs !== undefined &&
    /^(0|[1-9]\d*)$/.test(fromAtMs) && /^(0|[1-9]\d*)$/.test(toAtMs)) {
    period = {fromAtMs: Number(fromAtMs), toAtMs: Number(toAtMs)};
  } else fail('invalid-request');
  if (!validPeriod(period)) fail('invalid-request');
  return {period, view};
}

const empty = (period: Period): Totals => ({presenceMs: 0, reportedPresenceMs: 0, estimatedPresenceMs: 0, sittingMs: 0, estimatedSittingMs: 0,
  ownerSittingMs: 0, assumedOwnerSittingMs: 0, unknownMs: period.toAtMs - period.fromAtMs});

/** Sweep half-open bounds once. Overlapping visits contribute each millisecond at most once. */
function measure(period: Period, rows: Interval[], areas: readonly Area[]): Totals {
  const totals = empty(period);
  const edges = rows.flatMap(row => [
    {at: Math.max(period.fromAtMs, row.fromAtMs), start: true, row},
    {at: Math.min(period.toAtMs, row.toAtMs), start: false, row},
  ]).sort((a, b) => a.at - b.at);
  const active = new Set<Interval>();
  let prior = period.fromAtMs;
  for (const {at, start, row} of edges) {
    const duration = at - prior;
    if (duration > 0 && active.size > 0) {
      const all = [...active];
      const vacant = new Set(all.filter(value => value.occupancy === 'vacant').map(value => value.location.zoneId));
      const positive = all.filter(value => value.occupancy === 'occupied');
      const occupied = positive.filter(value => !vacant.has(value.location.zoneId));
      const supported = occupied.some(value => value.basis !== 'estimate');
      if (supported || positive.length === 0 && areas.every(area => all.some(value => value.location.area === area &&
        value.basis !== 'estimate'))) totals.unknownMs -= duration;
      if (occupied.length > 0) {
        if (supported) totals.presenceMs += duration;
        else totals.estimatedPresenceMs += duration;
        if (occupied.some(value => value.basis === 'point' || value.basis === 'stock-zone' || value.basis === 'combined')) {
          totals.reportedPresenceMs += duration;
        }
        const sitting = occupied.filter(value => value.posture === 'sitting');
        if (sitting.length > 0 && !occupied.some(value => value.posture === 'standing' || value.posture === 'other')) {
          const confirmed = sitting.filter(value => value.basis !== 'estimate');
          if (confirmed.length > 0) totals.sittingMs += duration;
          else totals.estimatedSittingMs += duration;
          if (confirmed.some(value => value.association === 'confirmed-owner')) totals.ownerSittingMs += duration;
          else if (sitting.some(value => value.association === 'assumed-owner')) totals.assumedOwnerSittingMs += duration;
        }
      }
    }
    if (start) active.add(row); else active.delete(row);
    prior = at;
  }
  return totals;
}

export function compatible(a: Interval['evidence'], b: Interval['evidence']): boolean {
  return a.planId === b.planId && a.floorId === b.floorId && a.zoneRevision === b.zoneRevision &&
    a.sources.every(before => b.sources.every(after => before.sensorId !== after.sensorId ||
      before.mappingRevision === after.mappingRevision && (before.channel !== after.channel || before.calibrationRevision === after.calibrationRevision)));
}

export function visits(period: Period, rows: Interval[]): Session[] {
  const groups: {period: Period; intervals: Interval[]; first: Interval}[] = [];
  const active = new Map<string, typeof groups[number]>();
  const vacancies = rows.filter(row => row.occupancy === 'vacant');
  for (const item of rows) {
    if (item.occupancy !== 'occupied') continue;
    const prior = active.get(item.continuityId);
    const end = Math.min(item.toAtMs, period.toAtMs);
    if (prior && prior.period.toAtMs >= item.fromAtMs && prior.first.location.zoneId === item.location.zoneId &&
      prior.first.location.area === item.location.area && compatible(prior.first.evidence, item.evidence)) {
      prior.period.toAtMs = Math.max(prior.period.toAtMs, end);
      prior.intervals.push(item);
    } else {
      const value = {period: {fromAtMs: Math.max(item.fromAtMs, period.fromAtMs), toAtMs: end}, intervals: [item], first: item};
      groups.push(value);
      active.set(item.continuityId, value);
    }
  }
  return groups.map(group => ({...group.period, id: group.first.id, location: group.first.location, ids: group.intervals.map(row => row.id),
    totals: measure(group.period, group.intervals.concat(vacancies.filter(row => row.location.zoneId === group.first.location.zoneId &&
      row.toAtMs > group.period.fromAtMs && row.fromAtMs < group.period.toAtMs)), [group.first.location.area])}));
}

function severalTargets(row: Interval): boolean {
  const targets = new Set<string>();
  for (const source of row.evidence.sources) {
    if (!source.channel.startsWith('target-')) continue;
    if (targets.has(source.sensorId)) return true;
    targets.add(source.sensorId);
  }
  return false;
}

export function answer(period: Period, rows: Interval[], revision: number, timeZone: string, singleOccupant: boolean, selected?: ReadonlySet<string>): ActivityDocument {
  const intervals = rows.filter(row => (!selected || selected.has(row.id)) && row.toAtMs > period.fromAtMs && row.fromAtMs < period.toAtMs)
    .map(row => {
      if (row.association !== 'one-human' && row.association !== 'assumed-owner') return row;
      const conflicting = rows.some(other => other.occupancy === 'occupied' && other.toAtMs > row.fromAtMs &&
        other.fromAtMs < row.toAtMs && (other.association === 'other' || other.location.zoneId !== row.location.zoneId || severalTargets(other)));
      return {...row, association: singleOccupant && !conflicting ? 'assumed-owner' as const : 'one-human' as const};
    })
    .sort((a, b) => a.fromAtMs === b.fromAtMs ? a.id.localeCompare(b.id) : a.fromAtMs - b.fromAtMs);
  const byArea = Object.fromEntries(AREAS.map(area =>
    [area, measure(period, intervals.filter(row => row.location.area === area), [area])])) as Record<Area, Totals>;
  return {schema: 'activity-history/1.0', revision, timeZone, ...period, singleOccupant, intervals,
    totals: measure(period, intervals, AREAS), byArea, sessions: visits(period, intervals)};
}
