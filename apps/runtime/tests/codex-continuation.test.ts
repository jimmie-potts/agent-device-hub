import assert from 'node:assert/strict';
import {test} from 'node:test';
import {CodexReadObserver, type CodexReadTarget} from '../src/read-receipts/codex-observer.js';
import type {CodexAttention} from '../src/read-receipts/codex-requests.js';

const target: CodexReadTarget = {turnId: 'before', generation: 8, noticeId: 'finish',
  identity: {provider: 'codex', client: 'local', sourceId: 'hooks', hostId: 'host', sessionId: 'thread'}};
const secret = 'PRIVATE_SYNTHETIC_GOAL';
function fixture(omit: string[] = [], bound: CodexReadTarget | null = target, client = 'Codex Desktop') {
  const facts: CodexAttention[] = [];
  let at = 120;
  const options = {
    now: () => at, bind: () => bound ?? undefined, accept: () => {},
    onAttention: (fact: CodexAttention) => {facts.push(fact);},
    onContinuation: (fact: CodexAttention) => {facts.push(fact);},
  };
  const observer = new CodexReadObserver(options);
  const frame = (direction: 'client' | 'server', data: object) => {
    const line = Buffer.from(JSON.stringify(data) + '\n');
    observer.observe(direction, line.subarray(0, 3));
    observer.observe(direction, line.subarray(3));
  };
  let id = 1;
  const request = (method: string, params: object = {}) => frame('client', {id: id++, method, params: {threadId: 'thread', ...params}});
  const notice = (method: string, params: object) => frame('server', {method, params: {threadId: 'thread', ...params}});
  const turn = (turnId: string, status = 'inProgress', other = {}) => notice(status === 'inProgress' ? 'turn/started' : 'turn/completed',
    {turn: {id: turnId, rootTurnId: turnId, clientTurnId: null, status, items: [], ...other}});
  const hook = (turnId: string, eventName: string) => notice('hook/started', {turnId, run: {eventName}});
  const active = (turnId: string) => notice('thread/goal/updated', {turnId, goal: {threadId: 'thread', status: 'active', objective: secret}});
  const prompt = () => {
    request('turn/start', {input: [secret]}); turn('before'); hook('before','userPromptSubmit');
    hook('before','stop'); active('before'); turn('before','completed');
  };
  request('initialize', {clientInfo: {name: client}, capabilities: {optOutNotificationMethods: omit}});
  frame('server', {id: 1, result: {}});
  return {facts, frame, observer, request, notice, turn, hook, active, prompt, advance: () => {at += 30_001;}};
}

void test('an automatic root turn gets one bound start while normal prompts and stops keep their hooks', () => {
  const f = fixture();
  f.prompt();
  assert.deepEqual(f.facts, []);
  f.turn('next');
  f.hook('next', 'stop');
  f.turn('next', 'completed', {items: [secret]});
  assert.deepEqual(f.facts.map(({event, turn}) => [event, turn]), [[
    {kind: 'turn-started', continuation: {generation: 8, previousTurnId: 'before'}}, {status: 'known', id: 'next'}]]);
  assert.equal(JSON.stringify(f.facts).includes(secret), false);
});

for (const [status, kind] of [['failed', 'turn-ended'], ['interrupted','turn-interrupted']] as const) {
  void test('a matching ' + status + ' terminal without a hook ends only the observed continuation', () => {
    const f = fixture();
    f.prompt(); f.turn('next'); f.turn('next'); f.turn('next',status); f.turn('next',status);
    assert.deepEqual(f.facts.map(item => item.event.kind), ['turn-started', kind]);
    const other = fixture();
    other.prompt(); other.turn('next'); other.hook('next',status === 'failed' ? 'stop' : 'interrupt'); other.turn('next',status);
    assert.deepEqual(other.facts.map(item => item.event.kind), ['turn-started']);
  });
}

void test('a request, goal change, reset or frame gap between turns invalidates the candidate', () => {
  for (const invalidate of [
    (f: ReturnType<typeof fixture>) => {f.request('turn/start');},
    (f: ReturnType<typeof fixture>) => {f.request('review/start');},
    (f: ReturnType<typeof fixture>) => {f.notice('thread/goal/cleared', {});},
    (f: ReturnType<typeof fixture>) => {f.notice('thread/goal/updated',{turnId:'before',goal:{status:'paused'}});},
    (f: ReturnType<typeof fixture>) => {f.observer.reset();},
    (f: ReturnType<typeof fixture>) => {f.advance();},
    (f: ReturnType<typeof fixture>) => {f.request('turn/start', {input: 'a'.repeat(1024*1024)});},
    (f: ReturnType<typeof fixture>) => {f.notice('thread/closed',{});},
  ]) {
    const f = fixture(); f.prompt(); invalidate(f); f.turn('next');
    assert.deepEqual(f.facts, []);
  }
});

void test('a partial, unbound or different root and a normal prompt never supply a continuation', () => {
  for (const f of [fixture(['turn/completed']), fixture(['hook/started']), fixture(['thread/goal/updated']),
    fixture([],null), fixture([],{...target,turnId:'other'}), fixture([],target,'another')]) {
    f.prompt(); f.turn('next'); assert.deepEqual(f.facts, []);
  }
  for (const options of [{rootTurnId:'parent'}, {clientTurnId:'manual'}, {status:'completed'}]) {
    const f = fixture(); f.prompt(); f.turn('next','inProgress',options); assert.deepEqual(f.facts, []);
  }
  const f = fixture(); f.turn('before'); f.turn('before','completed'); f.turn('next');
  assert.deepEqual(f.facts, []);
});

void test('a competing client start before the previous completion and a cross-thread goal cannot open work', () => {
  for (const crossThread of [true, false]) {
    const f = fixture();
    f.turn('before');
    f.hook('before', 'stop');
    if (!crossThread) f.request('turn/start');
    f.notice('thread/goal/updated', {turnId: 'before', goal: {threadId: crossThread ? 'other' : 'thread', status: 'active'}});
    f.turn('before', 'completed');
    f.turn('next');
    assert.deepEqual(f.facts, []);
  }
});

void test('the bound terminal survives replay, a competing next start, steering, and owner resync', () => {
  for (const disturb of [
    (f: ReturnType<typeof fixture>) => {f.turn('before','completed');},
    (f: ReturnType<typeof fixture>) => {f.turn('before');},
    (f: ReturnType<typeof fixture>) => {f.request('turn/steer', {expectedTurnId:'next'});},
    (f: ReturnType<typeof fixture>) => {f.request('turn/start');},
    (f: ReturnType<typeof fixture>) => {f.observer.reset();},
  ]) {
    const f = fixture();
    f.prompt(); f.turn('next'); disturb(f); f.turn('next','failed'); f.turn('next','failed');
    assert.deepEqual(f.facts.map(item => item.event.kind), ['turn-started','turn-ended']);
    const stopped = fixture();
    stopped.prompt(); stopped.turn('next'); disturb(stopped); stopped.hook('next','interrupt'); stopped.turn('next','interrupted');
    assert.deepEqual(stopped.facts.map(item => item.event.kind), ['turn-started']);
  }
});
