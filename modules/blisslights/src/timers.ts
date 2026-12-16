export const maxMinutes = 7 * 24 * 60;
export const validMinutes = (value: number) => Number.isInteger(value) && value >= 1 && value <= maxMinutes;
export type Timers = {enabled: boolean; minutes: number; startedAtMs: number | null; wakeAtMs: number | null};
export type Power = {powered: boolean; timers: Timers};
export type TimerEdit = {action: 'set-limit'; enabled: boolean; minutes: number} |
  {action: 'delay-on'; minutes: number} | {action: 'cancel-on'};
export type PowerEdit = TimerEdit | {action: 'set-power'; enabled: boolean};

export function isTimer(edit: {action: string}): edit is TimerEdit {
  return edit.action === 'set-limit' || edit.action === 'delay-on' || edit.action === 'cancel-on';
}

export function samePower(a: Power | undefined, b: Power | undefined): boolean {
  if (!a || !b) return a === b;
  return a.powered === b.powered && a.timers.enabled === b.timers.enabled && a.timers.minutes === b.timers.minutes &&
    a.timers.startedAtMs === b.timers.startedAtMs && a.timers.wakeAtMs === b.timers.wakeAtMs;
}

export function validPower(value: unknown): value is Power {
  if (value === null || typeof value !== 'object' || !('powered' in value) || typeof value.powered !== 'boolean' || !('timers' in value)) return false;
  const timers = value.timers as Timers | null;
  const time = (ms: number | null) => ms === null || (Number.isSafeInteger(ms) && ms >= 0 && ms <= 8640000000000000);
  return !!timers && typeof timers.enabled === 'boolean' && validMinutes(timers.minutes) &&
    time(timers.startedAtMs) && time(timers.wakeAtMs) && (value.powered ? timers.wakeAtMs === null : timers.startedAtMs === null);
}

export function deadline(timers: Timers): number | null {
  return timers.enabled && timers.startedAtMs !== null ? timers.startedAtMs + timers.minutes * 60000 : timers.wakeAtMs;
}

function switched(timers: Timers, powered: boolean, at: number): Power {
  return {powered, timers: {...timers, startedAtMs: powered ? at : null, wakeAtMs: null}};
}

// The simulated projector evaluates at most two transitions. No callback sends a command.
export function elapsed(state: Power, now: number): Power {
  const wake = state.timers.wakeAtMs;
  if (wake !== null && wake <= now) state = switched(state.timers, true, wake);
  const t = state.timers;
  if (state.powered && t.enabled && (t.startedAtMs === null || t.startedAtMs > now || t.startedAtMs + t.minutes * 60000 <= now))
    return switched(t, false, now);
  return state;
}

export function changedPower(state: Power, edit: PowerEdit, at: number): Power | undefined {
  if (!Number.isSafeInteger(at) || at < 0 || elapsed(state, at) !== state) return;
  const {powered, timers} = state;
  switch (edit.action) {
    case 'set-power':
      if (typeof edit.enabled !== 'boolean' || powered === edit.enabled) return;
      return switched(timers, edit.enabled, at);
    case 'set-limit':
      if (!validMinutes(edit.minutes) || typeof edit.enabled !== 'boolean' ||
          (edit.enabled === timers.enabled && edit.minutes === timers.minutes)) return;
      return elapsed({powered, timers: {...timers, enabled: edit.enabled, minutes: edit.minutes}}, at);
    case 'delay-on':
      if (powered || !validMinutes(edit.minutes)) return;
      return {powered, timers: {...timers, wakeAtMs: at + edit.minutes * 60000}};
    case 'cancel-on':
      if (powered || timers.wakeAtMs === null) return;
      return {...state, timers: {...timers, wakeAtMs: null}};
  }
}
