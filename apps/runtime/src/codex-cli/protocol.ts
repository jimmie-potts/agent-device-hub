import {Writable} from 'node:stream';
import {Receiver} from 'ws';
import {CodexRequests, requestKey} from '../read-receipts/codex-requests.js';
import type {CodexAttentionPublisher} from '../read-receipts/codex-attention-publisher.js';

// ws exports its passive frame decoder but @types/ws only declares the active endpoints.
declare module 'ws' {
  class Receiver extends Writable {
    constructor(options: {isServer: boolean; maxPayload: number; maxFragments: number; maxBufferedChunks: number});
  }
}

export const TERMINAL_VERSION = '0.163.0';
type Side = 'client' | 'server';
type Publisher = Pick<CodexAttentionPublisher, 'initialized' | 'accept' | 'gap'>;
const fields = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

function terminal(params: unknown): boolean {
  if (!fields(params) || !fields(params.clientInfo) || params.clientInfo.name !== 'codex-tui' ||
      params.clientInfo.version !== TERMINAL_VERSION || !fields(params.capabilities)) return false;
  const skip = params.capabilities.optOutNotificationMethods;
  return skip == null || (Array.isArray(skip) && skip.every(method => typeof method === 'string' && method !== 'serverRequest/resolved'));
}

/** One direction of the HTTP upgrade followed by WebSocket messages. Never writes to the connection. */
class Frames {
  readonly #receiver: Receiver;
  readonly #request: boolean;
  #head: Buffer | undefined = Buffer.alloc(0);

  constructor(request: boolean, message: (data: Buffer, binary: boolean) => void, fail: () => void) {
    this.#request = request;
    this.#receiver = new Receiver({isServer: request, maxPayload: 8 * 1024 * 1024, maxFragments: 1024, maxBufferedChunks: 4096});
    this.#receiver.on('message', message).on('error', fail).on('conclude', fail);
  }

  feed(bytes: Buffer): boolean {
    if (this.#head !== undefined) {
      const header = Buffer.concat([this.#head, bytes.subarray(0, 16384 - this.#head.length)]);
      const end = header.indexOf('\r\n\r\n');
      if (end < 0) {
        this.#head = header;
        return header.length < 16384;
      }
      const lines = header.toString('latin1', 0, end).split('\r\n');
      const first = lines.shift() ?? '';
      if (!(this.#request ? /^GET \S+ HTTP\/1\.1$/.test(first) : /^HTTP\/1\.1 101(?: |$)/.test(first)) ||
          !lines.some(line => /^upgrade:\s*websocket\s*$/i.test(line)) ||
          !lines.some(line => /^connection:\s*upgrade\s*$/i.test(line))) return false;
      bytes = bytes.subarray(end + 4 - this.#head.length);
      this.#head = undefined;
    }
    // Receiver unmasks client frames in place. Never let it touch the native pipe's buffer.
    if (bytes.length !== 0) this.#receiver.write(Buffer.from(bytes));
    return this.#receiver.errored === null;
  }

  close(): void {this.#receiver.destroy();}
}

/** Qualify the originating terminal before handing its server requests to the shared matcher. */
export class TerminalObserver {
  readonly #publisher: Publisher;
  #frames: Record<Side, Frames> | undefined;
  #initial: string | undefined;
  #requests: CodexRequests | undefined;

  constructor(publisher: Publisher) {
    this.#publisher = publisher;
    const decoder = (side: Side) => new Frames(side === 'client', (data, binary) => {
      if (!this.#frames) return;
      if (binary) {this.close(); return;}
      const rpc: unknown = JSON.parse(data.toString('utf8'));
      if (!fields(rpc) || !this.#message(side, rpc)) this.close();
    }, () => {this.close();});
    this.#frames = {client: decoder('client'), server: decoder('server')};
  }

  observe(side: Side, bytes: Buffer): void {
    try {
      if (this.#frames && !this.#frames[side].feed(bytes)) this.close();
    } catch {this.close();}
  }

  #message(side: Side, rpc: Record<string, unknown>): boolean {
    if (side === 'client') {
      if (this.#requests) return rpc.method !== 'initialize';
      if (this.#initial !== undefined || rpc.method !== 'initialize' || !terminal(rpc.params) ||
          'result' in rpc || 'error' in rpc) return false;
      this.#initial = requestKey(rpc.id);
      return this.#initial !== undefined;
    }
    if (this.#requests) {
      return !('method' in rpc) || this.#requests.observe(rpc, fields(rpc.params) ? rpc.params : {}, Date.now());
    }
    if (this.#initial === undefined) return false;
    if ('method' in rpc) return !('id' in rpc) && rpc.method !== 'serverRequest/resolved';
    if (requestKey(rpc.id) !== this.#initial || 'error' in rpc || !fields(rpc.result) ||
        typeof rpc.result.userAgent !== 'string' || rpc.result.userAgent.length === 0) return false;
    this.#requests = new CodexRequests(fact => {this.#publisher.accept(fact);});
    this.#publisher.initialized();
    return true;
  }

  close(): void {
    if (!this.#frames) return;
    this.#frames.client.close();
    this.#frames.server.close();
    this.#frames = undefined;
    this.#requests = undefined;
    this.#publisher.gap();
  }
}
