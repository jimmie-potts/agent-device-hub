import {beamFrame, rgb, type BeamPattern, type PatternControl, type PatternStatus} from '@jimmie-potts/event-contracts/v2/beam';
import {Outcome} from '@jimmie-potts/sdk';
import {type Hsbk} from './protocol.js';
import type {Attempt, Operation, Cancel} from './queue.js';

export const FRAME_MS = 125;
type Session = {
  original: Hsbk[];
  expected: Hsbk[];
  power: boolean;
  design: BeamPattern;
  colors: string[];
  peak: number;
  started: number;
  level: number;
};

function hsbk(hex: string, level: number, kelvin: number, peak: number): Hsbk {
  const [r = 0, g = 0, b = 0] = rgb(hex);
  const max = Math.max(r, g, b), diff = max - Math.min(r, g, b);
  const sector = diff === 0 ? 0 : max === r ? (g - b) / diff : max === g ? 2 + (b - r) / diff : 4 + (r - g) / diff;
  return {hue: Math.round((sector + 6) % 6 * 65535 / 6), saturation: max > 0 ? Math.round(diff * 65535 / max) : 0,
    brightness: Math.round(level * max / peak), kelvin};
}

// A Beam can quantize the hue on a round trip. Compare in wire units, including the wrap at red.
function matches(session: Session, zones: Hsbk[], power: boolean): boolean {
  return power === session.power && zones.length === session.expected.length && zones.every((actual, i) => {
    const expected = session.expected[i];
    if (!expected) return false;
    const difference = Math.abs(actual.hue - expected.hue);
    return Math.min(difference, 65536 - difference) <= 4 && actual.kelvin === expected.kelvin &&
      Math.abs(actual.saturation - expected.saturation) <= 2 && Math.abs(actual.brightness - expected.brightness) <= 2;
  });
}

type Change = PatternControl | {action: 'dim'; percent: number} | {action: 'frame'};
type Turn = {operation: Operation; finish(attempt: Attempt): void};

/** One volatile run per Beam. Commit a new expected frame only after the queue has its acknowledgment. */
export class BeamPlayer {
  #session: Session | undefined;
  #phase: PatternStatus['phase'] = 'idle';
  timer: Cancel | undefined;
  get status(): PatternStatus { return {phase: this.#phase, canRestore: this.#session !== undefined}; }
  get playing(): boolean { return this.#phase === 'playing'; }
  cancel(): void { this.timer?.(); this.timer = undefined; }
  clear(phase: PatternStatus['phase'] = 'idle'): void {
    this.cancel();
    this.#phase = phase;
    this.#session = undefined;
  }
  verify(zones: Hsbk[], power: boolean): void {
    if (this.#session && !matches(this.#session, zones, power)) this.clear('changed');
  }

  turn(change: Change, now: () => number): Turn {
    if (change.action === 'stop') return {operation: {kind: 'turn'}, finish: attempt => {
      if (attempt.failure === undefined) {
        this.cancel();
        if (this.playing) this.#phase = 'stopped';
      }
    }};
    let next: Session | undefined;
    let play = false;
    const operation: Operation = {kind: 'pattern', render: (zones, power) => {
      const current = this.#session;
      const at = now();
      if (change.action === 'play' || change.action === 'apply') {
        const design = change.pattern;
        if (design.colors.length !== zones.length) return undefined;
        const level = Math.max(...zones.map(z => z.brightness));
        // Scale against a single reference for the entire run, including when dimmed to zero.
        const peak = design.effect === 'chase' && change.action === 'play' ? 255
          : Math.max(1, ...design.colors.flatMap(rgb));
        next = {original: zones, expected: [], power, design, level, started: at, colors: design.colors, peak};
        play = change.action === 'play';
      } else {
        if (!current || !matches(current, zones, power)) return undefined;
        if (change.action === 'restore') return current.original;
        if (change.action === 'dim') {
          next = {...current, level: Math.round(change.percent * 65535 / 100)};
          play = this.playing;
        } else {
          if (!this.playing) return undefined;
          next = {...current};
          play = current.design.loop || at - current.started < current.design.durationMs;
        }
      }
      if (change.action === 'frame' || change.action === 'play') next.colors = beamFrame(next.design, at - next.started);
      const {colors, level, peak} = next;
      next.expected = colors.map((hex, i) => hsbk(hex, level, zones[i]?.kelvin ?? 3500, peak));
      return next.expected;
    }};
    return {operation, finish: attempt => {
      if (attempt.failure === 'expired' || attempt.failure === 'stale' || attempt.failure === 'unrecorded') return;
      this.cancel();
      if (attempt.effect === 'possible') this.clear(Outcome.uncertain);
      else if (attempt.failure === 'changed') this.clear('changed');
      else if (attempt.effect !== 'sent') this.clear('unavailable');
      else {
        this.#session = next;
        this.#phase = !next ? 'idle' : play ? 'playing' : 'stopped';
      }
    }};
  }
}
