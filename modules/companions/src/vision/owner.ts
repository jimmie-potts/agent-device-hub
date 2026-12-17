import {randomUUID} from 'node:crypto';
import {EVENT_LIMIT_MS, VISUAL_COOLDOWN_MS, VISUAL_LIFETIME_MS,
  type Camera, type VisualPurpose, type VisualResult, type VisualWork} from '@jimmie-potts/event-contracts/v2/visual';
import type {Clock, Scheduler, TraceContext} from '@jimmie-potts/sdk';

export type View = {camera: Camera; revision: number; purposes: VisualPurpose[]};
/** The track owner supplies ordered, currently authorized views only. Losing it aborts the trigger. */
export type Context = {
  planId: string; floorId: string; zoneId: string; zoneRevision: number;
  generation: number; candidates: string[]; views: View[];
};
export type Trigger = {
  eventId: string; atMs: number; parent?: TraceContext; signal: AbortSignal; current(): Context | undefined;
} & ({reason: 'new' | 'lost'; purpose: 'identity'} | {reason: 'ambiguous'; purpose: 'posture' | 'kitchen'});
export interface Inputs {
  observe(work: VisualWork, signal: AbortSignal, parent?: TraceContext): Promise<VisualResult | undefined>;
}
type Observation = Extract<VisualResult, {visibility: 'clear'}>;
type EvidenceTime = {camera: Camera; candidate: string; sampledAtMs: number; receivedAtMs: number; expiresAtMs: number};
export type Evidence = {
  identity(): (EvidenceTime & {match: 'recognized' | 'unknown'}) | undefined;
  activity(): (EvidenceTime & {hint: 'sitting' | 'standing' | 'other' | 'preparing' | 'cooking' | 'waiting' | 'cleaning' | 'visiting'}) | undefined;
};
type Admission = Pick<Trigger, 'atMs' | 'eventId' | 'signal' | 'purpose' | 'parent' | 'current'>;
const current = (input: Admission, prior: Context, view: View): boolean => {
  const next = input.current();
  return !input.signal.aborted && next !== undefined && next.planId === prior.planId && next.floorId === prior.floorId &&
    next.zoneId === prior.zoneId && next.zoneRevision === prior.zoneRevision && next.generation === prior.generation &&
    next.candidates.length === 1 && next.candidates[0] === prior.candidates[0] &&
    next.views.some(item => item.camera === view.camera && item.revision === view.revision && item.purposes.includes(input.purpose));
};
export function matches(work: VisualWork, result: VisualResult): boolean {
  return work.requestId === result.requestId && work.eventId === result.eventId && work.camera === result.camera &&
    work.viewRevision === result.viewRevision && work.generation === result.generation && work.zoneId === result.zoneId &&
    work.zoneRevision === result.zoneRevision && work.purpose === result.purpose &&
    result.candidates.length === 1 && result.candidates[0] === work.candidates[0];
}
export function timely(work: VisualWork, result: Observation, received: number): boolean {
  const {sampledAtMs, uncertaintyMs, expiresAtMs} = result;
  return received >= work.startedAtMs && received < expiresAtMs && expiresAtMs <= work.deadlineAtMs &&
    sampledAtMs - uncertaintyMs >= work.startedAtMs && sampledAtMs - uncertaintyMs <= received &&
    expiresAtMs - sampledAtMs + uncertaintyMs <= VISUAL_LIFETIME_MS;
}

/** One volatile coordinator per Companions lifetime. No images, names or durable replay queue. */
export class Vision {
  readonly #active = new Map<Camera, AbortController>();
  readonly #quarantined = new Set<Camera>();
  readonly #seen = new Map<string, number>();
  readonly #started: number;
  readonly #epoch = {pc: 0, reachy: 0};
  readonly #counts = {unavailable: 0, expired: 0, interrupted: 0, uncertain: 0};
  #stopped = false;

