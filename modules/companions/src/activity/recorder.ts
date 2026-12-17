import {randomUUID} from 'node:crypto';
import type {ApartmentZonesRecord} from '@jimmie-potts/event-contracts/v2/families';
import {POSITION_LIFETIME_MS, SIGNAL_SCHEMA, SIGNAL_TYPE, PRESENCE_SOURCE, type PresenceObservation, type SignalBatch} from '@jimmie-potts/event-contracts/v2/presence-data';
import {DiagnosticEpisodes, fullDisk, recordLog, Outcome, type Cancel, type ModuleContext, type Outbox, type Subscription} from '@jimmie-potts/sdk';
import {ZoneEstimates} from './estimates.js';
import {OwnerCopy} from '../owner-copy.js';
import type {ActivityConfig, Interval} from './contract.js';
import {compatible} from './query.js';
import {observations, type ObservationWindow, type Support} from './observations.js';
import type {ActivityStore} from './store.js';

type Open = {id: string; continuityId: string; from: number; checkpoint: number; support: Support};
function continuous(a: Support, b: Support): boolean {
  return a.occupancy === b.occupancy && a.evidence.ambiguousTargets === b.evidence.ambiguousTargets && a.evidence.zoneRevision === b.evidence.zoneRevision &&
    a.evidence.sources.length === b.evidence.sources.length && a.evidence.sources.every((source, index) => {
      const next = b.evidence.sources[index];
      return source.sensorId === next?.sensorId && source.mappingRevision === next.mappingRevision &&
        source.calibrationRevision === next.calibrationRevision && source.channel === next.channel;
    });
}

