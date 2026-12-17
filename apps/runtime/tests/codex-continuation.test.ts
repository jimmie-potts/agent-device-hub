import assert from 'node:assert/strict';
import {test} from 'node:test';
import {CodexReadObserver, type CodexReadTarget} from '../src/read-receipts/codex-observer.js';
import type {ResumeTarget} from '../src/read-receipts/codex-resumes.js';
import type {CodexAttention} from '../src/read-receipts/codex-requests.js';

const target: CodexReadTarget = {turnId: 'before', generation: 8, noticeId: 'finish',
  identity: {provider: 'codex', client: 'local', sourceId: 'hooks', hostId: 'host', sessionId: 'thread'}};
const secret = 'PRIVATE_SYNTHETIC_GOAL';
function fixture(omit: string[] = [], bound: CodexReadTarget | null = target, client = 'Codex Desktop',
  resume: ResumeTarget | null = {identity: target.identity}) {
  const facts: CodexAttention[] = [];
  let at = 120;
  const options = {
    now: () => at, bind: () => bound ?? undefined, accept: () => {},
    bindResume: () => resume ?? undefined,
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

type Probe = ReturnType<typeof fixture>;
function arm(f: Probe) {
  f.request('thread/resume');
  f.notice('thread/goal/updated', {turnId: null, goal: {threadId: 'thread', status: 'blocked'}});
  f.frame('server', {id: 2, result: {thread: {id: 'thread', source: 'vscode', parentThreadId: null, status: {type: 'idle'}}}});
  f.request('thread/goal/set', {status: 'active'});
  f.notice('thread/goal/updated', {turnId: null, goal: {threadId: 'thread', status: 'active'}});
  f.notice('thread/status/changed', {status: {type: 'active'}});
}

const accepted = {id: 3, result: {goal: {threadId: 'thread', status: 'active'}}};

void test('a fresh root resumes once after the server confirms its activation without a prompt', () => {
  const f = fixture();
  arm(f);
  f.turn('resumed');
  f.hook('resumed', 'sessionStart');
  assert.equal(f.facts.length, 0);
  f.frame('server', accepted);
  f.frame('server', accepted);
  f.turn('resumed');
  assert.deepEqual(f.facts.map(({event}) => event), [{kind: 'turn-started', resume: {startedAtMs: 120}}]);
  f.turn('resumed', 'failed');
  assert.deepEqual(f.facts.map(item => item.event.kind), ['turn-started', 'turn-ended']);
});

void test('the same connection uses the owner’s completed generation and leaves ordinary terminal hooks in charge', () => {
  const f = fixture([], target, 'Codex Desktop', {identity: target.identity, previous: {generation: 8, previousTurnId: 'before'}});
  arm(f);
  f.frame('server', accepted);
  assert.equal(f.facts.length, 0);
  f.turn('resumed');
  f.hook('resumed', 'interrupt');
  f.turn('resumed', 'interrupted');
  assert.deepEqual(f.facts.map(({event}) => event), [{kind: 'turn-started', continuation: {generation: 8, previousTurnId: 'before'}}]);
});

void test('an unloaded activation waits for the matching root load even if native work starts first', () => {
  for (const source of ['vscode', {subAgent: {}}]) {
    const f = fixture();
    f.request('thread/goal/get');
    f.frame('server', {id: 2, result: {goal: {threadId: 'thread', status: 'paused'}}});
    f.request('thread/goal/set', {status: 'active'});
    f.notice('thread/goal/updated', {turnId: null, goal: {threadId: 'thread', status: 'active'}});
    f.frame('server', accepted);
    f.request('thread/resume');
    f.notice('thread/status/changed', {status: {type: 'active'}});
    f.turn('resumed');
    assert.equal(f.facts.length, 0);
    f.frame('server', {id: 4, result: {thread: {id: 'thread', source, parentThreadId: null, status: {type: 'idle'}}}});
    assert.equal(f.facts.length, source === 'vscode' ? 1 : 0);
  }
});

void test('a conflicting request, opt-out, unconfirmed reply, duplicate or gap cannot arm work', () => {
  for (const breakSequence of [
    (f: Probe) => {f.request('turn/start');},
    (f: Probe) => {f.request('turn/steer');},
    (f: Probe) => {f.request('thread/goal/clear');},
    (f: Probe) => {f.notice('thread/closed', {});},
    (f: Probe) => {f.hook('resumed', 'userPromptSubmit');},
    (f: Probe) => {f.notice('thread/goal/updated', {turnId: null, goal: {threadId: 'other', status: 'active'}});},
    (f: Probe) => {f.frame('server', {id: 3, error: {code: -1}});},
    (f: Probe) => {f.frame('server', {id: 3, result: {goal: {threadId: 'other', status: 'active'}}});},
    (f: Probe) => {f.turn('resumed', 'completed');},
    (f: Probe) => {f.observer.reset();},
    (f: Probe) => {f.advance();},
  ]) {
    const f = fixture();
    arm(f); f.turn('resumed'); breakSequence(f); f.frame('server', accepted);
    assert.deepEqual(f.facts, []);
  }
  for (const f of [fixture(['thread/status/changed']), fixture(['turn/started']), fixture([], target, 'Codex Desktop', null)]) {
    arm(f); f.turn('resumed'); f.frame('server', accepted);
    assert.deepEqual(f.facts, []);
  }
  for (const extra of [{clientTurnId:'prompt'}, {rootTurnId:'other'}, {status:'completed'}]) {
    const f = fixture();
    arm(f); f.turn('resumed', 'inProgress', extra); f.frame('server', accepted);
    assert.deepEqual(f.facts, []);
  }
  const f = fixture();
  f.turn('resumed'); f.turn('resumed', 'completed');
  arm(f); f.turn('resumed'); f.frame('server', accepted);
  assert.deepEqual(f.facts, []);
});

void test('another observed connection sharing goal and turn notifications cannot claim the activation', () => {
  const owner = fixture(), peer = fixture();
  for (const f of [owner, peer]) {
    f.request('thread/resume');
    f.notice('thread/goal/updated', {turnId: null, goal: {threadId: 'thread', status: 'paused'}});
    f.frame('server', {id: 2, result: {thread: {id: 'thread', source: 'vscode', parentThreadId: null, status: {type: 'idle'}}}});
    if (f === owner) f.request('thread/goal/set', {status: 'active'});
    f.notice('thread/goal/updated', {turnId: null, goal: {threadId: 'thread', status: 'active'}});
    f.notice('thread/status/changed', {status: {type: 'active'}});
    f.turn('resumed');
    f.frame('server', accepted);
    f.turn('resumed', 'interrupted');
  }
  assert.deepEqual(owner.facts.map(value => value.event.kind), ['turn-started', 'turn-interrupted']);
  assert.deepEqual(peer.facts, []);
});

void test('a prompt outstanding before activation keeps both its start and terminal with native hooks', () => {
  for (const timing of ['outstanding', 'before-load', 'already-answered', 'before-copy-gap', 'oversized']) {
    const f = fixture();
    const early = timing === 'before-load' || timing === 'before-copy-gap' || timing === 'oversized';
    const reply = {id: early ? 2 : 3, result: {turn: {id: 'prompt', status: 'inProgress'}}};
    if (early) f.request('turn/start', {input: [timing === 'oversized' ? 'x'.repeat(1024 * 1024) : secret]});
    if (timing === 'before-copy-gap') f.observer.reset();
    f.request('thread/resume');
    f.notice('thread/goal/updated', {turnId: null, goal: {threadId: 'thread', status: 'paused'}});
    f.frame('server', {id: early ? 3 : 2, result: {thread: {id: 'thread', source: 'vscode', parentThreadId: null, status: {type: 'idle'}}}});
    if (!early) f.request('turn/start', {input: [secret]});
    if (timing === 'already-answered') {
      f.frame('server', reply);
      f.notice('thread/goal/updated', {turnId: null, goal: {threadId: 'thread', status: 'paused'}});
    }
    f.request('thread/goal/set', {status: 'active'});
    f.notice('thread/goal/updated', {turnId: null, goal: {threadId: 'thread', status: 'active'}});
    f.notice('thread/status/changed', {status: {type: 'active'}});
    f.frame('server', {...accepted, id: 4});
    f.turn('prompt');
    f.hook('prompt', 'userPromptSubmit');
    if (timing !== 'already-answered') f.frame('server', reply);
    f.turn('prompt', 'interrupted');
    assert.deepEqual(f.facts, [], timing);
  }
});

void test('turns already present in a root load cannot become fresh work before or after its reply', () => {
  for (const late of [false, true]) {
    const f = fixture([], null);
    const loaded = {id: 2, result: {thread: {id: 'thread', source: 'vscode', parentThreadId: null, status: {type: 'idle'},
      turns: [{id: 'prior', status: 'completed', items: [secret]}, {id: 'other', status: 'completed'}]}}};
    f.request('thread/resume');
    f.notice('thread/goal/updated', {turnId: null, goal: {threadId: 'thread', status: 'paused'}});
    if (!late) f.frame('server', loaded);
    f.request('thread/goal/set', {status: 'active'});
    f.notice('thread/goal/updated', {turnId: null, goal: {threadId: 'thread', status: 'active'}});
    f.notice('thread/status/changed', {status: {type: 'active'}});
    f.frame('server', accepted);
    f.turn('prior');
    if (late) f.frame('server', loaded);
    f.turn('prior', 'failed');
    assert.deepEqual(f.facts, [], late ? 'load after start' : 'load before start');
  }
});

void test('other threads and already identified prompt turns do not suppress a distinct fresh root', () => {
  for (const pending of [false, true]) {
    const f = fixture();
    f.request('turn/start', {threadId: pending ? 'peer' : 'thread'});
    if (!pending) f.frame('server', {id: 2, result: {turn: {id: 'before'}}});
    f.request('thread/resume');
    f.notice('thread/goal/updated', {turnId: null, goal: {threadId: 'thread', status: 'blocked'}});
    f.frame('server', {id: 3, result: {thread: {id: 'thread', source: 'vscode', parentThreadId: null,
      status: {type: 'idle'}, turns: [{id: 'before', status: 'completed', items: [secret]}]}}});
    f.request('thread/goal/set', {status: 'active'});
    f.notice('thread/goal/updated', {turnId: null, goal: {threadId: 'thread', status: 'active'}});
    f.notice('thread/status/changed', {status: {type: 'active'}});
    f.turn('resumed');
    f.frame('server', {...accepted, id: 4});
    assert.deepEqual(f.facts.map(item => item.event.kind), ['turn-started']);
    assert.equal(JSON.stringify(f.facts).includes(secret), false);
  }
});

void test('only an unambiguous rejection releases an outstanding prompt without a turn', () => {
  const error = {code: -1, message: 'refused'};
  for (const reply of [{}, {error: null}, {error: {}}, {error, result: {turn: {id: 'prompt'}}}, {error}]) {
    const f = fixture();
    f.request('turn/start');
    f.frame('server', {id: 2, ...reply});
    f.request('thread/resume');
    f.notice('thread/goal/updated', {turnId: null, goal: {threadId: 'thread', status: 'paused'}});
    f.frame('server', {id: 3, result: {thread: {id: 'thread', source: 'vscode', parentThreadId: null, status: {type: 'idle'}}}});
    f.request('thread/goal/set', {status: 'active'});
    f.notice('thread/goal/updated', {turnId: null, goal: {threadId: 'thread', status: 'active'}});
    f.notice('thread/status/changed', {status: {type: 'active'}});
    f.frame('server', {...accepted, id: 4});
    f.turn('prompt');
    f.turn('prompt', 'interrupted');
    const refused = 'error' in reply && reply.error === error && !('result' in reply);
    assert.deepEqual(f.facts.map(item => item.event.kind), refused ? ['turn-started', 'turn-interrupted'] : []);
  }
});
