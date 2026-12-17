import {randomUUID} from 'node:crypto';
import type {ApartmentZonesRecord, NamedFloorZone} from '@jimmie-potts/event-contracts/v2/families';
import {PAIR_DISTANCE_M, PAIR_SPREAD_MS, type PresenceObservation, type SignalBatch} from '@jimmie-potts/event-contracts/v2/presence-data';
import type {Ending, Interval, Link} from './contract.js';
import {algorithm, variants, ZoneFilter, type Transition} from './filter.js';
import type {Support} from './observations.js';
import {crossing, forgetStop, opportunity, type Crossing, type ReadVacancies} from './movement.js';
import {SignalIndex, type Match} from './signals.js';

type Point = {x: number; z: number};
type Frame = {pointAt: number; crossing?: Crossing; id: string; key: string; support: Support; links: Link[]; primary: string; point?: Point};
type Gate = ZoneFilter<Frame>;
type Departure = {visit: NonNullable<Gate['pending']>; zone: NamedFloorZone; projection: string};

/** The evidence key includes corroborating stock reports. The opener follows
 * only the uninterrupted target track, including its map and connection. */
function kitchenTrack(frame: Pick<Frame, 'support' | 'links' | 'pointAt'>) {
  const {planId, floorId, zoneRevision, sources} = frame.support.evidence;
  const links = frame.links.filter(link => link.channel.startsWith('target-'));
  const points = sources.filter(source => source.channel.startsWith('target-'));
  const key = JSON.stringify([planId, floorId, zoneRevision,
    links.map(({sensorId, channel, runId, connection}) => [sensorId, channel, runId, connection]),
    points.map(source => [source.mappingRevision, source.calibrationRevision])]);
  return {key, links, at: frame.pointAt};
}

