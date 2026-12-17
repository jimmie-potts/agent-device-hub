import {randomUUID} from 'node:crypto';
import type {ApartmentZonesRecord, NamedFloorZone} from '@jimmie-potts/event-contracts/v2/families';
import {PAIR_DISTANCE_M, PAIR_SPREAD_MS, POSITION_LIFETIME_MS, type PresenceObservation, type SignalBatch} from '@jimmie-potts/event-contracts/v2/presence-data';
import type {Ending, Interval, Link} from './contract.js';
import {algorithm, variants, ZoneFilter, type Transition} from './filter.js';
import type {StockBinding, Support} from './observations.js';
import {SignalIndex, type Match} from './signals.js';

type Point = {x: number; z: number};
type Frame = {id: string; key: string; support: Support; links: Link[]; primary: string; point?: Point};
type Sample = {at: number; latest: number; frame: Frame};
class Gate extends ZoneFilter<Frame> {
  readonly waiting: Sample[] = [];
  get lastAt(): number | undefined {return this.waiting.at(-1)?.at ?? this.pending?.toAtMs;}
  get deadline(): number | undefined {
    const at = this.lastAt;
    return at === undefined ? undefined : at + this.options.maxGapMs;
  }
}
type Cue = {camera: 'pc' | 'reachy'; candidate: string; sampledAtMs: number; receivedAtMs: number; expiresAtMs: number; hint: string};
export type PostureEvidence = {activity(): Cue | undefined};

function primary(zone: NamedFloorZone, matches: Match[]): Match | undefined {
  const points = matches.filter(item => item.point);
  if (points.length > 2) return;
  const [a, b] = points;
  if (a?.point && b?.point && (a.link.sensorId === b.link.sensorId ||
    Math.hypot(a.point.x - b.point.x, a.point.z - b.point.z) > PAIR_DISTANCE_M)) return;
  const pool = points.length > 0 ? points : matches;
  return pool.find(item => item.link.sensorId === zone.preferredSensorId) ?? pool[0];
}

function record(span: Transition<Frame>, now: number): Interval {
  const {first, last, fromAtMs, toAtMs, reason} = span;
  const {location, evidence} = last.support;
  const sources = evidence.sources.map((source, index) => {
    const initial = first.support.evidence.sources[index];
    return {...source, firstRevision: initial?.revision ?? source.revision,
      firstReceivedAtMs: initial?.receivedAtMs ?? source.receivedAtMs};
  });
  const links = last.links.map((link, index) => ({...link, firstSequence: first.links[index]?.firstSequence ?? link.firstSequence}));
  return {id: first.id, continuityId: first.id, revision: 0, schema: 'activity-interval/1.0', fromAtMs, toAtMs, recordedAtMs: now,
    location, occupancy: 'occupied', posture: 'unknown', association: 'anonymous', basis: 'estimate',
    evidence: {...evidence, algorithm, sources, filter: {primary: last.primary, links, parameters: variants.robust, reason}}};
}

