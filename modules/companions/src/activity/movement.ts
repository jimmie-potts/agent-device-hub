import type {NamedFloorZone} from '@jimmie-potts/event-contracts/v2/families';
import type {ActivityMeasures, Interval, Period, WorkArea} from './contract.js';
import {variants} from './filter.js';
import {compatible} from './query.js';

export const pathLimitMs = 180000;
export const kitchenMs = 30000;
const minDurationMs = 45000, dwellMs = 2000, turns = 7;
type Stop = Period & {zoneId: string; role: WorkArea | undefined};
export type Vacancies = Map<string, Period[]>;
export type ReadVacancies = (period: Period, zones: ReadonlySet<string>) => Vacancies;
export type Crossing = {previous: string; kitchen?: {members: Map<string, Stop>}};
type Sample = {id: string; pointAt: number; key: string; primary: string; point?: {x: number; z: number};
  support: {workArea?: WorkArea; location: Interval['location']; evidence: Interval['evidence']}; crossing?: Crossing};
type Visit = Period & {first: Sample; last: Sample};

function separate(a: NamedFloorZone, b: NamedFloorZone): boolean {
  return a.id !== b.id && (a.end[0] <= b.start[0] || b.end[0] <= a.start[0] ||
    a.end[1] <= b.start[1] || b.end[1] <= a.start[1]);
}

/** A matched destination must follow a supported departure without an intervening break.
 * Never join separate visits by matching their slot numbers after the fact. */
export function crossing(before: Visit, after: Visit, left: NamedFloorZone, right: NamedFloorZone): Crossing | undefined {
  const a = before.last, b = after.first;
  const gap = after.fromAtMs - before.toAtMs;
  const motionMs = b.pointAt - a.pointAt;
  const {maxGapMs, jumpMeters, speedMps} = variants.robust;
  if (!a.point || !b.point || a.key !== b.key || a.primary !== b.primary || gap <= 0 || gap >= maxGapMs ||
    motionMs <= 0 || motionMs >= maxGapMs ||
    a.support.evidence.ambiguousTargets || b.support.evidence.ambiguousTargets || !separate(left, right) ||
    before.toAtMs - before.fromAtMs < dwellMs || after.fromAtMs !== after.toAtMs ||
    Math.hypot(a.point.x - b.point.x, a.point.z - b.point.z) > jumpMeters + speedMps * motionMs / 1000) return;
  const previous = before.first.id;
  if (a.support.location.area !== 'kitchen' || b.support.location.area !== 'kitchen') return {previous};
  const kitchen = before.first.crossing?.kitchen ?? {members: new Map<string, Stop>()};
  kitchen.members.set(previous, {zoneId: left.id, role: a.support.workArea, fromAtMs: before.fromAtMs, toAtMs: before.toAtMs});
  // Retain only the most recent stops needed to test continuous movement.
  if (kitchen.members.size > 64) {
    const oldest = kitchen.members.keys().next();
    if (oldest.done !== true) kitchen.members.delete(oldest.value);
  }
  return {previous, kitchen};
}

/** An edited stop breaks the path. Later complete stops can still prove a fresh transition. */
export function forgetStop(link: Crossing | undefined, id: string): void {
  const members = link?.kitchen?.members;
  if (!members || !members.has(id)) return;
  for (const key of members.keys()) {
    members.delete(key);
    if (key === id) break;
  }
}

export function opportunity(visit: Visit, now: number, readVacancies: ReadVacancies, visitId: string) {
  const entered = visit.first.crossing?.kitchen;
  const first = entered?.members.values().next().value;
  const expiresAtMs = Math.min(visit.toAtMs + variants.robust.maxGapMs, visit.fromAtMs + kitchenMs);
  if (!entered || !first || visit.toAtMs - first.fromAtMs < kitchenMs ||
    visit.toAtMs - visit.fromAtMs < dwellMs || now < visit.toAtMs || now >= expiresAtMs) return;
  const last: Stop = {zoneId: visit.last.support.location.zoneId, role: visit.last.support.workArea,
    fromAtMs: visit.fromAtMs, toAtMs: visit.toAtMs};
  const stops = [...entered.members.values(), last];
  const gaps = readVacancies({fromAtMs: first.fromAtMs, toAtMs: now}, new Set(stops.map(stop => stop.zoneId)));
  // Look for contradictions through the read, but never credit the unobserved tail as dwell.
  let fromAtMs = visit.toAtMs;
  const roles = new Set<WorkArea>();
  let end = now;
  for (const stop of stops.reverse()) {
    // A contradiction while crossing still terminates the earlier stop.
    // Check through arrival, but only its supported samples count as dwell.
    let start = stop.fromAtMs;
    for (const gap of gaps.get(stop.zoneId) ?? []) {
      if (gap.fromAtMs >= end) break;
      start = Math.max(start, gap.toAtMs);
    }
    if (stop.toAtMs - start < dwellMs) break;
    fromAtMs = start;
    end = stop.fromAtMs;
    if (stop.role !== undefined) roles.add(stop.role);
    if (start > stop.fromAtMs) break;
  }
  if (roles.size < 2 || visit.toAtMs - fromAtMs < kitchenMs) return;
  return {reason: 'kitchen-work-area-change' as const, visitId, fromAtMs, observedAtMs: visit.toAtMs, expiresAtMs};
}

