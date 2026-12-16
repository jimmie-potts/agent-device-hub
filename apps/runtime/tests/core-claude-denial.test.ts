// Native Claude Interrupt (#824). Synthetic inputs, a disposable store and no live clients.
import assert from 'node:assert/strict';
import {enrichHook, normalizeHook} from '../src/hook/adapter.js';
import {World, lifecycleMessage} from './fixtures/store-world.js';
import {START, it} from './support.js';

const source = {provider: 'claude', client: 'code', hostId: 'synthetic-host', sourceId: 'claude-code-hooks'} as const;
const denied = {session_id: 'root', prompt_id: 'first', source: 'user', reason: 'permission_denied'};
const interrupt = (extra: object = {}) => normalizeHook({...denied, ...extra}, source, 'Interrupt', START);

it('Claude denial needs a root prompt, documented source and exact turn-ending reason', () => {
  const {prompt_id, ...missing} = denied;
  assert.equal(normalizeHook({...missing, turn_id: prompt_id}, source, 'Interrupt', START), null);
  assert.equal(normalizeHook(denied, source, 'PermissionDenied', START), null);
  for (const extra of [
    {session_id: ''}, {prompt_id: 'two words'}, {prompt_id: null}, {agent_id: 'child'}, {agent_id: null},
    {source: undefined}, {source: 'unknown'}, {reason: undefined}, {reason: 'stop'}, {reason: 'rewind'}, {reason: 'other'},
  ]) assert.equal(interrupt(extra), null);
});

it('Claude denial sends only the interruption even for producers configured to enrich', async () => {
  const environment = {CLAUDE_CODE_ENTRYPOINT: 'claude-desktop', CLAUDE_CODE_HOST_SESSION_ID: 'canary'};
  for (const origin of ['user', 'system', 'session']) {
    const raw = {...denied, source: origin, via: 'canary', cwd: '/canary', prompt: 'canary', tool_input: 'canary'};
    assert.deepEqual(await enrichHook(raw, source, 'Interrupt', START, {lifecycleVersion: '1.2', environment}), {
      identity: {...source, sessionId: 'root'}, parent: {status: 'unknown'}, turn: {status: 'known', id: 'first'},
      event: {kind: 'turn-interrupted'}, observedAtMs: START, ordering: {status: 'unknown'},
    });
  }
});

it('Claude denial after restart preserves a concurrent identified request, another session and a later prompt', async context => {
  const w = await World.open(context);
  const feed = (id: string) => w.store.records().find(row => row.identity.sessionId === id)?.attention.items;
  for (const id of ['root', 'other']) {
    for (const hook of ['UserPromptSubmit', 'PermissionRequest']) {
      const data = normalizeHook({session_id: id, prompt_id: 'first'}, source, hook, w.clock.now());
      assert.ok(data);
      assert.ok((await w.take(lifecycleMessage(data, w.clock.now()))).ok);
    }
    assert.equal(feed(id)?.length, 1);
  }
  const data = interrupt();
  assert.ok(data);
  const request = {status: 'known', id: 'request'} as const;
  assert.ok((await w.take(lifecycleMessage({...data, event: {kind: 'attention-approval', attention: request}}, w.clock.now()))).ok);
  const before = feed('other');
  await w.crashAndRestart();
  assert.equal(feed('root')?.length, 2, 'restart alone resolves nothing');
  assert.ok((await w.take(lifecycleMessage(data, w.clock.now()))).ok);
  assert.deepEqual(feed('root'), [{kind: 'approval', id: request, turn: data.turn}]);
  assert.deepEqual(feed('other'), before);
  const turn = {status: 'known', id: 'second'} as const;
  for (const event of [{kind: 'turn-started'}, {kind: 'attention-approval', attention: {status: 'unknown'}}] as const) {
    assert.ok((await w.take(lifecycleMessage({...data, turn, event}, w.clock.now()))).ok);
  }
  const newer = feed('root');
  assert.ok(newer);
  assert.ok(newer.some(item => item.turn.status === 'known' && item.turn.id === 'second'));
  w.clock.advance(1);
  assert.ok((await w.take(lifecycleMessage({...data, observedAtMs: w.clock.now()}, w.clock.now()))).ok);
  assert.deepEqual(feed('root'), newer);
});

async function deliver(w: World, hook: string, prompt: string | undefined, at: number): Promise<string> {
  const raw = {session_id: 'root', ...(prompt === undefined ? {} : {prompt_id: prompt}), ...(hook === 'Interrupt' ? {source: 'user', reason: 'permission_denied'} : {}),
    ...(hook === 'PermissionRequest' ? {tool_name: 'Bash'} : {})};
  const data = normalizeHook(raw, source, hook, START + at);
  assert.ok(data);
  const result = await w.take(lifecycleMessage(data, w.clock.now()));
  assert.ok(result.ok);
  return result.outcome;
}

