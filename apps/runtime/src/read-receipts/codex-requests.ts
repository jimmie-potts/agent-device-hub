import {randomUUID} from 'node:crypto';
import type {LifecycleObservation} from '@jimmie-potts/event-contracts/v2/families';

/** RPC IDs are typed and scoped to one connection. Client and server own separate ID spaces. */
export const requestKey = (value: unknown): string | undefined => typeof value === 'number' && Number.isSafeInteger(value) ? `n:${value}`
  : typeof value === 'string' && value.length > 0 && value.length <= 128 ? `s:${value}` : undefined;

export type CodexAttention = Pick<LifecycleObservation, 'turn' | 'event' | 'observedAtMs'> & {sessionId: string};
type Target = {sessionId: string; turn: {status: 'known'; id: string}; attention: {status: 'known'; id: string}};
const identifier = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_.-]{1,128}(?![\s\S])/.test(value);

function routed(method: string, params: Record<string, unknown>) {
  switch (method) {
    case 'item/commandExecution/requestApproval':
    case 'item/fileChange/requestApproval':
    case 'item/permissions/requestApproval': return 'attention-approval';
    case 'item/tool/requestUserInput':
      return params.isBlocking === true ? 'attention-input' : params.isBlocking === false ? 'question-continuing' : undefined;
    case 'mcpServer/elicitation/request': {
      const meta = params._meta;
      const approval = params.mode === 'form' && typeof meta === 'object' && meta !== null &&
        'codex_approval_kind' in meta && meta.codex_approval_kind === 'mcp_tool_call';
      return approval ? 'attention-approval' : 'attention-input';
    }
    default: return undefined;
  }
}

/** Follows server requests only. Neither the client's reply nor an automatic review ends a human wait. */
export class CodexRequests {
  readonly #seen = new Set<string>();
  readonly #pending = new Map<string, Target>();
  readonly #emit: (fact: CodexAttention) => void;

  constructor(emit: (fact: CodexAttention) => void) {this.#emit = emit;}

  /** False marks a gap. No future resolution may be attributed across that gap. */
  observe(raw: Record<string, unknown>, params: Record<string, unknown>, observedAtMs: number): boolean {
    if ('result' in raw || 'error' in raw) return false;
    if (raw.method === 'serverRequest/resolved') {
      if ('id' in raw) return false;
      const key = requestKey(params.requestId);
      if (key === undefined) return false;
      const target = this.#pending.get(key);
      if (target !== undefined && params.threadId === target.sessionId) {
        this.#pending.delete(key);
        const {sessionId, turn, attention} = target;
        this.#emit({sessionId, turn, observedAtMs, event: {kind: 'attention-resolved', attention}});
      }
      return true;
    }
    if (typeof raw.method !== 'string') return true;
    const kind = routed(raw.method, params);
    if (!('id' in raw)) return kind === undefined;
    const key = requestKey(raw.id);
    if (key === undefined || this.#seen.has(key) || this.#seen.size >= 65_536) return false;
    this.#seen.add(key);
    if (kind === undefined) return true;
    const {threadId: sessionId, turnId} = params;
    // MCP may elicit outside any turn. Reserve its RPC ID but never assign it to the current turn.
    if (raw.method === 'mcpServer/elicitation/request' && turnId === null) return true;
    if (!identifier(sessionId) || !identifier(turnId) || this.#pending.size >= 128) return false;
    // The original RPC ID never leaves this connection. A fresh ID also protects restarted servers from late answers.
    const target: Target = {sessionId, turn: {status: 'known', id: turnId}, attention: {status: 'known', id: randomUUID()}};
    this.#pending.set(key, target);
    this.#emit({sessionId, turn: target.turn, observedAtMs, event: {kind, attention: target.attention}});
    return true;
  }
}
