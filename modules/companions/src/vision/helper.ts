import {coreValidator} from '@jimmie-potts/event-contracts/v2/families';
import {errorBody, isErrorCode} from '@jimmie-potts/event-contracts/v2/errors';
import {EVENT_LIMIT_MS, VISUAL_OWNER, VISUAL_SOURCES, type Camera, type VisualInterrupt, type VisualWork} from '@jimmie-potts/event-contracts/v2/visual';
import {connectRemote, SdkError, type Command, type RemoteEndpoint, type RemoteParticipant, type Reply} from '@jimmie-potts/sdk';
import {LocalVideo, type CameraPort} from './local.js';

export type {CameraPort, LocalSample, VideoSession} from './local.js';
import {nativeVideo, type SelectedView} from './native.js';
export type {SelectedView} from './native.js';
export type HelperOptions = {
  camera: Camera; viewRevision: number; port: CameraPort;
  participant: Pick<RemoteParticipant, 'openEndpoint' | 'close'>;
  clock?: () => Reading;
};
type Reading = {wall: number; monotonic: number};
type Attempt = {eventId: string; controller: AbortController; released: Promise<void>};
const wallClock = (): Reading => ({wall: Date.now(), monotonic: performance.now()});
const schema = (family: string) => 'https://bunny.invalid/events/visual-' + family + '/2.0';
const driftMs = 25;

function publicFailure(error: unknown): SdkError {
  if (error instanceof SdkError) {
    const {code, requestId, traceId} = error.body.error;
    if (isErrorCode(code)) return new SdkError(errorBody(code, {
      ...(requestId !== undefined && /^[A-Za-z0-9_.-]{1,128}$/.test(requestId) ? {requestId} : {}),
      ...(traceId !== undefined && /^[0-9a-f]{32}$/.test(traceId) ? {traceId} : {}),
    }));
  }
  return new SdkError(errorBody('unavailable'));
}

function stable(first: Reading, next: Reading): boolean {
  const elapsed = next.monotonic - first.monotonic;
  return Number.isSafeInteger(next.wall) && next.wall >= first.wall && Number.isFinite(elapsed) && elapsed >= 0 &&
    Math.abs((next.wall - first.wall) - elapsed) <= driftMs;
}

/** The owner stamped the reply somewhere between the two local readings. */
export function clockMargin(sent: Reading, received: Reading, ownerMs: number): number | undefined {
  if (!Number.isSafeInteger(sent.wall) || !Number.isSafeInteger(ownerMs) || !stable(sent, received)) return;
  const bound = Math.max(Math.abs(sent.wall - ownerMs), Math.abs(received.wall - ownerMs)) + driftMs;
  return bound < 1000 ? bound : undefined;
}

