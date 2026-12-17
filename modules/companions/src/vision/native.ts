import {spawn} from 'node:child_process';
import {isAbsolute} from 'node:path';
import type {Readable, Writable} from 'node:stream';
import type {Camera, VisualHint, VisualPurpose} from '@jimmie-potts/event-contracts/v2/visual';
import type {CameraPort, LocalSample} from './local.js';

export type SelectedView = {
  camera: Camera; deviceId: string; groupId?: string; viewRevision: number; zoneRevision: number;
  zones: {zoneId: string; purposes: VisualPurpose[]}[];
};
type Mode = 'check' | VisualPurpose;
export type Launch = (mode: Mode) => {
  stdin: Writable; stdout: Readable; stop(): void;
  closed(handler: (code: number | null, signal: NodeJS.Signals | null) => void): void;
  failed(handler: () => void): void;
};
type Outcome = {ok: boolean; released: boolean; sample?: LocalSample};
type Run = {ended: Promise<Outcome>; cancel(): void};

function hintFor(value: string, purpose: VisualPurpose): VisualHint | undefined {
  if (purpose === 'identity' && (value === 'recognized' || value === 'unknown')) return {purpose, match: value};
  if (purpose === 'posture' && (value === 'sitting' || value === 'standing' || value === 'other')) return {purpose, posture: value};
  if (purpose === 'kitchen' && (value === 'cooking' || value === 'preparing' || value === 'waiting' ||
    value === 'cleaning' || value === 'visiting')) return {purpose, action: value};
  return undefined;
}

/** The child receives private device selection on a pipe. Never forward its output or diagnostics. */
function run(launch: Launch, mode: Mode, selection: string, signal: AbortSignal): Run {
  if (signal.aborted) throw new Error('cancelled');
  const child = launch(mode);
  let finish!: (value: Outcome) => void;
  const ended = new Promise<Outcome>(resolve => {finish = resolve;});
  let data = '', closed = false, interrupted = false;
  const cancel = () => {
    if (closed || interrupted) return;
    interrupted = true;
    try {child.stop();} catch { /* Only close confirms exit. */ }
  };
  const settle = (value: Outcome) => {
    if (closed) return;
    closed = true;
    signal.removeEventListener('abort', cancel);
    finish(value);
  };
  child.closed((code, reason) => {
    if (!interrupted && reason === null && code === 4 && mode !== 'check' && data === '') {
      settle({ok: true, released: true});
      return;
    }
    if (interrupted || reason !== null || code !== 0) {
      settle({ok: false, released: reason === null && code === 2});
      return;
    }
    if (mode === 'check') {settle({ok: data === '', released: true}); return;}
    const match = /^(\d{1,15}) ([a-z]+)\n$/.exec(data);
    const sampledAtMs = Number(match?.[1]), hint = hintFor(match?.[2] ?? '', mode);
    if (match?.[0] !== data || !hint || !Number.isSafeInteger(sampledAtMs)) {settle({ok: false, released: true}); return;}
    settle({ok: true, released: true, sample: {sampledAtMs, hint}});
  });
  child.failed(() => {cancel(); settle({ok: false, released: false});});
  child.stdin.on('error', cancel);
  child.stdout.on('error', cancel);
  child.stdout.on('data', (bytes: Buffer) => {
    if (closed || interrupted) return;
    if (data.length + bytes.length > 32) {cancel(); return;}
    data += bytes.toString('latin1');
  });
  signal.addEventListener('abort', cancel, {once: true});
  child.stdin.end(selection);
  return {ended, cancel};
}

const validId = (value: string) => value.trim().length > 0 && Buffer.byteLength(value) <= 2048 && !/[\r\n\0]/.test(value);

/** A private local selection, never an arbitrary command, implicit camera or remote device path. */
export function selectedVideo(selected: SelectedView, permitted: () => boolean, launch: Launch): CameraPort {
  const {camera, deviceId, groupId, viewRevision, zoneRevision, zones} = structuredClone(selected);
  if ((camera !== 'pc' && camera !== 'reachy') || !validId(deviceId) || (camera === 'pc' ? groupId === undefined || !validId(groupId) : groupId !== undefined) ||
    !Number.isSafeInteger(viewRevision) || viewRevision < 0 || !Number.isSafeInteger(zoneRevision) || zoneRevision < 0 ||
    zones.length === 0 || zones.length > 32 || new Set(zones.map(zone => zone.zoneId)).size !== zones.length ||
    zones.some(zone => !/^[a-z0-9-]{1,128}$/.test(zone.zoneId) || zone.purposes.length === 0 ||
      zone.purposes.some(purpose => !['identity', 'posture', 'kitchen'].includes(purpose)))) throw new Error('invalid selection');
  const input = deviceId + '\n' + (groupId === undefined ? '' : groupId + '\n');
  return {
    permitted: work => permitted() && work.camera === camera && work.viewRevision === viewRevision &&
      work.zoneRevision === zoneRevision && zones.some(zone => zone.zoneId === work.zoneId && zone.purposes.includes(work.purpose)),
    idle: async signal => permitted() && (await run(launch, 'check', input, signal).ended).ok,
    openVideo: (signal, purpose) => {
      let active: Run | undefined, closed = false;
      const valid = () => !closed && !signal.aborted && permitted();
      return Promise.resolve({
        valid: () => Promise.resolve(valid()),
        sample: async stop => {
          if (!valid() || active) return;
          active = run(launch, purpose, input, AbortSignal.any([stop, signal]));
          const result = await active.ended;
          if (!result.ok) throw new Error('unavailable');
          return result.sample;
        },
        close: async () => {
          closed = true;
          active?.cancel();
          return !active || (await active.ended).released;
        },
      });
    },
  };
}

/** Startup and construction never launch a helper. Only the matching OS may serve an approved view. */
export function nativeVideo(selected: SelectedView, executable: string, permitted: () => boolean): CameraPort {
  if (!isAbsolute(executable) || process.platform !== (selected.camera === 'reachy' ? 'darwin' : 'win32')) throw new Error('unsupported host');
  return selectedVideo(selected, permitted, mode => {
    const child = spawn(executable, ['--' + mode], {shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore']});
    return {stdin: child.stdin, stdout: child.stdout, stop: () => {child.kill('SIGKILL');},
      closed: handler => {child.once('close', handler);}, failed: handler => {child.once('error', handler);}};
  });
}
