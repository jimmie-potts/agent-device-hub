import type {Identity} from '@jimmie-potts/event-contracts/v2/families';

export type ResumeTarget = {identity: Identity; previous?: {generation: number; previousTurnId: string}};
type Fields = Record<string, unknown>;
type Pending = {method: string; thread?: string; at: number};
type Activation = {
  at: number; key: string; confirmed: boolean; goal: boolean; active: boolean;
  start?: {id: string; at: number; target: ResumeTarget};
};
const fields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_.-]{1,128}(?![\s\S])/.test(value);
const current = (since: number, now: number) => now >= since && now - since < 30_000;
const held = (status: unknown) => status === 'paused' || status === 'blocked';

/** A goal can be activated before the client loads its thread. Neither success alone means work. */
export class CodexResumes {
  readonly #pending = new Map<string, Pending>();
  // A prompt may predate activation and even a synced-copy reset. Keep only its request key
  // and thread until the matching response. An oversized request has no trustworthy thread.
  readonly #starts = new Map<string, string | undefined>();
  readonly #roots = new Set<string>();
  readonly #held = new Set<string>();
  readonly #armed = new Map<string, Activation>();
  readonly #seen = new Set<string>();
  readonly #bind: (thread: string) => ResumeTarget | undefined;
  readonly #start: (target: ResumeTarget, turn: string, at: number) => void;

  constructor(bind: (thread: string) => ResumeTarget | undefined, start: (target: ResumeTarget, turn: string, at: number) => void) {
    this.#bind = bind;
    this.#start = start;
  }

  reset(): void {
    this.#pending.clear();
    this.#roots.clear();
    this.#held.clear();
    this.#armed.clear();
  }

