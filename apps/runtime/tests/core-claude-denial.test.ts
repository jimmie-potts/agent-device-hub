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
