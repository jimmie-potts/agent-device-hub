import {PAIR_SPREAD_MS, type PresenceObservation, type SignalReading} from '@jimmie-potts/event-contracts/v2/presence-data';
import {variants} from './filter.js';

export type Channel = SignalReading & {sequence: number; matched?: boolean};
type Target = PresenceObservation['targets'][number];
type Axis = 'x' | 'y';
const numberOf = (tag: Target['rawMm']['x']) => tag.status === 'known' ? tag.value : undefined;

/** The active flag can predate subscription. Only new, independent axis receipts can advance a point. */
export class TargetTimeline {
  #activeAt = -1;
  active = false;
  #retired = false;
  get inactive(): boolean {return !this.#retired && this.#activeAt >= 0 && !this.active;}
  lostAt = -1;
  #axes: Partial<Record<Axis, Channel>> = {};
  #aligned: {x: number; y: number} | undefined;
  constructor(readonly sensorId: string, readonly channel: string) {}

  /** A connection boundary costs continuity. It is not an independent inactive report. */
  retire(at: number): void {
    if (this.active) this.lostAt = Math.max(this.lostAt, at);
    this.active = false;
    this.#activeAt = at;
    this.#retired = true;
    this.reset();
  }

  eligibility(active: boolean, at: number, projection = false): boolean {
    if (at < this.#activeAt || projection && at === this.#activeAt && !this.#retired) return false;
    this.#retired = false;
    const loss = this.active && !active;
    if (loss) this.lostAt = Math.max(this.lostAt, at);
    this.active = active;
    this.#activeAt = at;
    if (!active) this.reset();
    return loss;
  }
  reset(unmatchedOnly = false): void {
    if (unmatchedOnly && this.#axes.x?.matched === true && this.#axes.y?.matched === true) return;
    this.#axes = {};
    this.#aligned = undefined;
  }
  /** Fold all simultaneous axes together. A buffered subsequent group cannot hide this group's gap. */
  sample(readings: Channel[]): boolean {
    const next: Partial<Record<Axis, Channel>> = {};
    let interrupted = false;
    for (const item of readings) {
      const axis = item.channel.endsWith('-x') ? 'x' : 'y';
      const previous = next[axis] ?? this.#axes[axis];
      if (item.status !== 'reported' || item.possiblyCached || item.unit !== 'mm' || typeof item.value !== 'number') {
        this.reset();
        return true;
      }
      if (previous?.status === 'reported') {
        if (previous.value === item.value && previous.receivedAtMs === item.receivedAtMs) continue;
        if (previous.matched !== true && previous.value !== item.value) interrupted = true;
      }
      next[axis] = item;
    }
    if (interrupted) this.reset();
    Object.assign(this.#axes, next);
    return interrupted;
  }

  /** A full writer batch can leave the tied partner for the next publication. */
  finishBefore(at: number): boolean {
    const {x, y} = this.#axes;
    if (!x || !y || Math.max(x.receivedAtMs, y.receivedAtMs) >= at ||
      Math.abs(x.receivedAtMs - y.receivedAtMs) <= PAIR_SPREAD_MS) return false;
    delete this.#axes[x.receivedAtMs < y.receivedAtMs ? 'x' : 'y'];
    this.#aligned = undefined;
    return true;
  }

  /** A mixed projection can cross a rotated boundary in either direction. It supplies no transition. */
  incomplete(target: Target, now: number): boolean {
    const x = numberOf(target.rawMm.xReceivedAtMs), y = numberOf(target.rawMm.yReceivedAtMs);
    const last = this.#aligned;
    if (!last || x === undefined || y === undefined || x < last.x || y < last.y ||
      Math.max(x, y) > now || now - Math.min(x, y) >= variants.raw.maxGapMs) return false;
    return (x > last.x) !== (y > last.y);
  }

  confirm(target: Target, first: number, now: number) {
    const {x, y} = this.#axes, raw = target.rawMm;
    if (x?.status !== 'reported' || y?.status !== 'reported' || x.matched !== y.matched ||
      x.value !== numberOf(raw.x) || y.value !== numberOf(raw.y) ||
      x.receivedAtMs !== numberOf(raw.xReceivedAtMs) || y.receivedAtMs !== numberOf(raw.yReceivedAtMs) ||
      Math.min(x.receivedAtMs, y.receivedAtMs) !== first) return;
    const latest = Math.max(x.receivedAtMs, y.receivedAtMs);
    if (latest > now || latest - first > PAIR_SPREAD_MS || this.incomplete(target, now)) return;
    this.#aligned = {x: x.receivedAtMs, y: y.receivedAtMs};
    x.matched = y.matched = true;
    return {latest, firstSequence: Math.min(x.sequence, y.sequence), sequence: Math.max(x.sequence, y.sequence)};
  }
}
