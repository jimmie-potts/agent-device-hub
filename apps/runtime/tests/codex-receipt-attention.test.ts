import assert from 'node:assert/strict';
import {test} from 'node:test';
import {CodexReadObserver} from '../src/read-receipts/codex-observer.js';
import type {LifecycleObservation} from '@jimmie-potts/event-contracts/v2/families';

const command = 'item/commandExecution/requestApproval';
const file = 'item/fileChange/requestApproval';
const question = 'item/tool/requestUserInput';
const resolution = 'serverRequest/resolved';
const canary = 'PRIVATE_SYNTHETIC_TEXT';

function fixture(name = 'Codex Desktop', capabilities: unknown = null) {
  const facts: Pick<LifecycleObservation, 'turn' | 'event' | 'observedAtMs'>[] = [];
  let now = 1000;
  const options = {now: () => now, bind: () => undefined, accept: () => {},
    onAttention: (fact: typeof facts[number]) => {facts.push(fact);}};
  const observer = new CodexReadObserver(options);
  const send = (direction: 'client' | 'server', frame: object) => {
    const data = Buffer.from(JSON.stringify(frame) + '\n');
    observer.observe(direction, data.subarray(0, 3));
    observer.observe(direction, data.subarray(3));
  };
  send('client', {id: 1, method: 'initialize', params: {clientInfo: {name, version: 'test'}, capabilities}});
  send('server', {id: 1, result: {userAgent: 'test'}});
  const request = (id: string | number, method = command, other = {}) => send('server', {id, method,
    params: {threadId: 'thread', turnId: 'turn', itemId: 'item', command: canary, reason: canary, ...other}});
  const resolve = (requestId: number | string, threadId = 'thread') => send('server', {method: resolution, params: {threadId, requestId}});
  const ids = () => facts.map(({event}) => 'attention' in event && event.attention.status === 'known' ? event.attention.id : undefined);
  return {observer, facts, send, request, resolve, ids, later: () => {now += 600_000;}};
}

void test('a routed Desktop decision clears only its typed request after a long wait', () => {
  const f = fixture();
  f.request(1);
  f.request('1', file);
  f.request(2, question, {isBlocking: true, questions: [canary]});
  f.later();
  f.resolve(1, 'other');
  f.send('client', {id: 1, result: {decision: 'decline'}});
  f.resolve('1');
  f.resolve('1');
  assert.deepEqual(f.facts.map(fact => fact.event.kind), ['attention-approval', 'attention-approval', 'attention-input', 'attention-resolved']);
  const [a, b, c, answered] = f.ids();
  assert.ok(a !== undefined && b !== undefined && c !== undefined && a !== b && a !== c && b !== c);
  assert.equal(answered, b);
  assert.equal(JSON.stringify(f.facts).includes(canary), false);
  assert.deepEqual(f.facts[3]?.turn, {status: 'known', id: 'turn'});
  f.resolve(2);
  f.resolve(1);
  assert.deepEqual(f.ids().slice(-2), [c, a]);
});

void test('automatic review, another client, an unknown blocking flag and a missing turn never establish a human wait', () => {
  const other = fixture('codex-tui');
  other.request(1);
  assert.deepEqual(other.facts, []);
  const f = fixture();
  f.send('server', {method: 'item/autoApprovalReview/started', params: {threadId: 'thread', turnId: 'turn', reviewId: 'r'}});
  f.request(1, question, {isBlocking: 'false'});
  f.request(2, command, {turnId: null});
  assert.deepEqual(f.facts, []);
});

void test('a different server lifetime, reused ID or lost frame cannot erase another request', () => {
  const f = fixture(), g = fixture();
  f.request(9);
  g.resolve(9);
  g.request(9);
  assert.ok(f.ids()[0] !== undefined && g.ids()[0] !== undefined);
  assert.notEqual(f.ids()[0], g.ids()[0]);
  f.request(9, file, {turnId: 'new'});
  f.resolve(9);
  g.observer.observe('server', Buffer.from('invalid frame\n'));
  g.resolve(9);
  for (const world of [f,g]) assert.ok(world.facts.every(fact => fact.event.kind !== 'attention-resolved'));
});


