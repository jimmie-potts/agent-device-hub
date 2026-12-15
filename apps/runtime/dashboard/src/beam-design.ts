import {mix, type BeamPattern} from '@jimmie-potts/event-contracts/v2/beam';

export type Preset = 'Bands' | 'Gradient' | 'Repeat';
export type Palette = [string, string, string];
export const seed: Palette = ['#ff614b', '#ffcb62', '#7265ff'];
export function preset(count: number, kind: Preset, palette: Palette, width: number): string[] {
  return Array.from({length: count}, (_, i) => {
    if (kind === 'Gradient') return mix(palette[0], palette[1], i / Math.max(1, count - 1));
    return palette[kind === 'Bands' ? Math.min(2, Math.floor(i / width)) : Math.floor(i / width) % 3] ?? palette[0];
  });
}
export function initialDesign(count: number): BeamPattern {
  return {colors: preset(count, 'Gradient', seed, 1), start: 0, end: count - 1, effect: 'still',
    durationMs: 5000, reverse: false, loop: true, flipped: false};
}
export function paint(colors: readonly string[], a: number, b: number, brush: string): string[] {
  return colors.map((v, i) => i >= Math.min(a, b) && i <= Math.max(a, b) ? brush : v);
}

type History = {past: BeamPattern[]; current: BeamPattern; future: BeamPattern[]};
type Edit = 'undo' | 'redo' | {change: Partial<BeamPattern>; extendStroke?: boolean};
export function revise({past, current, future}: History, edit: Edit): History {
  if (edit === 'undo') {
    const previous = past.at(-1);
    return previous ? {past: past.slice(0, -1), current: previous, future: [current, ...future]} : {past, current, future};
  }
  if (edit === 'redo') {
    const next = future[0];
    return next ? {past: [...past, current], current: next, future: future.slice(1)} : {past, current, future};
  }
  return {past: edit.extendStroke === true ? past : [...past.slice(-49), current], current: {...current, ...edit.change}, future: []};
}
