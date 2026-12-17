import type {Identity} from '@jimmie-potts/event-contracts/v2/families';
import type {CodexReadTarget} from './codex-observer.js';

type Binding = Readonly<{previousTurnId: string; generation: number}>;
type Kind = 'turn-started' | 'turn-ended' | 'turn-interrupted';
export type CodexContinuation = {
  identity: Identity;
  sessionId: string;
  turn: {status: 'known'; id: string};
  observedAtMs: number;
  event: {kind: Kind; continuation: Binding};
};
type Running = {
  id: string;
  goal: boolean;
  stop: boolean;
  interrupt: boolean;
};
// A start and its possible fallback share one immutable binding on this connection.
type Bound = {id: string; target: CodexReadTarget; binding: Binding};
type Cursor = {running: Running} | {completed: string; at: number};

const required = new Set(['turn/started', 'turn/completed', 'hook/started', 'thread/goal/updated',
  'thread/goal/cleared', 'thread/closed', 'thread/archived']);
const competing = new Set(['turn/start', 'turn/steer', 'review/start', 'thread/compact/start', 'thread/rollback',
  'thread/archive', 'thread/unsubscribe', 'thread/resume', 'thread/goal/set', 'thread/goal/clear']);
const fields = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const identifier = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_.-]{1,128}(?![\s\S])/.test(value);

/** One stream only. Retain no message bodies or goal text. Losing a candidate never invalidates another request. */
export class CodexContinuations {
  readonly #threads = new Map<string, Cursor>();
  // Replaying a predecessor or steering work can invalidate the next candidate, never the active terminal.
  readonly #terminals = new Map<string, Bound>();
  readonly #bind: (thread: string, turn: string) => CodexReadTarget | undefined;
  readonly #emit: (fact: CodexContinuation) => void;
  readonly #discard: ((thread?: string) => void) | undefined;

  constructor(bind: (thread: string, turn: string) => CodexReadTarget | undefined, emit: (fact: CodexContinuation) => void,
    discard?: (thread?: string) => void) {
    this.#discard = discard;
    this.#bind = bind;
    this.#emit = emit;
  }

  static supported(omitted: unknown): boolean {
    return omitted == null || (Array.isArray(omitted) && omitted.every(method => typeof method === 'string' && !required.has(method)));
  }

  reset(): void {this.#threads.clear(); this.#discard?.();}

  client(method: string, params: Record<string, unknown>): void {
    if (!competing.has(method)) return;
    if (!identifier(params.threadId)) {this.reset(); return;}
    const cursor = this.#threads.get(params.threadId);
    if (cursor && 'running' in cursor && (method === 'thread/goal/set' || method === 'thread/goal/clear')) {
      cursor.running.goal = false;
    } else this.#threads.delete(params.threadId);
  }

  server(method: string, params: Record<string, unknown>, now: number): void {
    if (!required.has(method)) return;
    const thread = params.threadId;
    if (!identifier(thread)) {this.reset(); return;}
    const bound = this.#terminals.get(thread);
    const cursor = this.#threads.get(thread);
    if (method === 'thread/archived' || method === 'thread/closed') {
      this.#discard?.(thread);
      this.#terminals.delete(thread);
      this.#threads.delete(thread);
      return;
    }
    const running = cursor && 'running' in cursor ? cursor.running : undefined;
    if (method === 'hook/started') {
      if (bound && params.turnId === bound.id && fields(params.run) &&
        (params.run.eventName === 'stop' || params.run.eventName === 'interrupt')) this.#terminals.delete(thread);
      if (running && params.turnId === running.id && fields(params.run)) {
        if (params.run.eventName === 'stop') running.stop = true;
        if (params.run.eventName === 'interrupt') running.interrupt = true;
      }
      return;
    }
    if (method === 'thread/goal/updated' || method === 'thread/goal/cleared') {
      if (!running) this.#threads.delete(thread);
      else running.goal = method === 'thread/goal/updated' && params.turnId === running.id &&
        fields(params.goal) && params.goal.threadId === thread && params.goal.status === 'active';
      return;
    }
    const turn = params.turn;
    if (method === 'turn/completed' && bound && fields(turn) && turn.id === bound.id && turn.rootTurnId === bound.id) {
      this.#terminals.delete(thread);
      if (turn.status === 'failed' || turn.status === 'interrupted') {
        this.#report(bound, turn.status === 'failed' ? 'turn-ended' : 'turn-interrupted', now);
      }
    }
    // A replay of the same root start must keep its binding and any hook evidence for the terminal.
    if (method === 'turn/started' && running && fields(turn) && turn.id === running.id && turn.rootTurnId === running.id &&
      turn.status === 'inProgress' && turn.clientTurnId === null) return;
    this.#threads.delete(thread);
    if (!fields(turn) || !identifier(turn.id) || turn.rootTurnId !== turn.id) return;
    if (method === 'turn/started' && turn.status === 'inProgress') {
      // The handoff is immediate. Evict older candidates without expiring work or a pending approval.
      if (this.#threads.size >= 128) {
        for (const [key, entry] of this.#threads) if ('completed' in entry && now - entry.at > 30_000) this.#threads.delete(key);
        if (this.#threads.size >= 128) return;
      }
      const next: Running = {id: turn.id, goal: false, stop: false, interrupt: false};
      this.#threads.set(thread, {running: next});
      if (!cursor || !('completed' in cursor) || cursor.completed === turn.id || turn.clientTurnId !== null ||
        now < cursor.at || now - cursor.at > 30_000) return;
      const target = this.#bind(thread, cursor.completed);
      if (!target || target.identity.sessionId !== thread || target.turnId !== cursor.completed) return;
      if (bound || this.#terminals.size >= 128) return;
      const active = {id: turn.id, target, binding: {previousTurnId: target.turnId, generation: target.generation}};
      this.#terminals.set(thread, active);
      this.#report(active, 'turn-started', now);
    } else if (method === 'turn/completed' && running && running.id === turn.id) {
      if (turn.status === 'completed' && running.stop && running.goal && !running.interrupt) {
        this.#threads.set(thread, {completed: turn.id, at: now});
      }
    }
  }

  #report({target, id, binding}: Bound, kind: Kind, observedAtMs: number): void {
    this.#emit({identity: target.identity, sessionId: target.identity.sessionId, turn: {status: 'known', id}, observedAtMs,
      event: {kind, continuation: binding}});
  }
}