/** The edge process owns one connection and one view. Reconnecting requires a fresh selection. */
export class VideoHelper {
  readonly closed: Promise<void>;
  readonly #read: () => Reading;
  #finished: () => void = () => {};
  #started = false;
  #stopping = false;
  #video?: LocalVideo;
  #endpoint?: RemoteEndpoint;
  #active: Attempt | undefined;
  readonly #interrupted = new Map<string, number>();
  constructor(private readonly options: HelperOptions) {
    this.#read = options.clock ?? wallClock;
    this.closed = new Promise(resolve => {this.#finished = resolve;});
  }
  async start(): Promise<void> {
    if (this.#started || this.#stopping) throw new SdkError(errorBody('invalid-state'));
    this.#started = true;
    const {participant, camera, viewRevision, port} = this.options;
    try {
      const endpoint = await participant.openEndpoint<VisualWork | VisualInterrupt>({
        family: 'visual-work', respond: command => this.#handle(command, false),
        interrupt: {family: 'visual-interrupt', respond: command => this.#handle(command, true)},
        onClosed: () => {void this.stop();},
      });
      if (this.#stopping) {await endpoint.close(); throw new Error();}
      this.#endpoint = endpoint;
      const sent = this.#read();
      const answer = await endpoint.request('visual-endpoint', {type: 'org.bunny.visual.endpoint.requested',
        dataschema: schema('endpoint'), data: {action: 'enable', camera, viewRevision}}, {timeoutMs: 1500});
      const received = this.#read();
      if (answer.status !== 'accepted') throw new SdkError({error: {...answer.error.error, requestId: answer.requestId}});
      if (this.#stopping || answer.reply.source !== VISUAL_OWNER) throw new Error();
      const margin = clockMargin(sent, received, Date.parse(answer.reply.time));
      if (margin === undefined) throw new Error();
      let previous = received, valid = true;
      this.#video = new LocalVideo(camera, viewRevision, port, {now: () => {
        const now = this.#read();
        valid = valid && stable(received, now) && stable(previous, now);
        previous = now;
        return valid ? now.wall : Number.NaN;
      }}, margin);
    } catch (error) {
      await this.stop();
      throw publicFailure(error);
    }
  }
  #handle(command: Command<VisualWork | VisualInterrupt>, interrupt: boolean): Reply {
    const endpoint = this.#endpoint, video = this.#video, {data} = command;
    if (!endpoint || command.subject !== endpoint.id || command.source !== VISUAL_OWNER || data.camera !== this.options.camera)
      return errorBody('forbidden');
    if (!video || this.#stopping) return errorBody('unavailable');
    const {wall, monotonic} = this.#read();
    const checked = coreValidator().validate(command, {nowMs: wall});
    if (!checked.ok) return {error: checked.error};
    // The interrupt queue can overtake work still waiting behind a preceding reply.
    for (const [event, until] of this.#interrupted) if (until <= monotonic) this.#interrupted.delete(event);
    if (interrupt) {
      if ('purpose' in data) return errorBody('invalid-request');
      if (this.#active?.eventId === data.eventId) this.#active.controller.abort();
      if (!this.#interrupted.has(data.eventId) && this.#interrupted.size >= 512) {
        void this.stop();
        return errorBody('capacity');
      }
      this.#interrupted.set(data.eventId, monotonic + EVENT_LIMIT_MS);
      return {status: 'accepted'};
    }
    if (!('purpose' in data) || data.viewRevision !== this.options.viewRevision) return errorBody('invalid-request');
    if (this.#interrupted.has(data.eventId)) return errorBody('cancelled');
    if (this.#active) return errorBody('capacity');
    const controller = new AbortController();
    const result = video.capture(data, controller.signal);
    const attempt: Attempt = {eventId: data.eventId, controller, released: result.then(() => {}, () => {})};
    this.#active = attempt;
    void result.then(async observation => {
      if (this.#stopping || controller.signal.aborted) return;
      const {requestId: workRequestId, ...fields} = observation;
      const timeoutMs = data.deadlineAtMs - this.#read().wall;
      if (timeoutMs <= 0) return;
      const answer = await endpoint.request('visual-result', {type: 'org.bunny.visual.result.requested',
        dataschema: schema('result'), data: {...fields, workRequestId}}, {timeoutMs, parent: command});
      if (answer.status !== 'accepted' || answer.reply.source !== VISUAL_OWNER) await this.stop();
    }).catch(() => this.stop()).finally(() => {if (this.#active === attempt) this.#active = undefined;});
    return {status: 'accepted'};
  }
  async stop(): Promise<void> {
    if (this.#stopping) return this.closed;
    this.#stopping = true;
    const active = this.#active;
    active?.controller.abort();
    // Closing the endpoint retires its route at the gateway, even on an unexpected disconnect.
    try {
      await Promise.allSettled([active?.released, this.#endpoint?.close()]);
      await this.options.participant.close().catch(() => {});
    } finally {this.#finished();}
  }
}

export type HostOptions = {
  origin: string; token: string; selection: SelectedView; executable: string;
  /** Abort on movement, loss of the selected source, changed coverage or withdrawal of authority. */
  signal: AbortSignal; permitted(): boolean;
};

/** The local host supplies its reviewed executable, private credential and current selection. No auto-start. */
export async function startSelectedVideo(options: HostOptions): Promise<VideoHelper> {
  const {signal, executable, token} = options;
  const enabled = () => !signal.aborted && options.permitted();
  const lost = new AbortController();
  const lifetime = AbortSignal.any([signal, lost.signal]);
  try {
    const origin = new URL(options.origin);
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
    if (!enabled() || !/^[\x21-\x7e]{16,512}$/.test(token) ||
      (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && loopback)) ||
      origin.username !== '' || origin.password !== '' || origin.pathname !== '/' || origin.search !== '' || origin.hash !== '')
      throw new Error();
    const selection = structuredClone(options.selection);
    const port = nativeVideo(selection, executable, () => !lifetime.aborted && enabled());
    const {camera, viewRevision} = selection;
    const participant = await connectRemote({url: origin.origin, source: VISUAL_SOURCES[camera], token, maxQueued: 4,
      lifetime: {signal: lifetime, onLost: () => lost.abort()}});
    const helper = new VideoHelper({camera, viewRevision, port, participant});
    const close = () => {void helper.stop();};
    lifetime.addEventListener('abort', close, {once: true});
    void helper.closed.then(() => lifetime.removeEventListener('abort', close));
    if (lifetime.aborted || !enabled()) {await helper.stop(); throw new Error();}
    await helper.start();
    return helper;
  } catch (error) {
    lost.abort();
    throw publicFailure(error);
  }
}