  competing(thread: string, method: string): void {
    const closing = method === 'thread/archive' || method === 'thread/unsubscribe';
    if (closing || method === 'thread/resume') this.#roots.delete(thread);
    if (closing || method === 'thread/goal/clear') this.#held.delete(thread);
    if (method !== 'thread/resume' || this.#armed.get(thread)?.start) this.#armed.delete(thread);
    if (closing) {
      for (const [key, request] of this.#pending) if (request.thread === thread) this.#pending.delete(key);
    }
  }

  #remember(thread: string | undefined, turn: unknown): boolean {
    if (!fields(turn) || !id(turn.id) || this.#seen.size >= 65_536) return false;
    this.#seen.add(turn.id);
    if (thread !== undefined && this.#armed.get(thread)?.start?.id === turn.id) this.#armed.delete(thread);
    return true;
  }

  // These requests can return an in-progress turn before its start notification. Request
  // keys are unique and bounded by the observer, including across a copy gap.
  trackStart(key: string, method: string, thread?: unknown): void {
    if (method !== 'turn/start' && method !== 'review/start') return;
    if (!id(thread)) this.#armed.clear();
    this.#starts.set(key, id(thread) ? thread : undefined);
  }

  request(key: string, method: string, params: Fields, now: number): void {
    if (!['thread/start', 'thread/resume', 'thread/goal/set', 'thread/goal/get'].includes(method)) return;
    for (const [k, p] of this.#pending) if (!current(p.at, now)) this.#pending.delete(k);
    if (this.#pending.size >= 256) {this.reset(); return;}
    if (method === 'thread/start') {this.#pending.set(key, {method, at: now}); return;}
    const thread = params.threadId;
    if (!id(thread)) return;
    if (method === 'thread/resume') {
      for (const [k, load] of this.#pending) {
        if (load.thread === thread && load.method === method) {
          this.#pending.delete(k);
          this.#armed.delete(thread);
          return;
        }
      }
    }
    if (method === 'thread/goal/set') {
      if (!this.#held.delete(thread) || params.status !== 'active' || params.objective != null || params.tokenBudget != null ||
        [...this.#starts.values()].some(other => other === undefined || other === thread) ||
        this.#armed.size >= 128) return;
      this.#armed.set(thread, {key, at: now, confirmed: false, active: false, goal: false});
    }
    this.#pending.set(key, {thread, method, at: now});
  }

  reply(key: string, result: unknown, now: number, refused: boolean): void {
    if (this.#starts.has(key)) {
      // A malformed success cannot release the prompt fence.
      if (refused || fields(result) && this.#remember(this.#starts.get(key), result.turn)) this.#starts.delete(key);
      return;
    }
    const pending = this.#pending.get(key);
    if (!pending) return;
    this.#pending.delete(key);
    const valid = fields(result) && current(pending.at, now);
    const {thread, method} = pending;
    if (method === 'thread/start' || method === 'thread/resume') {
      const root = valid && result.thread;
      if (!fields(root) || !id(root.id) || (thread !== undefined && root.id !== thread) || root.source !== 'vscode' ||
        root.parentThreadId !== null || !fields(root.status) || root.status.type !== 'idle' || this.#roots.size >= 128) {
        if (thread !== undefined) this.#armed.delete(thread);
        return;
      }
      // The load may race a buffered start. Reject a replay in either order without
      // keeping any goal, message or tool data from the loaded thread.
      const rootId = root.id;
      if (root.turns !== undefined && (!Array.isArray(root.turns) || !root.turns.every((turn: unknown) => this.#remember(rootId, turn)))) {
        this.#armed.delete(root.id);
        return;
      }
      this.#roots.add(root.id);
      this.#commit(root.id, now);
      return;
    }
    if (thread === undefined) return;
    const goal = valid && result.goal;
    if (method === 'thread/goal/get') {
      if (fields(goal) && goal.threadId === thread && held(goal.status) && this.#held.size < 128) this.#held.add(thread);
      return;
    }
    const activation = this.#armed.get(thread);
    if (activation?.key !== key) return;
    if (!fields(goal) || goal.threadId !== thread || goal.status !== 'active') {this.#armed.delete(thread); return;}
    activation.confirmed = true;
    this.#commit(thread, now);
  }

  server(method: string, params: Fields, now: number): void {
    const thread = params.threadId;
    if (!id(thread)) return;
    if (method === 'thread/closed' || method === 'thread/archived') {this.competing(thread, 'thread/archive'); return;}
    if (method === 'thread/goal/cleared') {this.competing(thread, 'thread/goal/clear'); return;}
    const activation = this.#armed.get(thread);
    if (method === 'thread/goal/updated') {
      const goal = params.goal;
      if (fields(goal) && goal.threadId === thread && held(goal.status) && this.#held.size < 128) this.#held.add(thread);
      else this.#held.delete(thread);
      if (activation && params.turnId === null && fields(goal) && goal.threadId === thread && goal.status === 'active') {
        activation.goal = true;
      } else this.#armed.delete(thread);
    }
    if (method === 'turn/started' || method === 'turn/completed') {
      const turn = params.turn;
      if (!fields(turn) || !id(turn.id) || this.#seen.has(turn.id) || this.#seen.size >= 65_536) {
        this.#armed.delete(thread);
        return;
      }
      this.#seen.add(turn.id);
      if (!activation) return;
      const loaded = this.#roots.has(thread) || [...this.#pending.values()].some(load =>
        load.method === 'thread/resume' && load.thread === thread && current(load.at, now));
      const target = loaded ? this.#bind(thread) : undefined;
      if (method !== 'turn/started' || !activation.goal || !activation.active || activation.start ||
        !target || target.identity.sessionId !== thread || target.previous?.previousTurnId === turn.id ||
        turn.rootTurnId !== turn.id || turn.clientTurnId !== null || turn.status !== 'inProgress') {
        this.#armed.delete(thread);
        return;
      }
      activation.start = {id: turn.id, at: now, target};
      this.#commit(thread, now);
    }
    if (!activation) return;
    if (method === 'thread/status/changed') {
      if (fields(params.status) && params.status.type === 'active') activation.active = true;
      else if (activation.active) this.#armed.delete(thread);
    }
    if (method === 'hook/started' && (!fields(params.run) || params.run.eventName !== 'sessionStart')) this.#armed.delete(thread);
  }

  #commit(thread: string, now: number): void {
    const activation = this.#armed.get(thread);
    if (!activation?.start || !activation.confirmed || !this.#roots.has(thread)) return;
    this.#armed.delete(thread);
    if (!current(activation.at, now)) return;
    const {target, id: turn, at} = activation.start;
    this.#start(target, turn, at);
  }
}