for (const end of ['Interrupt', 'Stop']) {
  for (const pending of [false, true]) {
    it(`Claude ${end} before a delayed request guards its prompt across restart (already waiting: ${String(pending)})`, async context => {
      const w = await World.open(context);
      w.clock.advance(20);
      await deliver(w, 'UserPromptSubmit', 'prompt', 1);
      if (pending) await deliver(w, 'PermissionRequest', 'prompt', 2);
      await deliver(w, end, 'prompt', 4);
      assert.deepEqual(w.store.records()[0]?.attention.items, []);
      await w.crashAndRestart();
      const before = w.store.records(), count = w.published.length;
      // Both events have unseen semantic keys, one even has a later receipt time.
      for (const at of [pending ? 3 : 2, 7]) {
        assert.equal(await deliver(w, 'PermissionRequest', 'prompt', at), 'stale');
        assert.deepEqual(w.store.records(), before);
        assert.equal(w.published.length, count);
      }
      const data = normalizeHook({session_id: 'root', prompt_id: 'prompt'}, source, 'PermissionRequest', START + 8);
      assert.ok(data);
      for (const event of [
        {kind: 'attention-approval', attention: {status: 'known', id: 'identified'}},
        {kind: 'question-continuing', attention: {status: 'unknown'}},
        {kind: 'attention-input', attention: {status: 'unknown'}},
      ] as const) assert.ok((await w.take(lifecycleMessage({...data, event}, w.clock.now()))).ok);
      await deliver(w, 'PermissionRequest', undefined, 9);
      assert.deepEqual(w.store.records()[0]?.attention.items.map(item => [item.kind, item.id.status, item.turn.status]), [
        ['approval', 'known', 'known'], ['question', 'unknown', 'known'], ['input', 'unknown', 'known'], ['approval', 'unknown', 'unknown'],
      ]);
    });
  }

  it(`an unselected Claude ${end} and a delayed start cannot retire a different prompt's wait`, async context => {
    const w = await World.open(context);
    w.clock.advance(20);
    await deliver(w, 'UserPromptSubmit', 'active', 5);
    await deliver(w, 'PermissionRequest', 'active', 6);
    const before = w.store.records();
    await deliver(w, end, 'closed', 4);
    assert.deepEqual(w.store.records(), before);
    await w.crashAndRestart();
    const restarted = w.store.records(), count = w.published.length;
    await deliver(w, 'UserPromptSubmit', 'closed', 1);
    assert.deepEqual(w.store.records(), restarted);
    await deliver(w, 'PermissionRequest', 'closed', 2);
    assert.deepEqual(w.store.records(), restarted);
    assert.equal(w.published.length, count);
    assert.equal(JSON.stringify([w.store.records(), w.published]).includes('closedClaudePrompts'), false);
  });
}

it('an unselected Claude Stop clears only its approval without a finish or metadata change on the active prompt', async context => {
  const w = await World.open(context);
  await deliver(w, 'UserPromptSubmit', 'current', 1);
  await deliver(w, 'PermissionRequest', 'old', 2);
  const request = normalizeHook({session_id: 'root', prompt_id: 'current'}, source, 'PermissionRequest', START + 3);
  assert.ok(request);
  assert.ok((await w.take(lifecycleMessage({...request, hostSessionId: 'current-host'}, w.clock.now()))).ok);
  const count = w.published.length;
  await deliver(w, 'Stop', 'old', 4);
  const row = w.store.records()[0];
  assert.equal(row?.hostSessionId, 'current-host');
  assert.equal(row.work.state, 'active');
  assert.deepEqual(row.attention.items.map(item => item.turn), [request.turn]);
  assert.deepEqual(row.outcome.notices, []);
  const sent = w.published.slice(count).map(item => item.message.type);
  assert.equal(sent.includes('org.bunny.turn.ended'), false);
  assert.equal(sent.filter(type => type === 'org.bunny.attention.cleared').length, 1);
  await deliver(w, 'Stop', 'current', 5);
  await deliver(w, 'SessionEnd', 'current', 6);
  assert.deepEqual(w.store.records(), []);
});

it('Claude keeps the newest 256 closed prompts privately across restart without replacing retired turns', async context => {
  const w = await World.open(context);
  await deliver(w, 'UserPromptSubmit', 'current', 1);
  const count = w.published.length;
  for (let index = 0; index <= 256; index++) await deliver(w, 'Interrupt', 'other-' + String(index), index + 2);
  assert.equal(w.published.length, count);
  assert.equal(JSON.stringify(w.store.records()).includes('other-'), false);
  await w.crashAndRestart();
  const session = w.store.sessions()[0];
  assert.deepEqual(session?.closedClaudePrompts, Array.from({length: 256}, (_, i) => 'other-' + String(i + 1)));
  assert.deepEqual(session.retiredTurns, []);
  assert.equal(await deliver(w, 'PermissionRequest', 'other-1', 300), 'stale');
  assert.equal(await deliver(w, 'PermissionRequest', 'other-0', 301), 'applied');
});

it('a failed Claude closure commits neither the guard nor an approval removal', async context => {
  let failing = false;
  const w = await World.open(context, {derivers: [() => { if (failing) throw new Error('synthetic failure'); }]});
  await deliver(w, 'UserPromptSubmit', 'first', 1);
  await deliver(w, 'PermissionRequest', 'first', 2);
  const before = w.store.records();
  const data = interrupt();
  assert.ok(data);
  failing = true;
  assert.deepEqual(await w.take(lifecycleMessage(data, w.clock.now())), {ok: false, code: 'storage-failed'});
  assert.deepEqual(w.store.records(), before);
  await w.crashAndRestart([]);
  assert.equal(w.store.sessions()[0]?.closedClaudePrompts, undefined);
  assert.equal(w.store.records()[0]?.attention.items.length, 1);
  await deliver(w, 'Interrupt', 'first', 4);
  assert.deepEqual(w.store.records()[0]?.attention.items, []);
});
