import {EVENT_LIMIT_MS, VISUAL_COOLDOWN_MS, VISUAL_LIFETIME_MS,
  type Camera, type VisualHint, type VisualResult, type VisualWork} from '@jimmie-potts/event-contracts/v2/visual';
import type {Clock} from '@jimmie-potts/sdk';

export type LocalSample = {sampledAtMs: number; hint: VisualHint};
export type VideoSession = {
  /** The host owns the frame and local inference. Only the structured observation leaves the session. */
  sample(signal: AbortSignal): Promise<LocalSample | undefined>;
  valid(): Promise<boolean>;
  close(): Promise<boolean>;
};
export type CameraPort = {
  permitted(work: VisualWork): boolean;
  idle(signal: AbortSignal, work: VisualWork, stopAtMs: number): Promise<boolean>;
  openVideo(signal: AbortSignal, work: VisualWork, stopAtMs: number): Promise<VideoSession>;
};
type Reason = Extract<VisualResult, {visibility: 'unknown'}>['reason'];

export function projection(hint: VisualHint): VisualHint | undefined {
  switch (hint.purpose) {
    case 'identity': return ['recognized', 'unknown'].includes(hint.match) ? {purpose: 'identity', match: hint.match} : undefined;
    case 'posture': return ['sitting', 'standing', 'other'].includes(hint.posture) ? {purpose: 'posture', posture: hint.posture} : undefined;
    case 'kitchen': return ['preparing', 'cooking', 'waiting', 'cleaning', 'visiting'].includes(hint.action)
      ? {purpose: 'kitchen', action: hint.action} : undefined;
  }
}

/** A failed adapter must not prevent the host from closing its session. */
function bounded<T>(action: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const cancel = () => reject(new Error('interrupted'));
    const clear = () => signal.removeEventListener('abort', cancel);
    signal.addEventListener('abort', cancel, {once: true});
    void action.then(value => {clear(); resolve(value);}, () => {clear(); reject(new Error('unavailable'));});
    if (signal.aborted) cancel();
  });
}

/** A single local video input. Its native adapter never supplies file names, images or private source IDs to the SDK. */
export class LocalVideo {
  readonly #seen = new Map<string, number>();
  #busy = false;
  #quarantined = false;
  constructor(readonly camera: Camera, readonly viewRevision: number, private readonly port: CameraPort,
    private readonly clock: Clock, private readonly uncertaintyMs: number) {}

  async capture(work: VisualWork, signal: AbortSignal): Promise<VisualResult> {
    const {camera, viewRevision, zoneId, zoneRevision, eventId, requestId, generation, candidates, purpose, startedAtMs, deadlineAtMs} = work;
    const fields = {camera, viewRevision, zoneId, zoneRevision, eventId, requestId, generation, candidates};
    const unknown = (reason: Reason): VisualResult => ({...fields, purpose, visibility: 'unknown', reason,
      release: this.#quarantined ? 'uncertain' : 'confirmed'});
    if (this.#busy || this.#quarantined) return unknown('busy');
    const now = this.clock.now(), margin = this.uncertaintyMs;
    if (!Number.isSafeInteger(margin) || margin < 0 || margin >= 1000 || !Number.isSafeInteger(now) ||
      now + margin >= deadlineAtMs || now + margin < startedAtMs || deadlineAtMs - startedAtMs > EVENT_LIMIT_MS) return unknown('clock');
    if (camera !== this.camera || viewRevision !== this.viewRevision || candidates.length !== 1 || signal.aborted) return unknown('unavailable');
    for (const [id, until] of this.#seen) if (until <= now) this.#seen.delete(id);
    const event = 'event/' + eventId, track = purpose + '/' + String(candidates[0]);
    if (this.#seen.size >= 512 || this.#seen.has(event) || this.#seen.has(track)) return unknown('busy');
    this.#seen.set(event, now + VISUAL_COOLDOWN_MS);
    this.#seen.set(track, now + VISUAL_COOLDOWN_MS);
    const available = deadlineAtMs - now - margin;
    if (available <= 250) return unknown('expired');
    this.#busy = true;
    const stop = new AbortController(), end = new AbortController();
    const acquiring = AbortSignal.any([signal, stop.signal]);
    const deadline = setTimeout(() => stop.abort(), available - 250);
    const limit = setTimeout(() => end.abort(), available);
    const authorized = () => !acquiring.aborted && this.clock.now() >= now && this.clock.now() + margin < deadlineAtMs && this.port.permitted(work);
    let session: VideoSession | undefined, sample: LocalSample | undefined, reason: Reason = 'unavailable';
    try {
      if (!authorized()) return unknown('cancelled');
      try {
        if (!await bounded(this.port.idle(acquiring, work, deadlineAtMs - margin - 250), acquiring)) return unknown('busy');
      } catch {
        this.#quarantined = true;
        return unknown('unavailable');
      }
      if (!authorized()) return unknown('cancelled');
      const opening = Promise.resolve().then(() => {
        if (!authorized()) throw new Error('cancelled');
        return this.port.openVideo(acquiring, work, deadlineAtMs - margin - 250);
      });
      try {session = await bounded(opening, acquiring);}
      catch {
        // A late open may own a handle. Retire it even if the caller has already left.
        this.#quarantined = true;
        if (acquiring.aborted) {
          void opening.then(late => late.close()).catch(() => {});
        }
        return unknown('unavailable');
      }
      if (authorized() && await bounded(session.valid(), acquiring) && authorized()) {
        const acquired = await bounded(session.sample(acquiring), acquiring);
        if (acquired && acquired.hint.purpose === purpose && authorized() && await bounded(session.valid(), acquiring)) sample = acquired;
        else reason = 'ambiguous';
      } else reason = 'occluded';
    } catch {
      reason = acquiring.aborted ? 'cancelled' : 'unavailable';
    } finally {
      try {if (session && !await bounded(session.close(), end.signal)) this.#quarantined = true;}
      catch {this.#quarantined = true;}
      clearTimeout(deadline); clearTimeout(limit);
      this.#busy = false;
    }
    if (this.#quarantined || !sample) return unknown(reason);
    try {
      if (!authorized()) return unknown('cancelled');
      const {sampledAtMs} = sample;
      const expiresAtMs = Math.min(deadlineAtMs, sampledAtMs + VISUAL_LIFETIME_MS - margin);
      if (!Number.isSafeInteger(sampledAtMs) || sampledAtMs < now || sampledAtMs - margin < startedAtMs ||
        sampledAtMs > this.clock.now() || expiresAtMs <= this.clock.now() + margin) return unknown('expired');
      const hint = projection(sample.hint);
      if (!hint) return unknown('ambiguous');
      return {...fields, ...hint, sampledAtMs, expiresAtMs, uncertaintyMs: margin,
        visibility: 'clear', release: 'confirmed'};
    } catch {return unknown('unavailable');}
  }
}
