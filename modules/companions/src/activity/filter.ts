import type {NamedFloorZone} from '@jimmie-potts/event-contracts/v2/families';
import {PAIR_WINDOW_MS} from '@jimmie-potts/event-contracts/v2/presence-data';
import type {Ending, Parameters, Period} from './contract.js';

export const algorithm = 'zone-filter-v1';
const raw: Parameters = {settleMs: 0, maxGapMs: PAIR_WINDOW_MS, insetMeters: 0, jumpMeters: 0, speedMps: 0, median: false};
const settle = {...raw, settleMs: 2000};
// A release that changes a persisted threshold adds a version and keeps this entry.
const version1 = Object.freeze({settleMs: 2000, maxGapMs: 2500, insetMeters: .08, jumpMeters: .25, speedMps: 1.25, median: false});
export const savedFilters: ReadonlyMap<string, Readonly<Parameters>> = new Map([['zone-filter-v1', version1]]);
const robust: Parameters = {...version1};
export const variants = {raw, settle, robust, median: {...robust, median: true}};
type Position = {x: number; z: number};
type Visit<T> = Period & {first: T; last: T};
export type Transition<T = undefined> = Visit<T> & {reason: Ending};
const middle = (a: number, b: number, c: number) => [a, b, c].sort((x, y) => x - y)[1] ?? a;

/** Deterministic replay and live estimation share this state. A timer can close a visit but never add seconds. */
export class ZoneFilter<T = undefined> {
  #visit: Visit<T> | undefined;
  #points: (Position & {at: number})[] = [];
  #written = 0;
  readonly #ready: Transition<T>[] = [];
  constructor(readonly zone: NamedFloorZone, readonly options: Parameters = variants.robust) {}
  get pending(): Visit<T> | undefined {return this.#visit;}
  get expiry(): number | undefined {return this.#visit && this.#visit.toAtMs + this.options.maxGapMs;}
  take(): Transition<T>[] {return this.#ready.splice(0);}
  #within({x, z}: Position, inset: number): boolean {
    const {start, end} = this.zone;
    return x > start[0] + inset && x < end[0] - inset && z > start[1] + inset && z < end[1] - inset;
  }
  #emit(reason: Ending): void {
    const visit = this.#visit;
    if (!visit || visit.toAtMs <= visit.fromAtMs || visit.toAtMs - visit.fromAtMs < this.options.settleMs) return;
    if (reason === 'continued' && visit.toAtMs - this.#written < 5000) return;
    this.#ready.push({...visit, reason});
    this.#written = visit.toAtMs;
  }
  end(reason: Ending): void {
    this.#emit(reason);
    this.#visit = undefined;
    this.#points = [];
  }
  /** A stock-zone receipt has no point. It must already refer to an explicit mapping. */
  observe(at: number, position: Position | undefined, evidence: T, pointAt = at): void {
    if (!Number.isSafeInteger(at) || at < 0) {this.end('clock'); return;}
    if (this.#visit && at < this.#visit.toAtMs) {this.end('clock'); return;}
    if (this.expiry !== undefined && at >= this.expiry) this.end('expiry');
    if (position) {
      if (!this.#within(position, 0)) {this.end('departure'); return;}
      const {jumpMeters, speedMps, insetMeters, median} = this.options;
      const [previous, older] = this.#points;
      if (speedMps > 0 && previous && this.#visit &&
        Math.hypot(previous.x - position.x, previous.z - position.z) > jumpMeters + speedMps * (pointAt - previous.at) / 1000) {
        this.end('jump'); return;
      }
      const filtered = median && previous && older ? {x: middle(previous.x, older.x, position.x), z: middle(previous.z, older.z, position.z)} : position;
      const sample = {...position, at: pointAt};
      this.#points = previous ? [sample, previous] : [sample];
      if (!this.#visit && !this.#within(filtered, insetMeters)) return;
    }
    if (!this.#visit) {
      this.#written = at;
      this.#visit = {fromAtMs: at, toAtMs: at, first: evidence, last: evidence};
    } else if (at > this.#visit.toAtMs) {
      this.#visit.toAtMs = at;
      this.#visit.last = evidence;
      this.#emit('continued');
    }
  }
}
