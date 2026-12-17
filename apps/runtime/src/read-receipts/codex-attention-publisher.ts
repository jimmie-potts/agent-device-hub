import type {CodexContinuation} from './codex-continuations.js';
import {setTimeout as delay} from 'node:timers/promises';
import {prepareMessage, publishOnce} from '@jimmie-potts/sdk';
import {sourceOf} from '../hook/adapter.js';
import {lifecycleMessage} from '../hook/observation.js';
import {readProducer, type Producer} from '../hook/producer.js';
import type {CodexAttention} from './codex-requests.js';

export type Coverage = 'observing' | 'published' | 'degraded';
type LocalFeed = {provider: 'codex'; client: 'local'; hostId: string; sourceId: string};
type Enrollment = {producer: Producer; feed: LocalFeed};

/** Reuse local hook intake. A receipt token, remote producer or another provider cannot opt in. */
async function enroll(path: string): Promise<Enrollment | undefined> {
  const producer = await readProducer(path);
  if (!producer || !producer.edge.startsWith('http://127.0.0.1:') ||
      Object.keys(producer.configuration).sort().join(',') !== 'client,hostId,provider,sourceId') return undefined;
  const local = sourceOf(producer.configuration, 'PermissionRequest');
  if (!local) return undefined;
  const {provider, client, hostId, sourceId} = local;
  if (provider !== 'codex' || client !== 'local') return undefined;
  return {producer, feed: {provider, client, hostId, sourceId}};
}

/** One bounded FIFO per connection. Only observations can repeat, with the same message, trace and semantic identity. */
export class CodexAttentionPublisher {
  readonly enrollment: Promise<void>;
  readonly #report: (coverage: Coverage) => void;
  #queue: CodexAttention[] = [];
  // A pair shares its binding by reference only inside this observer. An unsent start cannot arm an end.
  readonly #dispatched = new WeakSet<object>();
  // A degraded connection can still finish its own requests. Never take over a fallback hint mid-turn.
  readonly #admitted = new Set<string>();
  #enrollment: Enrollment | undefined;
  #ready = false;
  #lost = false;
  #sending = false;
  #sendingStart: CodexAttention | undefined;
  #closed = false;

  constructor(path: string, report: (coverage: Coverage) => void) {
    this.#report = report;
    this.enrollment = enroll(path).then(enrollment => {
      if (this.#closed || this.#lost) return;
      if (!enrollment) {this.gap(); return;}
      this.#enrollment = enrollment;
    }, () => {this.gap();});
  }

  initialized(): void {
    // Never wait on file access in the native path or switch owners after the handshake.
    if (!this.#enrollment || this.#lost) {this.gap(); return;}
    this.#ready = true;
    this.#start();
  }

  discardStarts(thread?: string): void {
    // A start in backoff is no longer in the queue. A lost binding must also prevent its next attempt.
    if (thread === undefined || this.#sendingStart?.sessionId === thread) this.#sendingStart = undefined;
    this.#queue = this.#queue.filter(({event, sessionId}) => !(event.kind === 'turn-started' &&
      ('continuation' in event || 'resume' in event) && (thread === undefined || thread === sessionId)));
  }

  gap(): void {
    if (this.#lost) return;
    this.#lost = true;
    this.discardStarts();
    if (!this.#closed) this.#report('degraded');
  }

  close(): void {this.#closed = true; this.#queue.length = 0; this.#admitted.clear();}

  /** Reading a completed turn grants no lifecycle authority. Match the two independently enrolled feeds. */
  continueTurn(fact: CodexContinuation): void {
    if (this.#closed || !this.#ready || !this.#enrollment || (this.#lost && fact.event.kind === 'turn-started')) return;
    const {identity, sessionId, turn, observedAtMs, event} = fact;
    const {feed} = this.#enrollment;
    if (identity.provider !== feed.provider || identity.client !== feed.client || identity.hostId !== feed.hostId ||
      identity.sourceId !== feed.sourceId || identity.sessionId !== sessionId) return;
    if (this.#queue.length >= 256) {this.gap(); return;}
    this.#queue.push({sessionId, turn, observedAtMs, event});
    this.#start();
  }

  accept(fact: CodexAttention): void {
    if (this.#closed || !this.#ready) return;
    const {event} = fact;
    if (!('attention' in event) || event.attention.status !== 'known') return;
    if (!this.#enrollment || this.#queue.length >= 256) {this.gap(); return;}
    const {id} = event.attention;
    if (event.kind === 'attention-resolved') {
      if (!this.#admitted.delete(id)) return;
    } else {
      if (this.#lost) return;
      this.#admitted.add(id);
    }
    this.#queue.push(fact);
    this.#start();
  }

  #start(): void {
    if (this.#closed || !this.#ready || !this.#enrollment || this.#sending) return;
    if (this.#queue.length === 0) {
      if (!this.#lost) this.#report('observing');
      return;
    }
    this.#sending = true;
    void this.#drain(this.#enrollment).catch(() => {this.gap();}).finally(() => {
      this.#sending = false;
      if (this.#queue.length > 0) this.#start();
    });
  }

  async #drain({producer, feed}: Enrollment): Promise<void> {
    const {source, token, edge: url} = producer;
    while (!this.#closed && this.#queue.length > 0) {
      const fact = this.#queue.shift();
      if (!fact) break;
      const {sessionId, observedAtMs, event, turn} = fact;
      const binding = 'continuation' in event ? event.continuation : 'resume' in event ? event.resume : undefined;
      if (binding && event.kind !== 'turn-started' && !this.#dispatched.delete(binding)) continue;
      const {key, draft} = lifecycleMessage({identity: {...feed, sessionId}, parent: {status: 'unknown'},
        ordering: {status: 'unknown'}, turn, observedAtMs, event});
      const message = prepareMessage(source, draft, {now: () => observedAtMs});
      const start = event.kind === 'turn-started' ? binding : undefined;
      this.#sendingStart = start ? fact : undefined;
      for (let backoff = 200; !this.#closed; backoff = Math.min(2000, backoff * 2)) {
        if (start && this.#sendingStart !== fact) break;
        const remaining = observedAtMs + 30_000 - Date.now();
        if (remaining <= 0) {this.gap(); break;}
        const result = await publishOnce({source, token, url, timeoutMs: Math.min(2400, remaining)}, key, message);
        if (this.#closed) return;
        if (start && result.status !== 'rejected') this.#dispatched.add(start);
        if (result.status === 'published') {
          if (!this.#lost) this.#report('published');
          break;
        }
        if (!result.error.error.retryable) {this.gap(); break;}
        // Retry still owns the observation. Yielding to hooks now would duplicate the next request.
        if (!this.#lost) this.#report('observing');
        await delay(backoff, undefined, {ref: false});
      }
      this.#sendingStart = undefined;
    }
  }
}
