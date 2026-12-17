import {isTimer, type Timers, type Power, type TimerEdit} from './timers.js';
import type {LibraryEdit, Look} from './effects.js';
export const target = 'sky-lite';
export const helper = 'bunny/parts/blisslights-mac';
export const owner = 'bunny/modules/blisslights';
export const controlKey = 'bunny.cmd.blisslights-control.' + target;
export const workKey = 'bunny.cmd.blisslights-work.' + target;
export const resultKey = 'bunny.event.blisslights-result.' + target;
export const settingsResult = 'https://bunny.invalid/events/blisslights-result/2.1';
export const settingsState = 'https://bunny.invalid/events/blisslights-state/2.1';
export const lightingControl = 'https://bunny.invalid/events/blisslights-control/2.1';
export const lightingWork = 'https://bunny.invalid/events/blisslights-work/2.1';
export const effectControl = 'https://bunny.invalid/events/blisslights-control/2.2';
export const effectWork = 'https://bunny.invalid/events/blisslights-work/2.2';
export const timerControl = 'https://bunny.invalid/events/blisslights-control/2.5';
export const timerWork = 'https://bunny.invalid/events/blisslights-work/2.5';
export const timerState = 'https://bunny.invalid/events/blisslights-state/2.5';
export const timerResult = 'https://bunny.invalid/events/blisslights-result/2.5';
export const libraryControl = 'https://bunny.invalid/events/blisslights-control/2.4';
export const libraryState = 'https://bunny.invalid/events/blisslights-state/2.4';
export const levelControl = 'https://bunny.invalid/events/blisslights-control/2.3';
export const levelWork = 'https://bunny.invalid/events/blisslights-work/2.3';
export const simulatedResult = 'https://bunny.invalid/events/blisslights-result/2.3';
export const simulatedState = 'https://bunny.invalid/events/blisslights-state/2.3';
export const layerState = 'https://bunny.invalid/events/blisslights-state/2.2';
export const schema = (family: string) => 'https://bunny.invalid/events/' + family + '/2.0';
export const actions = ['refresh', 'pause', 'resume'] as const;
export type Action = typeof actions[number];
export const failures = ['unavailable', 'expired', 'invalid-state', 'duplicate-conflict', 'uncertain-result'] as const;
export type Settings = {
  red: number; green: number; blue: number; stars: number; motor: number; brightness: number; breathing: number;
};
export function rotationOf(settings: Settings, powered?: boolean): 'unknown' | 'rotating' | 'paused' {
  const {red, green, blue, stars, motor, brightness, breathing} = settings;
  if (powered === false || (red === 0 && green === 0 && blue === 0 && stars === 0) || brightness === 0 || breathing !== 0) return 'unknown';
  return motor === 0 ? 'paused' : 'rotating';
}
// A 2.0 helper or a retained reading from before the upgrade only reports rotation.
export type Reading = {powered?: boolean; timers?: Timers; rotation: ReturnType<typeof rotationOf>; resumable: boolean; observedAtMs: number; settings?: Settings};
export type Result = Reading | {code: typeof failures[number]};
export type Work = {action: Action} | EditWork;
export type Report = {requestId: string; result: Reading | {error: {code: typeof failures[number]; retryable: boolean}}};
export type Control = ({action: Action} | Edit | LibraryEdit) & {expectedConfigurationRevision: number; expectedGeneration: {epoch: string; sequence: number}};
export const freshMs = 120_000;
export type State = {
  id: string; revision: number; configurationRevision: number; generation: Control['expectedGeneration'];
  effects?: Look[];
  previous?: Layers;
  observationRevision: number; reading: Reading | null; available: boolean; pending: boolean; uncertain: boolean; simulated: boolean;
};

export type Lighting = Pick<Settings, 'red' | 'green' | 'blue' | 'stars' | 'brightness'>;
export type Layers = Omit<Lighting, 'brightness'>;
export function hasColor(s: Layers): boolean {return s.red + s.green + s.blue > 0;}
export function remember(s: Layers, previous?: Layers): Layers {
  const {red, green, blue} = hasColor(s) || !previous ? s : previous;
  return {red, green, blue, stars: s.stars > 0 ? s.stars : previous?.stars ?? 0};
}
export type Edit = TimerEdit | {action: 'set-power'; enabled: boolean} | {action: 'set-motor'; motor: number} | {action: 'apply'; lighting: Lighting} | {action: 'set-breathing'; enabled: boolean};
export type EditWork = (Exclude<Edit, TimerEdit> | (TimerEdit & {expectedPower: Power; effectiveAtMs: number})) & {expected: Settings; observedAtMs: number};

export function supportsBreathing(s: Settings): boolean {
  return hasColor(s) && s.stars > 0 && s.motor > 0 && s.brightness >= 1 && s.brightness <= 3 &&
    (s.breathing === 0 || s.breathing === 1);
}

export function intended(s: Settings, edit: Edit): Settings | undefined {
  if (isTimer(edit) || edit.action === 'set-power') return {...s};
  if (edit.action === 'set-motor') {
    if (!editable(s) || s.motor === 0 || !Number.isInteger(edit.motor) ||
        edit.motor < 1 || edit.motor > 255 || edit.motor === s.motor) return;
    return {...s, motor: edit.motor};
  }
  if (edit.action === 'apply') return edited(s, edit.lighting);
  if (edit.action !== 'set-breathing' || typeof edit.enabled !== 'boolean' || !supportsBreathing(s)) return;
  const breathing = edit.enabled ? 1 : 0;
  return s.breathing === breathing ? undefined : {...s, breathing};
}

export function lightingOf({red, green, blue, stars, brightness}: Lighting): Lighting {
  return {red, green, blue, stars, brightness};
}
export function bytes(s: Settings): number[] {
  return [s.red, s.green, s.blue, s.stars, s.motor, s.brightness, s.breathing];
}
export function sameEffect(a: Settings, b: Settings): boolean {
  const other = bytes(b);
  return bytes(a).every((v, i) => v === other[i]);
}
export function editable(s: Settings): boolean {
  return rotationOf(s) !== 'unknown' && s.brightness >= 1 && s.brightness <= 3;
}
export function edited(s: Settings, lighting: Lighting): Settings | undefined {
  const next = {...s, ...lightingOf(lighting)};
  if (!editable(s) || !editable(next) || sameEffect(s, next) ||
      !bytes(next).every(n => Number.isInteger(n) && n >= 0 && n <= 255)) return;
  return next;
}
