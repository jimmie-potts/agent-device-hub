import type {Band, CoverageTotals, Interval, MapSelection, Period} from './contract.js';
import {exact, integer, object} from '../preferences/validation.js';

export function matches(row: Interval, zoneId: string, selection: MapSelection): boolean {
  const {planId, floorId, zoneRevision} = row.evidence;
  return row.location.zoneId === zoneId && planId === selection.planId && floorId === selection.floorId &&
    zoneRevision === selection.zoneRevision && (row.basis === 'point' || row.basis === 'combined' || row.basis === 'stock-zone');
}
const empty = (): CoverageTotals => ({reportedMs: 0, vacantMs: 0, conflictingMs: 0, missingMs: 0});

/** Partition the original observation once. The last receipt alone cannot describe a gap between reports. */
export function bands(period: Period, evidence: Interval[]): Band[] {
  const {fromAtMs, toAtMs} = period;
  const edges = evidence.filter(row => row.fromAtMs < toAtMs && row.toAtMs > fromAtMs)
    .flatMap(row => [{at: Math.max(fromAtMs, row.fromAtMs), occupancy: row.occupancy, delta: 1},
      {at: Math.min(toAtMs, row.toAtMs), occupancy: row.occupancy, delta: -1}]).sort((a, b) => a.at - b.at);
  const counts = {occupied: 0, vacant: 0}, result: Band[] = [];
  const append = (until: number) => {
    const last = result.at(-1), from = last?.toAtMs ?? fromAtMs;
    if (until <= from) return;
    const kind = counts.occupied > 0 ? counts.vacant > 0 ? 'conflictingMs' : 'reportedMs' : counts.vacant > 0 ? 'vacantMs' : 'missingMs';
    if (last?.kind === kind) last.toAtMs = until; else result.push({kind, fromAtMs: from, toAtMs: until});
  };
  for (const {at, occupancy, delta} of edges) {append(at); counts[occupancy] += delta;}
  append(toAtMs);
  return result;
}

export function summary(parts: Band[]): CoverageTotals {
  const totals = empty();
  for (const part of parts) totals[part.kind] += part.toAtMs - part.fromAtMs;
  return totals;
}

export function validCoverage(value: Record<string, unknown>, from: number, to: number): boolean {
  const {coverage, spans} = value;
  const totals = empty();
  if (!Array.isArray(spans) || spans.length === 0 || spans.length > 8193 ||
    !object(coverage) || !exact(coverage, Object.keys(totals))) return false;
  let prior = from;
  for (const span of spans) {
    if (!object(span) || !exact(span, ['fromAtMs', 'toAtMs', 'kind']) || span.fromAtMs !== prior ||
      !integer(span.toAtMs) || span.toAtMs <= prior || span.toAtMs > to ||
      typeof span.kind !== 'string' || !Object.hasOwn(totals, span.kind)) return false;
    totals[span.kind as keyof CoverageTotals] += span.toAtMs - prior;
    prior = span.toAtMs;
  }
  return prior === to && Object.entries(totals).every(([key, amount]) => coverage[key] === amount);
}