export type Step = {row: Interval; previous?: string};
type Path = Period & {ids: string[]; revisions: number[]};
function qualified(row: Interval) {
  const {filter, visual, ambiguousTargets} = row.evidence;
  return row.basis === 'estimate' && filter !== undefined && !visual && !ambiguousTargets && row.toAtMs - row.fromAtMs >= dwellMs &&
    filter.links.some(link => link.sensorId === filter.primary && link.channel.startsWith('target-'));
}
function union(period: Period, spans: Period[]): number {
  let total = 0, last = period.fromAtMs;
  for (const span of spans.sort((a, b) => a.fromAtMs - b.fromAtMs)) {
    const end = Math.min(span.toAtMs, period.toAtMs);
    total += Math.max(0, end - Math.max(span.fromAtMs, last));
    last = Math.max(last, end);
  }
  return total;
}


/** A correction breaks a visit only at its actual bounds. An incoming link
 * belongs to the first fragment and an outgoing link to the last one. */
function* supportedSteps(steps: Step[], vacancies: Vacancies) {
  for (const {row, previous} of steps) {
    if (!qualified(row)) continue;
    let fromAtMs = row.fromAtMs;
    function fragment(toAtMs: number) {
      const part = {...row, fromAtMs, toAtMs};
      const step: Step = {row: part};
      if (fromAtMs === row.fromAtMs && previous !== undefined) step.previous = previous;
      return {step, outgoing: toAtMs === row.toAtMs};
    }
    for (const gap of vacancies.get(row.location.zoneId) ?? []) {
      if (gap.fromAtMs >= row.toAtMs) break;
      if (gap.toAtMs <= fromAtMs) continue;
      if (gap.fromAtMs - fromAtMs >= dwellMs) yield fragment(gap.fromAtMs);
      fromAtMs = gap.toAtMs;
    }
    if (row.toAtMs - fromAtMs >= dwellMs) yield fragment(row.toAtMs);
  }
}

export function pacing(period: Period, steps: Step[], vacancies: Vacancies): ActivityMeasures['pacing'] {
  const coverage: Period[] = [];
  const known = new Map<string, Step>();
  const paths: Path[] = [];
  for (const {step, outgoing} of supportedSteps(steps, vacancies)) {
    const {row} = step;
    const chain = [row];
    let cursor = step;
    while (chain.length < turns && cursor.previous !== undefined) {
      const prior = known.get(cursor.previous);
      if (!prior || prior.row.evidence.filter?.reason !== 'departure' ||
        !compatible(prior.row.evidence, row.evidence) || prior.row.toAtMs >= cursor.row.fromAtMs ||
        cursor.row.fromAtMs - prior.row.toAtMs >= variants.robust.maxGapMs) break;
      chain.unshift(prior.row);
      cursor = prior;
    }
    const departure = chain.at(-2);
    coverage.push({fromAtMs: departure?.toAtMs ?? row.fromAtMs, toAtMs: row.toAtMs});
    if (outgoing) known.set(row.id, step);
    const first = chain[0], second = chain[1];
    if (!first || !second || chain.length !== turns || first.location.zoneId === second.location.zoneId ||
      chain.some((item, index) => item.location.zoneId !== (index % 2 === 1 ? second : first).location.zoneId)) continue;
    const end = row.fromAtMs + dwellMs;
    const duration = end - first.fromAtMs;
    if (duration < minDurationMs || duration > pathLimitMs) continue;
    const fromAtMs = Math.max(period.fromAtMs, first.fromAtMs), toAtMs = Math.min(period.toAtMs, end);
    if (toAtMs <= fromAtMs) continue;
    paths.push({fromAtMs, toAtMs, ids: chain.map(item => item.id), revisions: chain.map(item => item.revision)});
  }
  const estimatedMs = union(period, paths), coveredMs = union(period, coverage);
  const status = estimatedMs > 0 ? 'estimated' : coveredMs > 0 ? 'no-pattern' : 'unknown';
  return {algorithm: 'alternating-path-v1', status, paths, estimatedMs, coveredMs,
    unknownMs: period.toAtMs - period.fromAtMs - coveredMs};
}
