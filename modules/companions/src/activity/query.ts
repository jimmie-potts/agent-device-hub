import {summary} from './coverage.js';
import {localDate, midnight} from '../local-day.js';
import {fail, id, integer} from '../preferences/validation.js';
import {AREAS, BASE_AREAS, type ActivityDocument, type Area, type Interval, type Period, type Session, type Totals} from './contract.js';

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

export const emptyTotals = (period: Period): Totals => ({presenceMs: 0, reportedPresenceMs: 0, estimatedPresenceMs: 0, sittingMs: 0, estimatedSittingMs: 0,
  ownerSittingMs: 0, assumedOwnerSittingMs: 0, unknownMs: period.toAtMs - period.fromAtMs});

export function clipped(row: Interval, period: Period): Interval {
  const fromAtMs = Math.max(period.fromAtMs, row.fromAtMs), toAtMs = Math.min(period.toAtMs, row.toAtMs);
  if (!row.label || fromAtMs === row.fromAtMs && toAtMs === row.toAtMs) return {...row, fromAtMs, toAtMs};
  const spans = row.label.spans.filter(span => span.toAtMs > fromAtMs && span.fromAtMs < toAtMs)
    .map(span => ({kind: span.kind, fromAtMs: Math.max(fromAtMs, span.fromAtMs), toAtMs: Math.min(toAtMs, span.toAtMs)}));
  return {...row, fromAtMs, toAtMs, label: {...row.label, spans, coverage: summary(spans)}};
}

function fullyVacant(rows: Interval[], area: Area): boolean {
  const reports = rows.filter(row => row.location.area === area && row.basis !== 'estimate' && row.occupancy === 'vacant');
  const covered = new Set(reports.map(row => row.location.zoneId));
  return reports.length > 0 && reports.every(row => row.evidence.areaZones.every(id => covered.has(id)));
}

export function countSegment(totals: Totals, all: Interval[], duration: number, areas: readonly Area[] | undefined,
  selected?: ReadonlySet<string>): void {
  const vacant = new Set(all.filter(value => value.occupancy === 'vacant').map(value => value.location.zoneId));
  const included = selected ? all.filter(value => selected.has(value.id)) : all;
  const positive = included.filter(value => value.occupancy === 'occupied');
  const occupied = positive.filter(value => !vacant.has(value.location.zoneId));
  const supported = occupied.some(value => value.basis !== 'estimate');
  const required = areas ?? (all.some(value => value.location.area === 'kitchen' || value.evidence.kitchenSelected === true) ? AREAS : BASE_AREAS);
  if (supported || positive.length === 0 && required.every(area => fullyVacant(included, area))) totals.unknownMs -= duration;
  if (occupied.length > 0) {
    if (supported) totals.presenceMs += duration;
    else totals.estimatedPresenceMs += duration;
    if (occupied.some(value => value.basis === 'point' || value.basis === 'stock-zone' || value.basis === 'combined')) {
      totals.reportedPresenceMs += duration;
    }
    const incompatible = new Set(all.filter(value => value.posture === 'standing' || value.posture === 'other')
      .map(value => value.location.zoneId));
    const sitting = occupied.filter(value => value.posture === 'sitting' && !incompatible.has(value.location.zoneId));
    if (sitting.length > 0) {
      const confirmed = sitting.filter(value => value.basis !== 'estimate');
      if (confirmed.length > 0) totals.sittingMs += duration;
      else totals.estimatedSittingMs += duration;
      if (confirmed.some(value => value.association === 'confirmed-owner')) totals.ownerSittingMs += duration;
      else if (sitting.some(value => value.association === 'assumed-owner')) totals.assumedOwnerSittingMs += duration;
    }
  }
}

/** Other visits may contradict a session. Only the selected intervals contribute time to it. */
function measure(period: Period, rows: Interval[], areas: readonly Area[] | undefined, selected?: ReadonlySet<string>): Totals {
  const totals = emptyTotals(period);
  // A rough reference remains useful for review, but cannot prove an exact duration.
  const edges = rows.filter(row => !row.label || row.label.uncertaintyMs === 0).flatMap(row => [
    {at: Math.max(period.fromAtMs, row.fromAtMs), start: true, row},
    {at: Math.min(period.toAtMs, row.toAtMs), start: false, row},
  ]).sort((a, b) => a.at - b.at);
  const active = new Set<Interval>();
  let prior = period.fromAtMs;
  for (const {at, start, row} of edges) {
    const duration = at - prior;
    if (duration > 0 && active.size > 0) {
      countSegment(totals, [...active], duration, areas, selected);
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

export function visits(period: Period, rows: Interval[], context = rows): Session[] {
  const groups: {period: Period; intervals: Interval[]; first: Interval}[] = [];
  const active = new Map<string, typeof groups[number]>();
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
  return groups.map(group => {
    const {location, id} = group.first, ids = group.intervals.map(row => row.id);
    const relevant = context.filter(row => row.location.zoneId === location.zoneId &&
      row.toAtMs > group.period.fromAtMs && row.fromAtMs < group.period.toAtMs);
    return {...group.period, id, location, ids, totals: measure(group.period, relevant, [location.area], new Set(ids))};
  });
}

/** An asserted one-human window is disqualified by another active slot, even across separate rows. */
function ambiguous(row: Interval, rows: Interval[]): boolean {
  const targets = new Map<string, string>();
  for (const other of rows) {
    if (other.occupancy !== 'occupied' || other.toAtMs <= row.fromAtMs || other.fromAtMs >= row.toAtMs) continue;
    if (other.association === 'other' || other.location.zoneId !== row.location.zoneId || other.evidence.ambiguousTargets) return true;
    for (const source of other.evidence.sources) {
      if (!source.channel.startsWith('target-')) continue;
      const existing = targets.get(source.sensorId);
      if (existing !== undefined && existing !== source.channel) return true;
      targets.set(source.sensorId, source.channel);
    }
  }
  return false;
}

export function currentContext(period: Period, rows: Interval[], singleOccupant: boolean, attribution = rows): Interval[] {
  return rows.filter(row => row.toAtMs > period.fromAtMs && row.fromAtMs < period.toAtMs)
    .map(row => {
      const item = clipped(row, period);
      if (row.association === 'one-human' || row.association === 'assumed-owner') {
        item.association = singleOccupant && !ambiguous(row, attribution) ? 'assumed-owner' : 'one-human';
      }
      return item;
    })
    .sort((a, b) => a.fromAtMs === b.fromAtMs ? a.id.localeCompare(b.id) : a.fromAtMs - b.fromAtMs);
}

function areaTotals(period: Period, context: Interval[], selected?: ReadonlySet<string>) {
  return Object.fromEntries(AREAS.map(area =>
    [area, measure(period, context.filter(row => row.location.area === area), [area], selected)])) as Record<Area, Totals>;
}

export function answer(period: Period, rows: Interval[], revision: number, timeZone: string, singleOccupant: boolean,
  selected?: ReadonlySet<string>, attribution = rows): ActivityDocument {
  const context = currentContext(period, rows, singleOccupant, attribution);
  const intervals = selected ? context.filter(row => selected.has(row.id)) : context;
  const byArea = areaTotals(period, context, selected);
  return {schema: 'activity-history/1.0', revision, timeZone, ...period, singleOccupant, intervals,
    totals: measure(period, context, undefined, selected), byArea, sessions: visits(period, intervals, context)};
}
