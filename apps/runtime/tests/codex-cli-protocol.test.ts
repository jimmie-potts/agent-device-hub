import assert from 'node:assert/strict';
import {test} from 'node:test';
import {TerminalObserver} from '../src/codex-cli/protocol.js';
import type {CodexAttention} from '../src/read-receipts/codex-requests.js';

const requestHead = 'GET / HTTP/1.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n';
const replyHead = 'HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n';
const initialized = {id: 0, result: {userAgent: 'fixture'}};
const approval = (id: string | number) => ({id, method: 'item/commandExecution/requestApproval',
  params: {threadId: 'thread', turnId: 'turn', itemId: 'item', reason: 'synthetic-private-field'}});
const resolved = (requestId: string | number) => ({method: 'serverRequest/resolved', params: {threadId: 'thread', requestId}});

function frame(data: object, masked = false) {
  const payload = Buffer.from(JSON.stringify(data));
  assert.ok(payload.length < 65536);
  const header = payload.length < 126 ? [129, payload.length] : [129, 126, payload.length >>> 8, payload.length & 255];
  if (masked) {
    header[1] = (header[1] ?? 0) | 128;
    header.push(17, 17, 17, 17);
  }
  return Buffer.concat([Buffer.from(header), masked ? payload.map(byte => byte ^ 17) : payload]);
}

function fixture(options: {name?: string; version?: string; reply?: object; optOut?: string[]; head?: string} = {}) {
  const facts: CodexAttention[] = [];
  const states: string[] = [];
  const observer = new TerminalObserver({
    accept: fact => {facts.push(fact);}, initialized: () => {states.push('ready');}, gap: () => {states.push('gap');}});
  const send = (side: 'client' | 'server', bytes: Buffer) => {
    const original = Buffer.from(bytes);
    observer.observe(side, bytes.subarray(0, 5));
    observer.observe(side, bytes.subarray(5));
    assert.deepEqual(bytes, original);
  };
  const client = (m: object) => {send('client', frame(m, true));};
  const server = (...m: object[]) => {send('server', Buffer.concat(m.map(item => frame(item))));};
  send('client', Buffer.from(requestHead));
  send('server', Buffer.from(options.head ?? replyHead));
  client({id: 0, method: 'initialize', params: {clientInfo: {name: options.name ?? 'codex-tui', version: options.version ?? '0.163.0'},
    capabilities: {experimentalApi: true, optOutNotificationMethods: options.optOut ?? []}}});
  server(options.reply ?? initialized);
  client({method: 'initialized'});
  return {facts, states, send, client, server, observer};
}

void test('the terminal connection preserves masked bytes and resolves only the matching routed request', () => {
  const f = fixture();
  f.server(approval(1), approval('1'));
  f.client({id: 1, result: {}});
  f.server({method: 'item/autoApprovalReview/completed', params: {reviewId: 1}}, resolved('1'));
  assert.deepEqual(f.facts.map(fact => fact.event.kind), ['attention-approval', 'attention-approval', 'attention-resolved']);
  const [first, second, ended] = f.facts.map(({event}) => 'attention' in event ? event.attention : undefined);
  assert.notDeepEqual(first, second);
  assert.deepEqual(second, ended);
  assert.equal(JSON.stringify(f.facts).includes('synthetic-private-field'), false);
  assert.deepEqual(f.states, ['ready']);
});

void test('incompatible upgrade, opt-out, failed reply and other clients never assume hook coverage', () => {
  for (const mismatch of [{name: 'Codex Desktop'}, {version: 'unknown'}, {reply: {id: '0', result: {userAgent: 'fixture'}}},
    {reply: {id: 0, error: {}}}, {optOut: ['serverRequest/resolved']}, {head: 'HTTP/1.1 200 OK\r\n\r\n'}]) {
    const f = fixture(mismatch);
    f.server(approval(1), resolved(1));
    assert.deepEqual(f.facts, []);
    assert.deepEqual(f.states, ['gap']);
  }
});

void test('disconnected, ambiguous, malformed or oversized frames cannot clear an earlier wait', () => {
  for (const fault of ['closed', 'duplicate', 'syntax', 'oversized', 'wrong mask']) {
    const f = fixture();
    f.server(approval(4));
    if (fault === 'closed') f.observer.close();
    if (fault === 'duplicate') f.server(approval(4));
    if (fault === 'syntax') f.send('server', Buffer.from([129, 1, 123]));
    if (fault === 'oversized') f.send('server', Buffer.from([129, 127, 0, 0, 0, 0, 1, 0, 0, 0]));
    if (fault === 'wrong mask') f.send('server', frame(resolved(4), true));
    f.server(resolved(4));
    assert.deepEqual(f.facts.map(fact => fact.event.kind), ['attention-approval']);
    assert.deepEqual(f.states, ['ready', 'gap']);
  }
});

void test('the TUI keeps interactive input, continuing questions, MCP approval and unrelated traffic separate', () => {
  const f = fixture();
  const params = {threadId: 'thread', turnId: 'turn'};
  f.server({id: 1, method: 'item/tool/requestUserInput', params: {...params, isBlocking: true}},
    {id: 2, method: 'item/tool/requestUserInput', params: {...params, isBlocking: false}},
    {id: 3, method: 'mcpServer/elicitation/request', params: {...params, mode: 'form', _meta: {codex_approval_kind: 'mcp_tool_call'}}},
    {id: 4, method: 'other/request', params},
    {method: 'turn/completed', params}, resolved(4), resolved(3));
  assert.deepEqual(f.facts.map(fact => fact.event.kind),
    ['attention-input', 'question-continuing', 'attention-approval', 'attention-resolved']);
  assert.deepEqual(f.states, ['ready']);
});

void test('a restarted app server cannot reuse a prior wait even with the same native ID and thread', () => {
  const first = fixture();
  first.server(approval(1));
  first.observer.close();
  const next = fixture();
  next.server(resolved(1));
  assert.equal(next.facts.length, 0);
  next.server(approval(1), resolved(1));
  const [before, after, ended] = [...first.facts, ...next.facts].map(({event}) => 'attention' in event ? event.attention : undefined);
  assert.ok(before !== undefined && after !== undefined);
  assert.notDeepEqual(before, after);
  assert.deepEqual(ended, after);
});
