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
  readonly #report: (coverage: Coverage) => void;
  readonly #queue: CodexAttention[] = [];
  #enrollment: Enrollment | undefined;
  #ready = false;
  #lost = false;
  #sending = false;
  #closed = false;

  constructor(path: string, report: (coverage: Coverage) => void) {
    this.#report = report;
    void enroll(path).then(enrollment => {
      if (this.#closed) return;
      if (!enrollment) {this.gap(); return;}
      this.#enrollment = enrollment;
      this.#start();
    }, () => {this.gap();});
  }

  initialized(): void {this.#ready = true; this.#start();}

  gap(): void {
    this.#lost = true;
    if (!this.#closed) this.#report('degraded');
  }

  close(): void {this.#closed = true; this.#queue.length = 0;}

  accept(fact: CodexAttention): void {
    if (this.#closed || !this.#ready) return;
    if (this.#queue.length >= 256) {this.gap(); return;}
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
      const {key, draft} = lifecycleMessage({identity: {...feed, sessionId}, parent: {status: 'unknown'},
        ordering: {status: 'unknown'}, turn, observedAtMs, event});
      const message = prepareMessage(source, draft, {now: () => observedAtMs});
      for (let backoff = 200; !this.#closed; backoff = Math.min(2000, backoff * 2)) {
        const remaining = observedAtMs + 30_000 - Date.now();
        if (remaining <= 0) {this.gap(); break;}
        const result = await publishOnce({source, token, url, timeoutMs: Math.min(2400, remaining)}, key, message);
        if (this.#closed) return;
        if (result.status === 'published') {
          if (!this.#lost) this.#report('published');
          break;
        }
        this.#report('degraded');
        if (!result.error.error.retryable) {this.gap(); break;}
        await delay(backoff, undefined, {ref: false});
      }
    }
  }
}
