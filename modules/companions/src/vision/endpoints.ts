import {errorBody} from '@jimmie-potts/event-contracts/v2/errors';
import {coreValidator} from '@jimmie-potts/event-contracts/v2/families';
import {VISUAL_SOURCES, type Camera, type VisualEndpoint, type VisualResult, type VisualWork} from '@jimmie-potts/event-contracts/v2/visual';
import type {Command, ModuleContext, Reply, Subscription, TraceContext} from '@jimmie-potts/sdk';
import {Vision, type Inputs} from './owner.js';

type Source = {id: string; revision: number};
type Pending = {
  id: string; work: VisualWork; accepted: boolean; result?: VisualResult; finish(result?: VisualResult, uncertain?: boolean): void;
};
const schema = (family: string) => 'https://bunny.invalid/events/visual-' + family + '/2.0';

/** A helper owns one endpoint until that connection is retired. No subscription grants it general read access. */
export class VisualEndpoints implements Inputs {
  readonly owner: Vision;
  readonly #endpoints = new Map<Camera, Source>();
  readonly #pending = new Map<Camera, Pending>();
  readonly #subscriptions: Subscription[] = [];
  #closed = false;
  constructor(private readonly context: ModuleContext) {
    this.owner = new Vision(context.clock, context.scheduler, this);
  }
  async start(): Promise<void> {
    const {sdk} = this.context;
    const onOverflow = () => this.#retireAll();
    this.#subscriptions.push(await sdk.subscribe<{id: string}>('bunny.event.visual-lost.*', message => {
      if (message.source !== 'bunny/runtime/gateway' || !coreValidator().validate(message).ok) return;
      for (const [camera, route] of this.#endpoints) if (route.id === message.subject) this.#retire(camera);
    }, {onOverflow}));
    this.#subscriptions.push(await sdk.subscribe<VisualResult>('bunny.event.visual-result.*', message => {
      if (this.#closed || !coreValidator().validate(message).ok) return;
      const {camera, requestId} = message.data;
      const pending = this.#pending.get(camera);
      if (!pending || pending.id !== message.subject || message.source !== VISUAL_SOURCES[camera] ||
        pending.work.requestId !== requestId || pending.result !== undefined) return;
      pending.result = message.data;
      if (pending.accepted) pending.finish(message.data);
    }, {onOverflow}));
    this.#subscriptions.push(await sdk.respond<VisualEndpoint>('bunny.cmd.visual-endpoint.*', command => this.#register(command)));
  }
  #register(command: Command<VisualEndpoint>): Reply {
    const nowMs = this.context.clock.now();
    if (this.#closed || this.context.signal.aborted) return errorBody('unavailable');
    const checked = coreValidator().validate(command, {nowMs});
    if (!checked.ok) return {error: checked.error};
    const {camera, action, viewRevision} = command.data;
    if (VISUAL_SOURCES[camera] !== command.source) return errorBody('forbidden');
    const active = this.#endpoints.get(camera);
    if (active && (active.id !== command.subject || active.revision !== viewRevision)) return errorBody('invalid-state');
    if (action === 'disable') this.#retire(camera);
    else this.#endpoints.set(camera, {id: command.subject, revision: viewRevision});
    return {status: 'accepted'};
  }
  #retire(camera: Camera): void {
    this.#endpoints.delete(camera);
    this.owner.retire(camera);
    this.#pending.get(camera)?.finish(undefined, true);
  }
  #retireAll(): void {
    for (const camera of this.#endpoints.keys()) this.#retire(camera);
  }
  async stop(): Promise<void> {
    this.#closed = true;
    this.owner.stop();
    this.#retireAll();
    await Promise.all(this.#subscriptions.map(subscription => subscription.close()));
  }

  observe(work: VisualWork, signal: AbortSignal, parent?: TraceContext): Promise<VisualResult | undefined> {
    const {camera, requestId, eventId, deadlineAtMs} = work;
    const route = this.#endpoints.get(camera);
    const timeoutMs = deadlineAtMs - this.context.clock.now();
    if (!route || route.revision !== work.viewRevision || this.#closed || this.#pending.has(camera) ||
      timeoutMs <= 0 || signal.aborted || this.context.signal.aborted) return Promise.resolve(undefined);
    const {id} = route, {sdk} = this.context;
    const trace = parent === undefined ? {} : {parent};
    return new Promise((resolve, reject) => {
      const finish = (result?: VisualResult, uncertain = false) => {
        if (this.#pending.get(camera)?.work !== work) return;
        this.#pending.delete(camera);
        signal.removeEventListener('abort', interrupt);
        if (uncertain) reject(new Error('unconfirmed release')); else resolve(result);
      };
      const interrupt = () => {
        void sdk.request('bunny.cmd.visual-interrupt.' + id, {type: 'org.bunny.visual.interrupt.requested',
          subject: id, dataschema: schema('interrupt'), data: {eventId, camera}}, {timeoutMs: 500, ...trace}).catch(() => {});
        finish(undefined, true);
      };
      const pending: Pending = {id, work, accepted: false, finish};
      this.#pending.set(camera, pending);
      signal.addEventListener('abort', interrupt, {once: true});
      void sdk.request('bunny.cmd.visual-work.' + id, {type: 'org.bunny.visual.work.requested',
        subject: id, dataschema: schema('work'), data: work}, {requestId, timeoutMs, ...trace}).then(reply => {
        if (reply.status !== 'accepted') {finish(undefined, reply.status === 'uncertain'); return;}
        if (reply.reply.source !== VISUAL_SOURCES[camera]) {finish(undefined, true); return;}
        pending.accepted = true;
        if (pending.result !== undefined) finish(pending.result);
      }, () => finish(undefined, true));
    });
  }
}