void test('large uploads and thread snapshots never hide an unrelated approval or its resolution', () => {
  const f = fixture();
  const data = 'a'.repeat(1024 * 1024);
  f.request(42);
  f.send('client', {id: 3, method: 'turn/start', params: {input: [data]}});
  f.send('server', {id: 3, result: {thread: {turns: [data]}}});
  f.send('server', {method: 'item/completed', params: {item: {output: data}}});
  f.resolve(42);
  assert.deepEqual(f.facts.map(fact => fact.event.kind), ['attention-approval', 'attention-resolved']);
  assert.equal(f.ids()[0], f.ids()[1]);
  f.request(43);
  f.request(43, command, {data});
  f.resolve(43);
  assert.equal(f.facts.length, 3, 'oversized request with a conflicting identity loses coverage');
});

void test('a standalone elicitation has no turn and cannot break another pending decision', () => {
  const f = fixture();
  f.request(3);
  f.request(4, 'mcpServer/elicitation/request', {turnId: null});
  f.resolve(4);
  f.resolve(3);
  assert.deepEqual(f.facts.map(f => f.event.kind), ['attention-approval', 'attention-resolved']);
});

void test('a malformed notification cannot stand in for a server resolution', () => {
  for (const extra of [{result: {}}, {error: {}}, {id: 22}]) {
    const f = fixture();
    f.request(3);
    f.send('server', {method: resolution, params: {threadId: 'thread', requestId: 3}, ...extra});
    assert.equal(f.facts.length, 1);
  }
});

void test('a normal reply during a large client upload cannot break a separate server request', () => {
  const f = fixture();
  f.request(6);
  f.observer.observe('client', Buffer.from('{"id":2,"method":"turn/start","params":{"image":"' + 'a'.repeat(1024 * 1024)));
  f.send('server', {id: 15, result: {thread: {}}});
  f.observer.observe('client', Buffer.from('"}}\n'));
  f.resolve(6);
  assert.deepEqual(f.facts.map(fact => fact.event.kind), ['attention-approval', 'attention-resolved']);
});

void test('declining resolution notifications prevents taking over permission reporting', () => {
  for (const value of [[resolution], ['unrelated', resolution], 'malformed']) {
    const f = fixture('Codex Desktop', {optOutNotificationMethods: value});
    f.request('prompt');
    assert.equal(f.facts.length, 0);
  }
  const f = fixture('Codex Desktop', {optOutNotificationMethods: ['other']});
  f.request('prompt');
  assert.equal(f.facts.length, 1);
});

void test('routed questions, blocking input and MCP tool approvals use distinct evidence', () => {
  const f = fixture();
  f.request(1, question, {isBlocking: false});
  f.request(2, question, {isBlocking: true});
  f.request(3, question);
  const marker = {codex_approval_kind: 'mcp_tool_call', token: canary};
  for (const [i, params] of [{mode: 'form', _meta: marker}, {mode: 'url', _meta: marker},
    {mode: 'form', _meta: {codex_approval_kind: 'other'}}].entries()) f.request(i + 4, 'mcpServer/elicitation/request', params);
  assert.deepEqual(f.facts.map(fact => fact.event.kind), ['question-continuing', 'attention-input', 'attention-approval', 'attention-input', 'attention-input']);
  assert.equal(JSON.stringify(f.facts).includes(canary), false);
});

void test('overlapping initialization attempts cannot replace an already used request table', () => {
  const events: string[] = [];
  const observer = new CodexReadObserver({bind: () => undefined, accept: () => {}, onAttention: f => {events.push(f.event.kind);}});
  const send = (side: 'client' | 'server', msg: object) => {observer.observe(side, Buffer.from(JSON.stringify(msg) + '\n'));};
  for (const id of [1, 2]) send('client', {id, method: 'initialize', params: {clientInfo: {name: 'Codex Desktop'}}});
  for (const id of [1, 2]) {
    send('server', {id, result: {}});
    send('server', {id: 7, method: command, params: {threadId: 'thread', turnId: 'turn-' + String(id)}});
  }
  send('server', {method: resolution, params: {threadId: 'thread', requestId: 7}});
  assert.deepEqual(events, []);
});