/** Bounded live state only. Raw state and individual receipts must agree before a location can advance. */
export class ZoneEstimates {
  readonly #signals = new SignalIndex();
  readonly #gates = new Map<string, Gate>();
  readonly #cues = new Map<string, {evidence: PostureEvidence; admitted: Cue}>();
  readonly #earliestStart = new Map<string, number>();
  constructor(private readonly save: (row: Interval) => void) {}
  // A contradictory projection can remove all support before its independent
  // receipt arrives. Retain the last verified room bindings across that gap.
  readonly #mapped = new Map<string, StockBinding[]>();
  #release(gate: Gate, now: number, final = false): void {
    const id = gate.zone.id;
    const bindings = this.#mapped.get(id) ?? [];
    const {at, resumeAt} = this.#signals.vacancy(bindings);
    const earliest = this.#earliestStart.get(id) ?? 0;
    const through = Math.min(...bindings.map(binding => this.#signals.through(binding.sensorId)));
    // Separate Pro streams can be published in either order. Hold new points
    // until their mapped peer catches up, or the finite observation window ends.
    const ready = final ? Infinity : Math.max(through, now - POSITION_LIFETIME_MS);
    const accept = (sample: Sample) => {
      const {frame} = sample;
      if (gate.pending && frame.key !== gate.pending.last.key) gate.end('revision');
      frame.id = gate.pending?.first.id ?? frame.id;
      gate.observe(sample.at, frame.point, frame, sample.latest);
    };
    while (gate.waiting[0] && gate.waiting[0].at < at && gate.waiting[0].at <= ready) {
      const sample = gate.waiting.shift();
      if (sample && sample.at >= earliest) accept(sample);
    }
    if (at >= earliest) {
      gate.end('source');
      this.#cues.delete(id);
    }
    if (at >= 0) this.#earliestStart.set(id, Math.max(earliest, at + 1, Math.min(resumeAt, through, now)));
    while (gate.waiting[0] && gate.waiting[0].at <= ready) {
      const sample = gate.waiting.shift();
      if (sample && sample.at >= Math.max(earliest, resumeAt)) accept(sample);
    }
    this.#drain(gate, now);
  }
  receive(batch: SignalBatch, now: number): boolean {
    const change = this.#signals.receive(batch, now);
    if (change === 'ignored') return false;
    for (const [id, bindings] of this.#mapped) {
      if (this.#gates.has(id)) continue;
      const {at, resumeAt} = this.#signals.vacancy(bindings);
      if (at >= 0) this.#earliestStart.set(id, Math.max(this.#earliestStart.get(id) ?? 0, at + 1,
        Math.min(resumeAt, ...bindings.map(binding => this.#signals.through(binding.sensorId)))));
    }
    for (const gate of this.#gates.values()) {
      this.#release(gate, now);
      const queued = gate.waiting.at(-1);
      const latest = queued?.frame ?? gate.pending?.last;
      if (!latest) continue;
      const {links, point} = latest;
      if (point && this.#signals.contested(links, gate.lastAt ?? now)) this.#close(gate, 'conflict', now);
      else if (links.some(link => link.sensorId === batch.sensorId && this.#signals.interrupted(link.channel))) {
        this.#close(gate, 'source', now);
      }
    }
    return true;
  }
  candidate(zoneId: string): string | undefined {
    const visit = this.#gates.get(zoneId)?.pending;
    if (visit?.last.point && !visit.last.support.evidence.ambiguousTargets &&
      visit.toAtMs - visit.fromAtMs >= variants.robust.settleMs) return visit.first.id;
    return;
  }
  posture(zoneId: string, evidence: PostureEvidence, now: number): boolean {
    const cue = evidence.activity();
    const gate = this.#gates.get(zoneId);
    if (!cue || !gate?.pending || now >= (gate.deadline ?? 0) || cue.sampledAtMs < gate.pending.fromAtMs ||
      cue.candidate !== this.candidate(zoneId) || (cue.hint !== 'sitting' && cue.hint !== 'standing') ||
      ![cue.sampledAtMs, cue.receivedAtMs, cue.expiresAtMs].every(Number.isSafeInteger) ||
      cue.sampledAtMs > cue.receivedAtMs || cue.receivedAtMs > now || cue.expiresAtMs <= now ||
      cue.expiresAtMs - cue.sampledAtMs > 2000 || this.#cues.has(zoneId)) return false;
    this.#cues.set(zoneId, {evidence, admitted: {...cue}});
    return true;
  }
  #hint(gate: Gate, now: number): void {
    const zone = gate.zone.id, pending = this.#cues.get(zone), visit = gate.pending;
    if (!pending || !visit) return;
    const {admitted: cue, evidence} = pending;
    const current = evidence.activity();
    if (!current || current.camera !== cue.camera || current.candidate !== cue.candidate || current.hint !== cue.hint ||
      current.sampledAtMs !== cue.sampledAtMs || current.receivedAtMs !== cue.receivedAtMs || current.expiresAtMs !== cue.expiresAtMs ||
      cue.candidate !== this.candidate(zone) || now < cue.receivedAtMs || now >= cue.expiresAtMs ||
      (cue.hint !== 'sitting' && cue.hint !== 'standing')) {this.#cues.delete(zone); return;}
    if (visit.toAtMs <= cue.sampledAtMs) return;
    this.#cues.delete(zone);
    // Anchor the shorter hint to a reviewable visit even before the next regular checkpoint.
    this.save(record({...visit, reason: 'continued'}, now));
    const row = record({...visit, reason: 'posture'}, now);
    this.save({...row, id: randomUUID(), fromAtMs: Math.max(row.fromAtMs, cue.sampledAtMs),
      posture: cue.hint, association: 'one-human', evidence: {...row.evidence, visual: {camera: cue.camera,
        sampledAtMs: cue.sampledAtMs, receivedAtMs: cue.receivedAtMs, expiresAtMs: cue.expiresAtMs}}});
  }
  #drain(gate: Gate, now: number): void {
    for (const span of gate.take()) if (span.toAtMs <= now) this.save(record(span, now));
  }
  #close(gate: Gate, reason: Ending, now: number): void {
    this.#release(gate, now, true);
    // A second source can complete the same instant after the first projection arrives.
    // Never reopen from an older reading once that instant has been contested.
    if (reason === 'conflict') {
      const id = gate.zone.id;
      this.#earliestStart.set(id, Math.max(this.#earliestStart.get(id) ?? -1, now));
    }
    gate.end(reason);
    this.#cues.delete(gate.zone.id);
    this.#drain(gate, now);
  }
  end(reason: Ending, now: number): void {
    for (const gate of this.#gates.values()) this.#close(gate, reason, now);
    this.#gates.clear();
    this.#mapped.clear();
    if (reason === 'loss') this.#signals.clear();
  }
  lost(now: number): void {this.end('loss', now);}
  discard(): void {this.#mapped.clear(); this.#gates.clear(); this.#cues.clear(); this.#signals.clear();}
  edited(id: string, at: number): boolean {
    for (const [zone, gate] of this.#gates) if (gate.pending?.first.id === id) {
      this.#gates.delete(zone);
      this.#cues.delete(zone);
      this.#earliestStart.set(zone, at + 1);
      return true;
    }
    return false;
  }
  get deadline(): number {return Math.min(...Array.from(this.#gates.values(), gate => gate.deadline ?? Infinity));}
  update(map: ApartmentZonesRecord, sensors: readonly PresenceObservation[], supports: Support[], now: number): void {
    this.#signals.project(sensors, now);
    const active = new Set<string>();
    // An intermediate projection may enter, leave or overlap a zone. Keep
    // the previous visit unchanged until both axes advance or support expires.
    for (const [id, gate] of this.#gates) {
      const last = gate.waiting.at(-1)?.frame ?? gate.pending?.last;
      if (!last?.point) continue;
      if (gate.deadline !== undefined && gate.deadline <= now) this.#close(gate, 'expiry', now);
      else if (this.#signals.contested(last.links, gate.lastAt ?? now)) this.#close(gate, 'conflict', now);
      else if (this.#signals.partial(last.links, sensors, now)) active.add(id);
    }
    for (const support of supports) {
      if (support.occupancy !== 'occupied') continue;
      const {zoneId} = support.location;
      const zone = map.zones.find(item => item.id === zoneId);
      if (!zone || active.has(zoneId)) continue;
      active.add(zoneId);
      const gate = this.#gates.get(zoneId) ?? new Gate(zone);
      this.#gates.set(zoneId, gate);
      if (gate.deadline !== undefined && gate.deadline <= now) this.#close(gate, 'expiry', now);
      const {sources, ambiguousTargets} = support.evidence;
      const at = Math.min(...sources.map(source => source.receivedAtMs));
      const mapped = this.#mapped.get(zoneId) ?? [];
      const detached = mapped.filter(previous => !support.bindings.some(binding =>
        binding.sensorId === previous.sensorId && binding.channel === previous.channel));
      const retained = detached.filter(binding => {
        const vacancy = this.#signals.vacancy([binding]);
        const peer = sensors.find(sensor => sensor.sensorId === binding.sensorId);
        // A projection can be ahead of the absent peer's receipts. Remember
        // only unresolved bindings, never apply one to a different room.
        if (vacancy.at < 0 && !peer && now - this.#signals.through(binding.sensorId) < POSITION_LIFETIME_MS) return true;
        if (vacancy.at >= 0) this.#earliestStart.set(zoneId, Math.max(this.#earliestStart.get(zoneId) ?? 0,
          vacancy.at + 1, Math.min(now + 1, vacancy.resumeAt)));
        return false;
      });
      this.#mapped.set(zoneId, [...support.bindings, ...retained]);
      this.#release(gate, now);
      if (at < (this.#earliestStart.get(zoneId) ?? 0)) continue;
      if (sources.some(source => source.channel.startsWith('target-')) &&
          (ambiguousTargets || this.#signals.contested(sources, at))) {
        this.#close(gate, 'conflict', now);
        continue;
      }
      const matches: Match[] = [];
      for (const source of sources) {
        const sensor = sensors.find(item => item.sensorId === source.sensorId);
        if (sensor && this.#signals.incompatible(source, sensor)) {
          this.#close(gate, 'conflict', now);
          break;
        }
        const match = sensor && this.#signals.match(source, sensor, now);
        if (match) matches.push(match);
      }
      // The stream and the coalesced projection arrive separately. Never count an unaligned pair.
      if (matches.length === 0 || matches.length !== sources.length) continue;
      const preferred = primary(zone, matches);
      if (!preferred || Math.max(...matches.map(item => item.latest)) - at > PAIR_SPREAD_MS) {
        this.#close(gate, 'conflict', now);
        continue;
      }
      const links = matches.map(match => match.link);
      const key = JSON.stringify([map.planId, map.floorId, map.revision, ambiguousTargets,
        links.map(({sensorId, channel, runId, connection}) => [sensorId, channel, runId, connection]),
        sources.map(source => [source.mappingRevision, source.calibrationRevision])]);
      if (gate.lastAt !== undefined && gate.lastAt >= at) continue;
      if (gate.waiting.length >= 256) {
        gate.waiting.length = 0;
        this.#close(gate, 'loss', now);
      }
      const frame = {key, id: randomUUID(), support, links, primary: preferred.link.sensorId,
        ...(preferred.point ? {point: preferred.point} : {})};
      gate.waiting.push({at, latest: preferred.latest, frame});
      this.#release(gate, now);
      this.#hint(gate, now);
    }
    for (const [zone, gate] of this.#gates) if (!active.has(zone)) {
      this.#close(gate, 'departure', now);
      this.#gates.delete(zone);
    }
  }
}
