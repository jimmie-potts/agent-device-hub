import type {NamedFloorZone} from '@jimmie-potts/event-contracts/v2/families';
import type {ActivityMeasures, Interval, Period, WorkArea} from './contract.js';
import {variants} from './filter.js';
import {compatible} from './query.js';

export const pathLimitMs = 180000;
const minDurationMs = 45000, dwellMs = 2000, turns = 7, kitchenMs = 30000;
export type Crossing = {previous: string; kitchen?: {id: string; fromAtMs: number; members: Set<string>; initial: WorkArea | undefined; changed: boolean; invalidated: boolean}};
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
  const kitchen = before.first.crossing?.kitchen ??
    {id: previous, fromAtMs: before.fromAtMs, members: new Set<string>(), initial: a.support.workArea, invalidated: false, changed: false};
  kitchen.initial ??= b.support.workArea;
  if (b.support.workArea !== undefined && kitchen.initial !== b.support.workArea) kitchen.changed = true;
  if (kitchen.members.size >= 64) kitchen.invalidated = true;
  else kitchen.members.add(previous);
  return {previous, kitchen};
}

export function opportunity(visit: Visit, now: number) {
  const entered = visit.first.crossing?.kitchen;
  const expiresAtMs = Math.min(visit.toAtMs + variants.robust.maxGapMs, visit.fromAtMs + kitchenMs);
  if (entered?.changed !== true || entered.invalidated || visit.toAtMs - entered.fromAtMs < kitchenMs || visit.toAtMs - visit.fromAtMs < dwellMs ||
    now < visit.toAtMs || now >= expiresAtMs) return;
  return {reason: 'kitchen-work-area-change' as const, visitId: entered.id, fromAtMs: entered.fromAtMs,
    observedAtMs: visit.toAtMs, expiresAtMs};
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

export function pacing(period: Period, steps: Step[], context: Interval[]): ActivityMeasures['pacing'] {
  const coverage: Period[] = [];
  const vacancies = new Map<string, Period[]>();
  for (const row of context) if (row.occupancy === 'vacant') {
    const key = row.location.zoneId;
    const breaks = vacancies.get(key) ?? [];
    const last = breaks.at(-1);
    if (last && last.toAtMs >= row.fromAtMs) last.toAtMs = Math.max(last.toAtMs, row.toAtMs);
    else breaks.push({fromAtMs: row.fromAtMs, toAtMs: row.toAtMs});
    vacancies.set(key, breaks);
  }
  const known = new Map<string, Step>();
  const paths: Path[] = [];
  for (const step of steps) {
    const {row} = step;
    if (!qualified(row)) continue;
    // A corrected vacancy anywhere in the supporting step invalidates
    // both adjacent links, including the part outside this day's view.
    const gaps = vacancies.get(row.location.zoneId);
    if (gaps?.some(gap => gap.toAtMs > row.fromAtMs && gap.fromAtMs < row.toAtMs) === true) continue;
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
    known.set(row.id, step);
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