  constructor(private readonly clock: Clock, private readonly scheduler: Scheduler, private readonly inputs: Inputs) {
    this.#started = clock.now();
  }
  counts() {return {...this.#counts};}
  retire(camera: Camera): void {
    this.#epoch[camera]++;
    this.#active.get(camera)?.abort();
  }
  stop(): void {
    this.#stopped = true;
    for (const pending of this.#active.values()) pending.abort();
    this.#seen.clear();
  }

  async observe(trigger: Trigger): Promise<Evidence | undefined> {
    const {signal, eventId, atMs, purpose, parent} = trigger;
    const input: Admission = {signal, eventId, atMs, purpose, current: trigger.current.bind(trigger),
      ...(parent === undefined ? {} : {parent})};
    const now = this.clock.now(), deadlineAtMs = input.atMs + EVENT_LIMIT_MS;
    if (this.#stopped || input.signal.aborted || !Number.isSafeInteger(input.atMs) ||
      input.atMs < this.#started || input.atMs > now || now >= deadlineAtMs) return;
    const live = input.current();
    if (!live || live.candidates.length !== 1) return;
    const snapshot = structuredClone(live), [candidate] = snapshot.candidates;
    if (candidate === undefined) return;
    for (const [key, expires] of this.#seen) if (expires <= now) this.#seen.delete(key);
    const event = 'event/' + input.eventId, track = input.purpose + '/' + candidate;
    if (this.#seen.has(event) || this.#seen.has(track) || this.#seen.size >= 512) return;
    this.#seen.set(event, now + VISUAL_COOLDOWN_MS);
    this.#seen.set(track, now + VISUAL_COOLDOWN_MS);

    const tried = new Set<Camera>();
    let unresolved: Evidence | undefined;
    for (const view of snapshot.views) {
      const {camera} = view;
      if (this.#stopped || input.signal.aborted || this.clock.now() >= deadlineAtMs) return;
      if (tried.has(camera) || !view.purposes.includes(input.purpose) || !current(input, snapshot, view) ||
        this.#active.has(camera) || this.#quarantined.has(camera)) continue;
      tried.add(camera);
      const work: VisualWork = {requestId: randomUUID(), eventId: input.eventId, camera, viewRevision: view.revision,
        zoneId: snapshot.zoneId, zoneRevision: snapshot.zoneRevision, generation: snapshot.generation,
        candidates: [candidate], purpose: input.purpose, startedAtMs: input.atMs, deadlineAtMs};
      const epoch = this.#epoch[camera];
      const result = await this.#attempt(work, input.signal, input.parent);
      if (this.#epoch[camera] !== epoch) return;
      if (!result) continue;
      if (!matches(work, result) || !current(input, snapshot, view)) return;
      if (result.visibility === 'unknown') {
        if (result.reason === 'ambiguous' || result.reason === 'cancelled') return;
        continue;
      }
      const receivedAtMs = this.clock.now();
      if (!timely(work, result, receivedAtMs) || this.#stopped) return;
      const time = {camera, candidate, sampledAtMs: result.sampledAtMs, receivedAtMs, expiresAtMs: result.expiresAtMs};
      const valid = () => !this.#stopped && this.#epoch[camera] === epoch && current(input, snapshot, view) &&
        this.clock.now() >= receivedAtMs && this.clock.now() < result.expiresAtMs;
      const evidence: Evidence = {
        identity: () => valid() && result.purpose === 'identity' ? {...time, match: result.match} : undefined,
        activity: () => valid() && result.purpose !== 'identity'
          ? {...time, hint: result.purpose === 'posture' ? result.posture : result.action} : undefined,
      };
      if (result.purpose !== 'identity') return evidence;
      if (result.match === 'recognized') return unresolved === undefined ? evidence : undefined;
      unresolved = evidence;
    }
    return unresolved;
  }

  async #attempt(work: VisualWork, signal: AbortSignal, parent?: TraceContext): Promise<VisualResult | undefined> {
    const controller = new AbortController(), {camera} = work;
    this.#active.set(camera, controller);
    let expired = false;
    const stop = () => controller.abort();
    signal.addEventListener('abort', stop, {once: true});
    const cancel = this.scheduler.after(work.deadlineAtMs - this.clock.now(), () => {expired = true; stop();});
    const abort = new Promise<undefined>(resolve => controller.signal.addEventListener('abort', () => resolve(undefined), {once: true}));
    try {
      const result = await Promise.race([abort, this.inputs.observe(work, controller.signal, parent)]);
      if (controller.signal.aborted) {this.#quarantined.add(camera); return;}
      if (result?.release === 'uncertain') this.#quarantined.add(camera);
      if (!result || result.visibility === 'unknown') this.#counts.unavailable++;
      return result;
    } catch {
      this.#quarantined.add(camera);
      return;
    } finally {
      if (expired) this.#counts.expired++;
      else if (controller.signal.aborted) this.#counts.interrupted++;
      if (this.#quarantined.has(camera)) this.#counts.uncertain++;
      cancel();
      signal.removeEventListener('abort', stop);
      this.#active.delete(camera);
    }
  }
}
