import type {Message} from './index.js';
import {defineFamily, routedSubject} from './registry.js';

export const VISUAL_OWNER = 'bunny/modules/companions';
export const VISUAL_SOURCES = {reachy: 'bunny/parts/visual-mac', pc: 'bunny/parts/visual-windows'} as const;
export type Camera = keyof typeof VISUAL_SOURCES;
export type VisualRole = 'visual-mac' | 'visual-windows';
export function visualRole(source: string): VisualRole | undefined {
  if (source === VISUAL_SOURCES.reachy) return 'visual-mac';
  if (source === VISUAL_SOURCES.pc) return 'visual-windows';
  return undefined;
}
export const EVENT_LIMIT_MS = 5000;
export const VISUAL_LIFETIME_MS = 2000;
export const VISUAL_COOLDOWN_MS = 30000;
export type VisualPurpose = 'identity' | 'posture' | 'kitchen';
export type VisualEndpoint = {requestId: string; action: 'enable' | 'disable'; camera: Camera; viewRevision: number};
export type VisualInterrupt = {requestId: string; eventId: string; camera: Camera};
export type VisualContext = {
  camera: Camera; eventId: string; generation: number; viewRevision: number; zoneRevision: number;
  zoneId: string; purpose: VisualPurpose; candidates: string[];
};
export type VisualWork = VisualContext & {requestId: string; startedAtMs: number; deadlineAtMs: number};
export type VisualHint =
  | {purpose: 'identity'; match: 'recognized' | 'unknown'}
  | {purpose: 'posture'; posture: 'sitting' | 'standing' | 'other'}
  | {purpose: 'kitchen'; action: 'preparing' | 'cooking' | 'waiting' | 'cleaning' | 'visiting'};
export type VisualResult = VisualContext & {requestId: string} & (
  | (VisualHint & {visibility: 'clear'; sampledAtMs: number; expiresAtMs: number; uncertaintyMs: number; release: 'confirmed'})
  | {visibility: 'unknown'; reason: 'unavailable' | 'busy' | 'occluded' | 'ambiguous' | 'cancelled' | 'expired' | 'clock';
      release: 'confirmed' | 'uncertain'}
);
export type VisualReport = VisualResult & {workRequestId: string};
const subject = routedSubject('routing');
function fromHelper(message: Message): string | undefined {
  return subject(message) ?? (message.source === VISUAL_SOURCES[(message.data as {camera: Camera}).camera] ?
    undefined : 'envelope /source must own this camera');
}
function fromOwner(message: Message): string | undefined {
  return subject(message) ?? (message.source === VISUAL_OWNER ? undefined : 'envelope /source must own the request');
}
function checkWork(message: Message): string | undefined {
  const {startedAtMs, deadlineAtMs} = message.data as VisualWork;
  const sent = Date.parse(message.time);
  if (startedAtMs > sent || deadlineAtMs <= sent || deadlineAtMs - startedAtMs > EVENT_LIMIT_MS) return 'payload invalid event window';
  return fromOwner(message);
}
function checkResult(message: Message): string | undefined {
  const value = message.data as VisualResult;
  if (value.visibility === 'clear' && (value.expiresAtMs <= value.sampledAtMs + value.uncertaintyMs ||
    value.expiresAtMs - value.sampledAtMs + value.uncertaintyMs > VISUAL_LIFETIME_MS)) return 'payload invalid visual evidence window';
  return fromHelper(message);
}

export const visualFamilies = [
  defineFamily('visual-endpoint', 'command', 'org.bunny.visual.endpoint.requested', fromHelper),
  defineFamily('visual-work', 'command', 'org.bunny.visual.work.requested', checkWork),
  defineFamily('visual-interrupt', 'command', 'org.bunny.visual.interrupt.requested', fromOwner),
  defineFamily('visual-result', 'command', 'org.bunny.visual.result.requested', checkResult),
  defineFamily('visual-lost', 'occurrence', 'org.bunny.visual.endpoint-lost', message =>
    message.source === 'bunny/runtime/gateway' && message.subject === (message.data as {id: string}).id
      ? undefined : 'envelope must identify the lost visual endpoint'),
] as const;
