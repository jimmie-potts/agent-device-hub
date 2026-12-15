/** Private pattern format. Zone numbers in the contract are zero based, in wire order. */
export type BeamPattern = {
  colors: string[];
  start: number;
  end: number;
  effect: 'still' | 'chase' | 'fade' | 'scroll';
  durationMs: number;
  reverse: boolean;
  loop: boolean;
  flipped: boolean;
};
export type NamedPattern = {name: string; pattern: BeamPattern};
export type BeamLibrary = {id: 'patterns'; revision: number; designs: NamedPattern[]};
export type BeamLibrarySet = {requestId: string; expectedRevision: number; designs: NamedPattern[]};
export type PatternControl = {action: 'apply' | 'play'; pattern: BeamPattern} | {action: 'stop' | 'restore'};
export type PatternStatus = {phase: 'idle' | 'playing' | 'stopped' | 'changed' | 'unavailable' | 'uncertain'; canRestore: boolean};
export const maxDesigns = 24;
export const validSelection = (p: BeamPattern): boolean => p.start <= p.end && p.end < p.colors.length;

export function rgb(hex: string): number[] {
  const value = Number.parseInt(hex.slice(1), 16);
  return [value >> 16, (value >> 8) & 255, value & 255];
}
export function mix(left: string, right: string, t: number): string {
  const to = rgb(right);
  return '#' + rgb(left).map((v, i) => Math.round(v + ((to[i] ?? v) - v) * t).toString(16).padStart(2, '0')).join('');
}

/** The visible result depends on elapsed time, never the number of callbacks delivered. */
export function beamFrame(p: BeamPattern, elapsedMs: number): string[] {
  const {start, end, effect, colors} = p;
  if (effect === 'still') return colors.slice();
  const length = end - start + 1;
  const cycles = Math.max(0, elapsedMs / p.durationMs);
  const phase = p.loop ? cycles % 1 : Math.min(1, cycles);
  const offset = phase * (p.loop ? length : length - 1);
  const head = p.reverse ? length - 1 - offset : offset;
  const wrap = (n: number): number => (n % length + length) % length;
  return colors.map((color, index) => {
    if (index < start || index > end) return color;
    if (effect === 'fade') return mix(color, '#000000', 0.38 * (1 - Math.cos(phase * Math.PI * 2)));
    if (effect === 'chase') {
      const distance = Math.abs(index - start - head);
      const near = p.loop ? Math.min(distance, length - distance) : distance;
      return mix(color, '#ffffff', Math.max(0, 1 - near / 2.5));
    }
    const source = wrap(index - start + (p.reverse ? offset : -offset));
    const from = Math.floor(source);
    return mix(colors[start + from] ?? color, colors[start + (from + 1) % length] ?? color, source - from);
  });
}