/** An unmatched projection can name a destination. Only its own receipts can prove the move. */
function projectedStep(supports: Support[], sensors: readonly PresenceObservation[]): string | undefined {
  const destinations = supports.filter(item => item.occupancy === 'occupied' && !item.evidence.ambiguousTargets &&
    item.evidence.sources.some(source => source.channel.startsWith('target-')));
  const [only] = destinations;
  if (!only || destinations.length !== 1) return;
  const points = only.evidence.sources.map(source => sensors.find(sensor => sensor.sensorId === source.sensorId)
    ?.targets.find(target => 'target-' + String(target.slot) === source.channel)?.rawMm);
  return JSON.stringify([only.location, only.evidence, points]);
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
  #departure: Departure | undefined;
  // A correction or a short transit can remove the movement evidence
  // without giving a continuously tracked kitchen stay a second opener.
  #opener: {id: string; key: string; at: number; links: Link[]} | undefined;
  readonly #gates = new Map<string, Gate>();
  readonly #cues = new Map<string, {evidence: PostureEvidence; admitted: Cue}>();
  readonly #earliestStart = new Map<string, number>();
  constructor(private readonly save: (row: Interval, previous?: string) => void,
    private readonly readVacancies: ReadVacancies) {}
  /** Only the question ID uses this clock. Do not wait for a slower stock
   * report to become eligible for a duration estimate or a crossing. */
  #track(zone: NamedFloorZone, support: Support, sensors: readonly PresenceObservation[], now: number): void {
    const points = support.evidence.sources.filter(source => source.channel.startsWith('target-'));
    if (points.length === 0 || support.evidence.ambiguousTargets) return;
    const at = Math.min(...points.map(point => point.receivedAtMs));
    // A stock conflict or an edit can advance the measurement cutoff past a
    // delayed point. Neither changes when the person was last tracked.
    if (this.#signals.contested(points, at) || this.#signals.vacancy(support.bindings, at, now)) return;
    const matches: Match[] = [];
    for (const point of points) {
      const sensor = sensors.find(item => item.sensorId === point.sensorId);
      const match = sensor && this.#signals.match(point, sensor, now);
      if (!match?.point) return;
      matches.push(match);
    }
    const preferred = primary(zone, matches);
    if (!preferred || Math.max(...matches.map(item => item.latest)) - at > PAIR_SPREAD_MS) return;
    const track = kitchenTrack({support, links: matches.map(match => match.link), pointAt: preferred.latest});
    const prior = this.#opener;
    if (support.location.area !== 'kitchen') this.#opener = undefined;
    else if (!prior || prior.key !== track.key || track.at - prior.at >= variants.robust.maxGapMs) {
      this.#opener = {id: randomUUID(), ...track};
    } else if (track.at > prior.at) this.#opener = {id: prior.id, ...track};
  }
  kitchenOpportunity(now: number) {
    const visits = [...this.#gates.values()].flatMap(gate => gate.pending?.last.point ? [gate.pending] : []);
    const [visit] = visits;
    const opener = this.#opener;
    return visits.length === 1 && visit && opener && opener.key === kitchenTrack(visit.last).key && opener.at >= visit.last.pointAt ?
      opportunity(visit, now, this.readVacancies, opener.id) : undefined;
  }
  receive(batch: SignalBatch, now: number): boolean {
    const change = this.#signals.receive(batch, now);
    if (change === 'ignored') return false;
    const opener = this.#opener;
    if (opener && (this.#signals.contested(opener.links, opener.at) ||
      opener.links.some(link => link.sensorId === batch.sensorId && this.#signals.interrupted(link.channel)))) this.#opener = undefined;
    const previous = this.#departure?.visit;
    if (previous && (this.#signals.contested(previous.last.links, previous.toAtMs) ||
      this.#signals.vacancy(previous.last.support.bindings, previous.toAtMs, now) ||
      previous.last.links.some(link => link.sensorId === batch.sensorId && this.#signals.interrupted(link.channel)))) {
      this.#departure = undefined;
    }
    for (const gate of this.#gates.values()) {
      const pending = gate.pending;
      if (!pending) continue;
      const {links, point} = pending.last;
      if (point && this.#signals.contested(links, pending.toAtMs)) this.#close(gate, 'conflict', now);
      else if (this.#signals.vacancy(pending.last.support.bindings, pending.toAtMs, now) ||
        links.some(link => link.sensorId === batch.sensorId && this.#signals.interrupted(link.channel))) {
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
    if (!cue || !gate?.pending || now >= (gate.expiry ?? 0) || cue.sampledAtMs < gate.pending.fromAtMs ||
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
    this.save(record({...visit, reason: 'continued'}, now), visit.first.crossing?.previous);
    const row = record({...visit, reason: 'posture'}, now);
    this.save({...row, id: randomUUID(), fromAtMs: Math.max(row.fromAtMs, cue.sampledAtMs),
      posture: cue.hint, association: 'one-human', evidence: {...row.evidence, visual: {camera: cue.camera,
        sampledAtMs: cue.sampledAtMs, receivedAtMs: cue.receivedAtMs, expiresAtMs: cue.expiresAtMs}}});
  }
  #drain(gate: Gate, now: number): void {
    for (const span of gate.take()) if (span.toAtMs <= now) this.save(record(span, now), span.first.crossing?.previous);
  }
  #close(gate: Gate, reason: Ending, now: number): void {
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
    this.#opener = undefined;
    this.#departure = undefined;
    for (const gate of this.#gates.values()) this.#close(gate, reason, now);
    this.#gates.clear();
    if (reason === 'loss') this.#signals.clear();
  }
  lost(now: number): void {this.end('loss', now);}
  discard(): void {this.#opener = undefined; this.#departure = undefined; this.#gates.clear(); this.#cues.clear(); this.#signals.clear();}
  edited(id: string, at: number): boolean {
    const previous = this.#departure?.visit.first;
    if (previous?.id === id) this.#departure = undefined;
    else forgetStop(previous?.crossing, id);
    for (const gate of this.#gates.values()) forgetStop(gate.pending?.first.crossing, id);
    for (const [zone, gate] of this.#gates) if (gate.pending?.first.id === id) {
      this.#gates.delete(zone);
      this.#cues.delete(zone);
      this.#earliestStart.set(zone, at + 1);
      return true;
    }
    return false;
  }
  get deadline(): number {
    const expiry = this.#departure ? this.#departure.visit.toAtMs + variants.robust.maxGapMs : Infinity;
    return Math.min(expiry, ...Array.from(this.#gates.values(), gate => gate.expiry ?? Infinity));
  }
  update(map: ApartmentZonesRecord, sensors: readonly PresenceObservation[], supports: Support[], now: number): void {
    this.#signals.project(sensors, now);
    const active = new Set<string>();
    let awaiting: Support | undefined;
    let landing: Gate | undefined;
    // An intermediate projection may enter, leave or overlap a zone. Keep
    // the previous visit unchanged until both axes advance or support expires.
    for (const [id, gate] of this.#gates) {
      const last = gate.pending?.last;
      if (!last?.point) continue;
      if (gate.expiry !== undefined && gate.expiry <= now) this.#close(gate, 'expiry', now);
      else if (this.#signals.contested(last.links, gate.pending?.toAtMs ?? now)) this.#close(gate, 'conflict', now);
      else if (this.#signals.partial(last.links, sensors, now)) active.add(id);
    }
    for (const support of supports) {
      if (support.occupancy !== 'occupied') continue;
      const {zoneId} = support.location;
      const zone = map.zones.find(item => item.id === zoneId);
      if (!zone || active.has(zoneId)) continue;
      active.add(zoneId);
      this.#track(zone, support, sensors, now);
      const gate = this.#gates.get(zoneId) ?? new ZoneFilter<Frame>(zone);
      this.#gates.set(zoneId, gate);
      if (gate.expiry !== undefined && gate.expiry <= now) this.#close(gate, 'expiry', now);
      const {sources, ambiguousTargets} = support.evidence;
      const at = Math.min(...sources.map(source => source.receivedAtMs));
      if (at < (this.#earliestStart.get(zoneId) ?? 0) || this.#signals.vacancy(support.bindings, at, now)) continue;
      if (sources.some(source => source.channel.startsWith('target-')) &&
          (ambiguousTargets || this.#signals.contested(sources, at))) {
        this.#close(gate, 'conflict', now);
        continue;
      }
      const matches: Match[] = [];
      let incompatible = false;
      for (const source of sources) {
        const sensor = sensors.find(item => item.sensorId === source.sensorId);
        if (sensor && this.#signals.incompatible(source, sensor)) {
          incompatible = true;
          this.#close(gate, 'conflict', now);
          break;
        }
        const match = sensor && this.#signals.match(source, sensor, now);
        if (match) matches.push(match);
      }
      // The stream and the coalesced projection arrive separately. Never count an unaligned pair.
      if (matches.length === 0 || matches.length !== sources.length) {
        if (!gate.pending && !incompatible && sources.some(source => source.channel.startsWith('target-'))) awaiting = support;
        continue;
      }
      const preferred = primary(zone, matches);
      if (!preferred || Math.max(...matches.map(item => item.latest)) - at > PAIR_SPREAD_MS) {
        this.#close(gate, 'conflict', now);
        continue;
      }
      const links = matches.map(match => match.link);
      const key = JSON.stringify([map.planId, map.floorId, map.revision, ambiguousTargets,
        links.map(({sensorId, channel, runId, connection}) => [sensorId, channel, runId, connection]),
        sources.map(source => [source.mappingRevision, source.calibrationRevision])]);
      if (gate.pending && gate.pending.last.key !== key) this.#close(gate, 'revision', now);
      const frame = {pointAt: preferred.latest, key, id: gate.pending?.first.id ?? randomUUID(), support, links, primary: preferred.link.sensorId,
        ...(preferred.point ? {point: preferred.point} : {})};
      gate.observe(at, preferred.point, frame, preferred.latest);
      if (preferred.point && gate.pending?.first === frame) landing = gate;
      this.#drain(gate, now);
      this.#hint(gate, now);
    }
    const leaving = [...this.#gates.values()].filter(gate => gate.pending?.last.point !== undefined && !active.has(gate.zone.id));
    const [from] = leaving;
    const prior = this.#departure;
    this.#departure = undefined;
    if (landing || awaiting) {
      const projection = projectedStep(supports, sensors);
      const move = from?.pending && leaving.length === 1 && projection !== undefined ?
        {visit: from.pending, zone: from.zone, projection} : prior;
      if (move && move.projection === projection && now >= move.visit.toAtMs &&
        now - move.visit.toAtMs < variants.robust.maxGapMs) {
        if (landing?.pending) {
          const link = crossing(move.visit, landing.pending, move.zone, landing.zone);
          if (link) landing.pending.first.crossing = link;
        } else if (awaiting) this.#departure = move;
      }
    }
    for (const [zone, gate] of this.#gates) if (!active.has(zone)) {
      this.#close(gate, 'departure', now);
      this.#gates.delete(zone);
    }
  }
}