/** Advance only while both owner copies are current. No query or startup replay writes a visit. */
export class ActivityRecorder {
  readonly #zones: OwnerCopy<ApartmentZonesRecord>;
  readonly #presence: OwnerCopy<PresenceObservation>;
  readonly #loss: DiagnosticEpisodes;
  readonly estimates = new ZoneEstimates((row, previous) => this.#write(row, previous),
    (period, zones) => this.store.vacancies(period, zones));
  #signals: Subscription | undefined;
  readonly #open = new Map<string, Open>();
  #window: ObservationWindow | undefined;
  #timer: Cancel | undefined;
  #floor: string | undefined;
  #since: number;
  #last: number;
  #closed = false;
  readonly #pending = new Set<Promise<void>>();
  #failed = false;
  #lossGeneration = 0;
  readonly #editedAt = new Map<string, number>();
  constructor(private readonly context: ModuleContext, private readonly outbox: Outbox,
    private readonly store: ActivityStore, private readonly config: ActivityConfig) {
    this.#since = this.#last = context.clock.now();
    this.#zones = new OwnerCopy(context, 'bunny/core', 'apartment-zones', () => this.#update());
    this.#presence = new OwnerCopy(context, PRESENCE_SOURCE, 'presence-observation', () => this.#update());
    this.#loss = new DiagnosticEpisodes((delay, callback) => context.scheduler.after(delay, callback), (kind, fields) => {
      if (kind === 'loss' || kind === 'summary') recordLog(context.log, 'operation.failed',
        {'bunny.operation': 'storage', 'bunny.outcome': Outcome.failed, ...fields});
      if (kind === 'recovery') recordLog(context.log, 'operation.completed', {'bunny.operation': 'storage', 'bunny.outcome': Outcome.succeeded});
    });
  }
  async start(): Promise<void> {
    this.#signals = await this.context.sdk.subscribe<SignalBatch>('bunny.event.presence-signals.*', message => {
      if (this.#closed || message.source !== PRESENCE_SOURCE || message.type !== SIGNAL_TYPE ||
        message.dataschema !== SIGNAL_SCHEMA || message.subject !== message.data.sensorId) return;
      if (this.estimates.receive(message.data, this.context.clock.now())) this.#update();
    }, {onOverflow: () => {this.estimates.lost(this.context.clock.now());}});
    this.#zones.start();
    this.#presence.start();
  }
  async stop(): Promise<void> {
    this.#closed = true;
    this.#timer?.();
    const now = this.context.clock.now();
    this.#expireBefore(now);
    for (const entry of this.#open.values()) this.#save(entry, now);
    this.#open.clear();
    this.estimates.end('loss', now);
    await Promise.all([this.#zones.close(), this.#presence.close(), this.#signals?.close()]);
    await Promise.all(this.#pending);
    this.#loss.close({});
  }
  map(): ApartmentZonesRecord | undefined {return this.#zones.records()?.[0];}
  failed(): boolean {return this.#failed;}

  /** Never extend a replaced row or reuse pre-edit coordinates under a new ID. */
  edited(id: string, at: number): void {
    if (this.estimates.edited(id, at)) return;
    for (const [zone, entry] of this.#open) {
      if (entry.id !== id) continue;
      this.#open.delete(zone);
      this.#editedAt.set(zone, at);
      this.#update(zone);
      return;
    }
  }

  /** A timer may wake late. Settle only the evidence already known at each crossed boundary. */
  #expireBefore(now: number, retiredZone?: string): void {
    const prior = this.#window;
    this.#window = undefined;
    if (!prior) return;
    for (const at of prior.deadlines) {
      if (at >= now || at < this.#since) break;
      this.#apply(prior.at(at).filter(item => item.location.zoneId !== retiredZone), at);
    }
  }

  #update(retiredZone?: string): void {
    if (this.#closed) return;
    this.#timer?.();
    const now = this.context.clock.now(), map = this.#zones.records()?.[0], sensors = this.#presence.records();
    const floor = map && sensors ? JSON.stringify([map.planId, map.floorId, map.revision]) : undefined;
    if (now < this.#last) {
      this.estimates.end('clock', now);
      this.#open.clear();
      this.#since = this.#last + 1;
    }
    this.#expireBefore(now, retiredZone);
    this.#last = now;
    if (floor !== this.#floor) {
      this.estimates.end(floor === undefined ? 'loss' : 'revision', now);
      if (this.#floor !== undefined) this.#since = Math.max(this.#since, now + 1);
      this.#floor = floor;
    }
    this.#window = map && sensors ? observations(this.config, map, sensors, now, this.#since, this.#editedAt) : undefined;
    const available = this.#window?.at(now) ?? [];
    if (map && sensors) this.estimates.update(map, sensors, available, now);
    this.#apply(available, now);
    // A contradiction can expire even while the zone has no open interval.
    const deadline = Math.min(this.estimates.deadline, this.#window?.deadlines[0] ?? Infinity, ...Array.from(this.#open.values(), item => item.checkpoint));
    if (Number.isFinite(deadline)) this.#timer = this.context.scheduler.after(Math.max(0, deadline - now), () => this.#update());
  }

  #apply(available: Support[], now: number): void {
    const byZone = new Map(available.map(item => [item.location.zoneId, item]));
    const continuing = new Map<string, string>();
    for (const [key, entry] of this.#open) {
      const next = byZone.get(key);
      if (!next || now >= entry.support.until || !continuous(entry.support, next)) {
        if (next && now <= entry.support.until && next.occupancy === entry.support.occupancy &&
          compatible(next.evidence, entry.support.evidence) && next.evidence.sources.some(source =>
            entry.support.evidence.sources.some(prior => prior.sensorId === source.sensorId && prior.channel === source.channel &&
              prior.receivedAtMs + POSITION_LIFETIME_MS > now))) {
          continuing.set(key, entry.continuityId);
        }
        this.#open.delete(key);
        this.#save(entry, now);
      } else {
        if (now >= entry.checkpoint) {
          this.#save(entry, now);
          entry.checkpoint = now + POSITION_LIFETIME_MS;
        }
        for (const [index, source] of next.evidence.sources.entries()) {
          const previous = entry.support.evidence.sources[index];
          if (!previous) continue;
          source.firstRevision = previous.firstRevision;
          source.firstReceivedAtMs = previous.firstReceivedAtMs;
        }
        entry.support = next;
      }
    }
    if (this.#since > now) return;
    for (const support of available) {
      const key = support.location.zoneId;
      if (!this.#open.has(key)) this.#open.set(key, {id: randomUUID(), continuityId: continuing.get(key) ?? randomUUID(), from: now, support, checkpoint: now + POSITION_LIFETIME_MS});
    }
  }

  #save(entry: Open, now: number): void {
    const {until, bindings: _bindings, workArea: _workArea, ...evidence} = entry.support;
    const end = Math.min(until, now);
    if (entry.from >= end) return;
    const item: Interval = {schema: 'activity-interval/1.0', ...evidence, id: entry.id, continuityId: entry.continuityId, fromAtMs: entry.from, toAtMs: end, revision: 0, recordedAtMs: this.context.clock.now()};
    this.#write(item);
  }

  #write(item: Interval, previous?: string): void {
    if (this.#pending.size >= 32) {this.#lost('capacity'); return;}
    // A commit can finish publishing after a later transaction has already failed.
    const generation = this.#lossGeneration;
    const write = this.outbox.transaction(() => this.store.save(item, previous)).then(saved => {
      if (!saved || generation !== this.#lossGeneration) return;
      this.#failed = false;
      this.#loss.recovery({});
    }).catch((error: unknown) => {this.#lost(fullDisk(error) ? 'capacity' : 'unavailable');}).finally(() => {this.#pending.delete(write);});
    this.#pending.add(write);
  }
  #lost(code: 'capacity' | 'unavailable'): void {
    this.estimates.discard();
    this.#lossGeneration++;
    this.#failed = true;
    this.#window = undefined;
    this.#open.clear();
    this.#since = this.context.clock.now() + 1;
    this.#loss.loss({'bunny.code': code});
  }
}
