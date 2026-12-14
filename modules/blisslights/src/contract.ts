export const target = 'sky-lite';
export const helper = 'bunny/parts/blisslights-mac';
export const owner = 'bunny/modules/blisslights';
export const controlKey = 'bunny.cmd.blisslights-control.' + target;
export const workKey = 'bunny.cmd.blisslights-work.' + target;
export const resultKey = 'bunny.event.blisslights-result.' + target;
export const settingsResult = 'https://bunny.invalid/events/blisslights-result/2.1';
export const settingsState = 'https://bunny.invalid/events/blisslights-state/2.1';
export const schema = (family: string) => 'https://bunny.invalid/events/' + family + '/2.0';
export const actions = ['refresh', 'pause', 'resume'] as const;
export type Action = typeof actions[number];
export const failures = ['unavailable', 'expired', 'invalid-state', 'duplicate-conflict', 'uncertain-result'] as const;
export type Settings = {
  red: number; green: number; blue: number; stars: number; motor: number; brightness: number; breathing: number;
};
export function rotationOf(settings: Settings): 'unknown' | 'rotating' | 'paused' {
  const {red, green, blue, stars, motor, brightness, breathing} = settings;
  if ((red === 0 && green === 0 && blue === 0 && stars === 0) || brightness === 0 || breathing !== 0) return 'unknown';
  return motor === 0 ? 'paused' : 'rotating';
}
// A 2.0 helper or a retained reading from before the upgrade only reports rotation.
export type Reading = {rotation: ReturnType<typeof rotationOf>; resumable: boolean; observedAtMs: number; settings?: Settings};
export type Result = Reading | {code: typeof failures[number]};
export type Work = {action: Action};
export type Report = {requestId: string; result: Reading | {error: {code: typeof failures[number]; retryable: boolean}}};
export type Control = Work & {expectedConfigurationRevision: number; expectedGeneration: {epoch: string; sequence: number}};
export const freshMs = 120_000;
export type State = {
  id: string; revision: number; configurationRevision: number; generation: Control['expectedGeneration'];
  observationRevision: number; reading: Reading | null; available: boolean; pending: boolean; uncertain: boolean; simulated: boolean;
};
