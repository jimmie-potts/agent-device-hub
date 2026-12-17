import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import type {LifecycleEvent, LifecycleObservation, Session30Record} from '@jimmie-potts/event-contracts/v2/families';
import {prepareMessage, publishOnce} from '@jimmie-potts/sdk';
import {createCoreModule} from '../src/index.js';
import {lifecycleMessage} from '../src/hook/observation.js';
import {producerSource} from '../src/hook/producer.js';
import {approvalPrompt, approvalResolved, lifecycleOf, runtimeEnded, turnEnded, turnStarted, unknownApproval} from './fixtures/agents.js';
import {World} from './fixtures/store-world.js';
import {edgeConfig, it, run, waitFor} from './support.js';

const feed = {provider: 'codex', client: 'local', hostId: 'host', sourceId: 'hooks'} as const;
const source = producerSource(feed);
const identity = {...feed, sessionId: 'root'};
const unknown = {status: 'unknown'} as const;
const continuation = (generation: number, previousTurnId = 'first', kind: 'turn-started' | 'turn-ended' | 'turn-interrupted' = 'turn-started'): LifecycleEvent =>
  ({kind, continuation: {generation, previousTurnId}});

function record(w: World): Session30Record {
  const found = w.store.records().find(row => row.identity.sessionId === identity.sessionId);
  assert.ok(found);
  return found;
}

async function take(w: World, event: LifecycleEvent, turn = 'first', extra: Partial<LifecycleObservation> = {}): Promise<string> {
  w.clock.advance(1);
  const {draft} = lifecycleMessage({...lifecycleOf(event, w.clock.now(), {identity, turn, parent: unknown}), ...extra});
  const result = await w.take(prepareMessage(source, draft, {now: w.clock.now}));
  assert.ok(result.ok);
  return result.outcome;
}

async function finish(w: World): Promise<number> {
  await take(w, turnStarted);
  await take(w, turnEnded);
  return record(w).generation;
}

it('only the converted Codex feed can publish a continuation through the gateway', async context => {
  const token = randomBytes(32).toString('base64url');
  const files = await edgeConfig(context, [{source, token, scopes: ['ingest']}]);
  const {runtime, logs} = await run(context, {modules: [createCoreModule()], configFile: files.config, edge: {schemas: {}}});
  const send = async (id: LifecycleObservation['identity'], resume = false) => {
    const at = Date.now();
    const {key, draft} = lifecycleMessage(lifecycleOf(resume ? fresh(at) : continuation(1), at, {identity: id, turn: 'next', parent: unknown}));
    assert.equal(draft.dataschema, 'https://bunny.invalid/events/lifecycle/' + (resume ? '2.7' : '2.6'));
    const message = prepareMessage(source, draft);
    const result = await publishOnce({url: runtime.url, source, token, timeoutMs: 3000}, key, message);
    return {result, message};
  };
  const forged = await send({...identity, sourceId: 'other'});
  assert.equal(forged.result.status === 'rejected' && forged.result.error.error.code, 'forbidden');
  const own = await send(identity);
  assert.equal(own.result.status, 'published');
  await waitFor(() => logs.some(log => log.attributes['bunny.message.id'] === own.message.id && log.attributes['bunny.outcome'] === 'stale'),
    5000, 'the authenticated continuation has no predecessor');
  const refused = await send({...identity, sourceId: 'other'}, true);
  assert.equal(refused.result.status === 'rejected' && refused.result.error.error.code, 'forbidden');
  const resumed = await send(identity, true);
  assert.equal(resumed.result.status, 'published');
  await waitFor(() => logs.some(log => log.attributes['bunny.message.id'] === resumed.message.id && log.attributes['bunny.outcome'] === 'accepted'),
    5000, 'the authenticated fresh resume reached the core');
});

it('a continuation needs a completed predecessor in this generation and cannot replace a newer prompt', async context => {
  const w = await World.open(context);
  assert.equal(await take(w, continuation(1), 'next'), 'stale');
  assert.equal(w.store.records().length, 0);
  await take(w, turnStarted);
  const gen = record(w).generation;
  assert.equal(await take(w, continuation(gen), 'next'), 'stale');
  await take(w, turnEnded);
  const before = record(w);
  assert.equal(await take(w, continuation(gen + 1), 'next'), 'stale');
  assert.equal(await take(w, continuation(gen, 'other'), 'next'), 'stale');
  assert.equal(await take(w, continuation(gen, 'first', 'turn-ended'), 'next'), 'stale');
  assert.deepEqual(record(w), before);
  await take(w, turnStarted, 'newer');
  await take(w, unknownApproval, 'newer');
  const waiting = record(w);
  assert.equal(await take(w, continuation(gen), 'next'), 'stale');
  assert.equal(await take(w, continuation(gen, 'first', 'turn-ended'), 'next'), 'stale');
  assert.deepEqual(record(w), waiting);
});

it('a pending approval, question or input prevents a continuation start', async context => {
  const w = await World.open(context);
  const gen = await finish(w);
  await take(w, unknownApproval, 'other');
  await take(w, approvalPrompt('pending'));
  await take(w, {kind: 'question-continuing', attention: unknown});
  await take(w, {kind: 'attention-input', attention: unknown});
  const before = record(w);
  assert.equal(before.attention.items.length, 4);
  await w.crashAndRestart();
  assert.equal(await take(w, continuation(gen), 'next'), 'stale');
  assert.deepEqual(record(w), before);
  assert.ok(!w.published.some(({message}) => message.type === 'org.bunny.attention.cleared'));
});

it('a confirmed continuation runs once and an ordinary Stop supersedes any terminal fallback', async context => {
  const w = await World.open(context);
  const gen = await finish(w);
  assert.equal(await take(w, continuation(gen), 'next'), 'applied');
  const working = record(w);
  assert.equal(working.work.state, 'active');
  assert.deepEqual(working.turn, {status: 'known', id: 'next'});
  assert.equal(working.outcome.notices.length, 1);
  assert.equal(await take(w, continuation(gen), 'next'), 'stale');
  await take(w, turnEnded, 'next');
  const ended = record(w);
  assert.equal(ended.work.state, 'idle');
  assert.equal(ended.outcome.notices.length, 2);
  assert.equal(await take(w, continuation(gen, 'first', 'turn-ended'), 'next'), 'stale');
  assert.equal(await take(w, continuation(gen, 'next'), 'first'), 'stale');
  assert.equal(await take(w, continuation(gen), 'next'), 'stale');
  assert.deepEqual(record(w), ended);
  assert.equal(w.published.filter(({message}) => message.type === 'org.bunny.turn.ended').length, 2);
});

it('an ordinary Stop that follows the observer end can update metadata but cannot announce the end twice', async context => {
  const w = await World.open(context);
  const gen = await finish(w);
  await take(w, continuation(gen), 'next');
  await take(w, continuation(gen, 'first', 'turn-ended'), 'next');
  await take(w, turnEnded, 'next', {project: 'updated'});
  assert.equal(record(w).project, 'updated');
  assert.equal(record(w).outcome.notices.length, 2);
  assert.equal(w.published.filter(({message}) => message.type === 'org.bunny.turn.ended').length, 2);
});

it('a delayed pre-restart start, a Stop that overtook a start and conflicting work never revive a turn', async context => {
  const w = await World.open(context);
  const gen = await finish(w);
  const observedAtMs = w.clock.now();
  w.clock.advance(5);
  await w.crashAndRestart();
  const idle = record(w);
  assert.equal(await take(w, continuation(gen), 'next', {observedAtMs}), 'stale');
  assert.deepEqual(record(w), idle);
  await take(w, turnEnded, 'next');
  const overtaken = record(w);
  assert.equal(await take(w, continuation(gen), 'next'), 'stale');
  assert.deepEqual(record(w), overtaken);
  const conflict = await World.open(context);
  const generation = await finish(conflict);
  await take(conflict, {kind: 'evidence-unavailable', dimension: 'activity', reason: 'ambiguous'});
  assert.equal(await take(conflict, continuation(generation), 'next'), 'stale');
});

it('an observer end leaves contradictory Stop evidence and all remaining waits untouched', async context => {
  const w = await World.open(context);
  const gen = await finish(w);
  await take(w, continuation(gen), 'next');
  await take(w, unknownApproval, 'next');
  await take(w, approvalPrompt('held'), 'next');
  await take(w, turnEnded, 'unrelated');
  const conflict = record(w);
  assert.ok(conflict.attention.items.some(item => item.id.status === 'known' && item.id.id === 'held'));
  assert.equal(await take(w, continuation(gen, 'first', 'turn-ended'), 'next'), 'stale');
  assert.deepEqual(record(w), conflict);
});

it('a crash after the fallback commits preserves publication order and a replay cannot clear a later wait', async context => {
  const w = await World.open(context);
  const gen = await finish(w);
  await take(w, continuation(gen), 'next');
  await take(w, unknownApproval, 'next');
  const from = w.published.length;
  w.dead = true;
  const end = continuation(gen, 'first', 'turn-ended');
  assert.equal(await take(w, end, 'next'), 'applied');
  assert.equal(w.published.length, from);
  await w.crashAndRestart();
  assert.deepEqual(w.published.slice(from, from + 3).map(({message}) => message.type), [
    'org.bunny.session.updated', 'org.bunny.attention.cleared', 'org.bunny.turn.ended',
  ]);
  await take(w, unknownApproval, 'next');
  assert.equal(await take(w, end, 'next'), 'stale');
  assert.equal(record(w).attention.items.length, 1);
  assert.equal(w.published.filter(({message}) => message.type === 'org.bunny.turn.ended').length, 2);
});

it('a long continuation can end after the owner has evicted the original start from semantic history', async context => {
  const w = await World.open(context);
  const gen = await finish(w);
  await take(w, continuation(gen), 'next');
  for (let index = 0; index < 257; index++) await take(w, {kind: 'activity-observed'}, 'next');
  assert.equal(await take(w, continuation(gen), 'next'), 'stale');
  assert.equal(await take(w, continuation(gen, 'first', 'turn-ended'), 'next'), 'applied');
  assert.equal(record(w).work.state, 'idle');
});

for (const kind of ['turn-ended', 'turn-interrupted'] as const) {
  it(`the matching ${kind} fallback after restart clears only its own anonymous permission`, async context => {
    const w = await World.open(context);
    const gen = await finish(w);
    await take(w, continuation(gen), 'next');
    await take(w, unknownApproval, 'next');
    await take(w, approvalPrompt('identified'), 'next');
    await take(w, {kind: 'question-continuing', attention: unknown}, 'next');
    await take(w, unknownApproval, 'other');
    await w.crashAndRestart();
    const before = record(w);
    assert.equal(before.attention.items.length, 4);
    assert.equal(await take(w, continuation(gen + 1, 'first', kind), 'next'), 'stale');
    assert.equal(await take(w, continuation(gen, 'first', kind), 'wrong'), 'stale');
    assert.deepEqual(record(w), before);
    await take(w, continuation(gen, 'first', kind), 'next');
    const ended = record(w);
    assert.deepEqual(ended.attention.items, before.attention.items.slice(1));
    assert.equal(ended.outcome.notices.length, kind === 'turn-ended' ? 2 : 1);
    assert.equal(await take(w, continuation(gen, 'first', kind), 'next'), 'stale');
    assert.equal(w.published.filter(({message}) => message.type === 'org.bunny.attention.cleared').length, 1);
  });
}

it('a prompt hook that arrived first still permits a matching terminal with the immediate predecessor only', async context => {
  const w = await World.open(context);
  const gen = await finish(w);
  await take(w, turnStarted, 'second');
  await take(w, turnEnded, 'second');
  await take(w, turnStarted, 'third');
  assert.equal(await take(w, continuation(gen, 'first', 'turn-ended'), 'third'), 'stale');
  assert.equal(record(w).work.state, 'active');
  assert.equal(await take(w, continuation(gen, 'second', 'turn-ended'), 'third'), 'applied');
  assert.equal(record(w).work.state, 'idle');
  await take(w, runtimeEnded, 'third');
  await take(w, turnStarted, 'different');
  await take(w, turnEnded, 'different');
  assert.notEqual(record(w).generation, gen);
  assert.equal(await take(w, continuation(gen, 'different'), 'replay'), 'stale');
});

it('a continuation cannot replace ordered work, a child, or an ambiguous turn', async context => {
  const w = await World.open(context);
  const gen = await finish(w);
  await take(w, {kind: 'evidence-unavailable', dimension: 'turn', reason: 'ambiguous'});
  assert.equal(await take(w, continuation(gen), 'next'), 'stale');
  const child = await World.open(context);
  const parent = {status: 'known', identity: {...identity, sessionId: 'parent'}} as const;
  await take(child, turnStarted, 'first', {parent});
  await take(child, turnEnded, 'first', {parent});
  assert.equal(await take(child, continuation(record(child).generation), 'next'), 'stale');
  const ordered = await World.open(context);
  const ordering = {status: 'known', authority: feed.sourceId, epoch: 'first', sequence: 1} as const;
  await take(ordered, turnStarted, 'first', {ordering});
  await take(ordered, turnEnded, 'first', {ordering: {...ordering, sequence: 2}});
  assert.equal(await take(ordered, continuation(record(ordered).generation), 'next'), 'stale');
});

it('an unselected Interrupt prevents a later automatic start without changing the selected finish', async context => {
  for (const restart of [false, true]) {
    const w = await World.open(context);
    const gen = await finish(w);
    const before = record(w);
    const index = w.published.length;
    await take(w, {kind: 'turn-interrupted'}, 'next');
    assert.deepEqual(record(w), before);
    assert.equal(w.published.length, index);
    if (restart) await w.crashAndRestart();
    assert.equal(await take(w, continuation(gen), 'next'), 'stale');
    assert.deepEqual(record(w), before);
    assert.equal(await take(w, continuation(gen), 'another'), 'applied');
    await take(w, {kind: 'turn-interrupted'}, 'other');
    assert.equal(await take(w, continuation(gen, 'first', 'turn-ended'), 'another'), 'applied');
    assert.equal(record(w).work.state, 'idle');
  }
});

it('an overtaking Interrupt keeps unrelated waits and prevents revival after their resolution', async context => {
  const w = await World.open(context);
  const gen = await finish(w);
  await take(w, approvalPrompt('held'));
  await take(w, unknownApproval, 'next');
  await take(w, {kind: 'turn-interrupted'}, 'next');
  assert.deepEqual(record(w).attention.items.map(item => item.id), [{status: 'known', id: 'held'}]);
  await take(w, {kind: 'attention-resolved', attention: {status: 'known', id: 'held'}});
  assert.equal(record(w).attention.items.length, 0);
  assert.equal(await take(w, continuation(gen), 'next'), 'stale');
  assert.equal(record(w).work.state, 'idle');
});

it('guarding an overtaken start never retires a later approval, even on the same turn', async context => {
  const w = await World.open(context);
  const gen = await finish(w);
  const interrupt = {kind: 'turn-interrupted'} as const;
  await take(w, unknownApproval, 'next');
  await take(w, interrupt, 'next');
  const at = w.clock.now();
  assert.equal(record(w).attention.items.length, 0);
  await take(w, unknownApproval, 'next');
  await take(w, approvalPrompt('identified'), 'next');
  const after = record(w);
  assert.deepEqual(after.attention.items.map(item => item.id.status), ['unknown','known']);
  await w.crashAndRestart();
  assert.equal(await take(w, interrupt, 'next', {observedAtMs: at}), 'duplicate');
  assert.equal(await take(w, continuation(gen), 'next'), 'stale');
  assert.deepEqual(record(w), after);
  await take(w, interrupt, 'next');
  assert.deepEqual(record(w).attention.items.map(item => item.id), [{status: 'known', id: 'identified'}]);
  await take(w, {kind: 'attention-resolved', attention: {status: 'known', id: 'identified'}}, 'next');
  assert.equal(record(w).attention.items.length, 0);
  assert.equal(await take(w, continuation(gen), 'next'), 'stale');
});

it('at the guard limit no delayed start can evict an earlier interruption or hide fresh attention', async context => {
  const w = await World.open(context);
  const gen = await finish(w);
  const selected = record(w);
  for (let index = 0; index < 257; index++) await take(w, {kind: 'turn-interrupted'}, 'interrupted-' + index);
  await w.crashAndRestart();
  for (const turn of ['interrupted-0', 'interrupted-256', 'unverified']) {
    assert.equal(await take(w, continuation(gen), turn), 'stale');
  }
  assert.deepEqual(record(w), selected);
  await take(w, unknownApproval, 'interrupted-0');
  assert.equal(record(w).attention.items.length, 1);
  await take(w, {kind: 'turn-interrupted'}, 'interrupted-0');
  assert.equal(record(w).attention.items.length, 0);
  await take(w, turnStarted, 'real');
  await take(w, turnEnded, 'real');
  assert.equal(await take(w, continuation(gen, 'real'), 'fresh'), 'applied');
});

function fresh(startedAtMs: number, kind: 'turn-started' | 'turn-ended' | 'turn-interrupted' = 'turn-started'): LifecycleEvent {
  return {kind, resume: {startedAtMs}};
}

it('fresh work survives either SessionStart order, including a missing hook after an earlier generation ended', async context => {
  for (const order of ['before', 'after', 'missing']) {
    const w = await World.open(context);
    const gen = await finish(w);
    await take(w, runtimeEnded);
    assert.equal(w.store.records().length, 0);
    if (order === 'before') await take(w, {kind: 'session-started'}, 'resume');
    const start = w.clock.now() + 1;
    assert.equal(await take(w, fresh(start), 'resume'), 'applied');
    if (order === 'after') await take(w, {kind: 'session-started'}, 'resume');
    const current = record(w);
    assert.ok(current.generation > gen);
    assert.deepEqual(current.turn, {status: 'known', id: 'resume'});
    assert.equal(current.work.state, 'active');
    assert.equal(await take(w, fresh(start), 'resume', {observedAtMs: start}), 'stale');
    await take(w, approvalPrompt('legitimate'), 'resume');
    assert.equal(await take(w, fresh(start + 1, 'turn-ended'), 'resume'), 'stale');
    assert.equal(await take(w, fresh(start, 'turn-ended'), 'other'), 'stale');
    assert.equal(await take(w, fresh(start, 'turn-ended'), 'resume'), 'applied');
    assert.equal(record(w).work.state, 'idle');
    assert.equal(record(w).attention.items.length, 1);
    assert.equal(record(w).outcome.notices.length, 1);
    await take(w, turnEnded, 'resume');
    assert.equal(record(w).outcome.notices.length, 1);
    await take(w, runtimeEnded, 'resume');
    assert.equal(await take(w, fresh(start), 'resume', {observedAtMs: start}), 'stale');
    assert.equal(w.store.records().length, 0);
  }
});

it('a fresh resume can never switch selected work, replace a finish, or end an ordinary prompt', async context => {
  const w = await World.open(context);
  await take(w, turnStarted);
  const before = record(w), t = w.clock.now() + 1;
  assert.equal(await take(w, fresh(t), 'other'), 'stale');
  assert.equal(await take(w, fresh(t, 'turn-ended')), 'stale');
  assert.deepEqual(record(w), before);
  await take(w, turnEnded);
  assert.equal(await take(w, fresh(w.clock.now() + 1), 'other'), 'stale');
  await take(w, runtimeEnded);
  await take(w, {kind:'session-started'}, 'new');
  await take(w, unknownApproval, 'pending');
  const waiting = record(w);
  assert.equal(await take(w, fresh(w.clock.now() + 1), 'other'), 'stale');
  assert.deepEqual(record(w), waiting);
});

it('neither a restart, a newer retirement nor an overtaking terminal can revive an unseen resume', async context => {
  const w = await World.open(context);
  const expired = w.clock.now();
  w.clock.advance(30_001);
  assert.equal(await take(w, fresh(expired), 'unseen', {observedAtMs: expired}), 'stale');
  const t = w.clock.now();
  w.clock.advance(1); await w.crashAndRestart();
  assert.equal(await take(w, fresh(t), 'unseen', {observedAtMs:t}), 'stale');
  await take(w, turnStarted);
  const initial = w.clock.now();
  await take(w, runtimeEnded);
  assert.equal(await take(w, fresh(initial), 'unseen', {observedAtMs:initial}), 'stale');
  for (const kind of ['turn-ended', 'turn-interrupted'] as const) {
    const at = w.clock.now() + 1;
    await take(w, {kind}, kind);
    assert.equal(await take(w, fresh(at), kind, {observedAtMs:at}), 'stale');
    assert.equal(w.store.records().length, 0);
  }
  await take(w, {kind:'session-started'}, 'new');
  assert.equal(await take(w, fresh(w.clock.now() + 1), 'turn-interrupted'), 'stale');
  assert.equal(await take(w, fresh(w.clock.now() + 1), 'new'), 'applied');
});

it('SessionEnd or a matching bound fallback before delivery prevents a fresh start even without a session', async context => {
  for (const guarded of [false, true]) for (const end of ['runtime', 'runtime-no-turn', 'turn-ended', 'turn-interrupted'] as const) {
    const w = await World.open(context);
    if (guarded) {await finish(w); await take(w, runtimeEnded);}
    const at = w.clock.now() + 1;
    w.clock.advance(1);
    if (end === 'runtime' || end === 'runtime-no-turn') {
      await take(w, runtimeEnded, 'late', end === 'runtime' ? {} : {turn: unknown});
    } else await take(w, fresh(at, end), 'late');
    assert.equal(await take(w, fresh(at), 'late', {observedAtMs: at}), 'stale', end);
    assert.equal(w.store.records().length, 0);
    await w.crashAndRestart();
    assert.equal(w.rows('SELECT * FROM core_session_guards').length, guarded ? 2 : 1);
    assert.equal(await take(w, fresh(w.clock.now() + 1), 'new'), 'applied');
  }
});

it('early identified waits survive retirement and bind only their own subsequent start', async context => {
  for (const source of ['new', 'retired', 'idle']) {
    const w = await World.open(context);
    if (source !== 'new') {
      await finish(w);
      await take(w, runtimeEnded);
      assert.equal(await take(w, approvalPrompt('retired')), 'stale');
      assert.equal(await take(w, unknownApproval, 'next'), 'stale');
      assert.equal(w.store.records().length, 0);
    }
    if (source === 'idle') await take(w, {kind: 'session-started'}, 'next');
    const start = w.clock.now() + 1;
    w.clock.advance(1);
    assert.equal(await take(w, approvalPrompt('request'), 'next'), 'applied');
    await take(w, approvalPrompt('another'), 'next');
    await take(w, approvalResolved('another'), 'next');
    const waiting = record(w);
    assert.equal(waiting.attention.items.length, 1);
    assert.notEqual(waiting.work.state, 'active');
    assert.equal(await take(w, fresh(start), 'wrong', {observedAtMs: start}), 'stale');
    assert.equal(await take(w, fresh(start), 'next', {observedAtMs: start}), 'applied');
    assert.equal(record(w).work.state, 'active');
    assert.deepEqual(record(w).attention.items, waiting.attention.items);
    await w.crashAndRestart();
    assert.deepEqual(record(w).attention.items, waiting.attention.items);
    assert.equal(await take(w, fresh(start, 'turn-ended'), 'next'), 'applied');
    assert.equal(record(w).attention.items.length, 1);
    await take(w, approvalResolved('request'), 'next');
    assert.deepEqual(record(w).attention.items, []);
  }
});

it('a near-expired retirement cannot lose a newer end or extend its original lifetime', async context => {
  const w = await World.open(context);
  await finish(w); await take(w, runtimeEnded);
  w.clock.advance(86_400_000 - 5);
  const at = w.clock.now();
  await take(w, fresh(at, 'turn-interrupted'), 'unseen');
  w.clock.advance(6);
  await w.store.refresh();
  assert.equal(await take(w, fresh(at), 'unseen', {observedAtMs: at}), 'stale');
  assert.equal(w.store.records().length, 0);
  assert.equal(await take(w, approvalPrompt('ordinary'), 'first'), 'applied');
  assert.equal(record(w).attention.items.length, 1);
});

it('an excess of unseen ends cannot evict ordinary guards or restore work at the resume limit', async context => {
  const w = await World.open(context);
  await finish(w); await take(w, runtimeEnded);
  const at = w.clock.now() + 1;
  w.clock.advance(1);
  for (let n = 0; n < 129; n++) {
    await take(w, runtimeEnded, 'missing', {identity: {...identity, sessionId: 'other-' + String(n)}});
  }
  assert.equal(w.rows('SELECT * FROM core_session_guards').length, 129);
  assert.equal(await take(w, fresh(at), 'missing', {identity: {...identity, sessionId: 'other-0'}, observedAtMs: at}), 'stale');
  assert.equal(await take(w, turnStarted, 'first'), 'stale');
  assert.equal(await take(w, approvalPrompt('real'), 'legitimate'), 'applied');
  assert.equal(record(w).attention.items.length, 1);
  w.clock.advance(30_001); await w.store.refresh();
  assert.equal(w.rows('SELECT * FROM core_session_guards').length, 1);
  assert.equal(await take(w, fresh(w.clock.now() + 1), 'new', {identity: {...identity, sessionId: 'other-0'}}), 'applied');
});

for (const source of ['fallback', 'stop'] as const) {
  it('the 257th ' + source + ' keeps the closed-turn limit in force for its whole delivery window', async context => {
    const w = await World.open(context);
    await finish(w); await take(w, runtimeEnded);
    const close = (id: string, at: number) => take(w, source === 'stop' ? turnEnded : fresh(at, 'turn-ended'), id);
    for (let i = 0; i < 256; i++) await close('old-' + String(i), w.clock.now() + 1);
    w.clock.advance(25_000);
    const at = w.clock.now();
    await close('overtaken', at);
    w.clock.advance(6_000); await w.store.refresh();
    assert.equal(await take(w, fresh(at), 'overtaken', {observedAtMs: at}), 'stale');
    assert.equal(w.store.records().length, 0);
    await w.crashAndRestart();
    assert.equal(await take(w, fresh(w.clock.now() + 1), 'unknown'), 'stale');
    w.clock.advance(24_001); await w.store.refresh();
    assert.equal(await take(w, fresh(w.clock.now() + 1), 'new'), 'applied');
  });
}

it('a delayed start cannot outlive an ordinary retirement evicted during its delivery window', async context => {
  const w = await World.open(context);
  await take(w, {kind: 'session-started'});
  const at = w.clock.now();
  await take(w, runtimeEnded, 'old', {turn: unknown});
  for (let n = 0; n < 128; n++) {
    const other = {identity: {...identity, sessionId: 'retired-' + String(n)}};
    await take(w, turnStarted, 'first', other);
    await take(w, runtimeEnded, 'first', other);
  }
  assert.equal(w.rows('SELECT * FROM core_session_guards').length, 128);
  assert.equal(await take(w, fresh(at), 'delayed', {observedAtMs: at}), 'stale');
  assert.equal(await take(w, fresh(w.clock.now() + 1), 'fresh'), 'applied');
});

for (const kind of ['working', 'before-start', 'known', 'ambiguous'] as const) {
  it('an old SessionEnd cannot erase newer ' + kind + ' evidence, including after reopening', async context => {
    const w = await World.open(context);
    const start = w.clock.now() + 1;
    if (kind !== 'before-start') await take(w, fresh(start), 'next');
    if (kind !== 'working') await take(w, kind === 'ambiguous' ? unknownApproval : approvalPrompt('held'), 'next');
    const latest = w.clock.now();
    // A late hook must not lower the cutoff for a later SessionEnd.
    await take(w, {kind: 'session-started'}, 'next', {turn: unknown, observedAtMs: start - 1});
    await w.crashAndRestart();
    const live = record(w);
    if (kind !== 'working') assert.equal(live.attention.items.length, 1);
    for (const observedAtMs of [latest - 1, latest]) {
      assert.equal(await take(w, runtimeEnded, 'old', {turn: unknown, observedAtMs}), 'stale');
      assert.deepEqual(record(w), live);
    }
    assert.equal(await take(w, runtimeEnded, 'next', {turn: unknown}), 'applied');
    assert.equal(w.store.records().length, 0);
  });
}

for (const existing of [false, true]) {
  it('only evidence newer than an observed end can restore an identified wait on a ' + (existing ? 'retired' : 'missing') + ' root', async context => {
    const w = await World.open(context);
    if (existing) await finish(w);
    w.clock.advance(10);
    const end = w.clock.now();
    w.clock.advance(5);
    await take(w, runtimeEnded, 'old', {observedAtMs: end, turn: unknown});
    assert.equal(await take(w, {kind: 'session-started'}, 'old', {turn: unknown, observedAtMs: end - 3}), 'stale');
    assert.equal(await take(w, approvalPrompt('old'), 'delayed', {observedAtMs: end - 1}), 'stale');
    assert.equal(w.store.records().length, 0);
    assert.equal(await take(w, approvalPrompt('new'), 'next', {observedAtMs: end + 1}), 'applied');
    assert.equal(await take(w, approvalPrompt('late'), 'delayed', {observedAtMs: end - 1}), 'stale');
    assert.equal(await take(w, unknownApproval, 'next'), 'applied');
    assert.equal(record(w).attention.items.length, 2);
  });
}

it('a late end uses its observation instant to distinguish an old request from a new activation', async context => {
  const w = await World.open(context);
  await finish(w);
  const end = w.clock.now() + 1;
  w.clock.advance(10);
  await take(w, runtimeEnded, 'old', {observedAtMs: end, turn: unknown});
  await take(w, runtimeEnded, 'old', {observedAtMs: end + 2, turn: unknown});
  assert.equal(await take(w, approvalPrompt('late'), 'delayed', {observedAtMs: end + 1}), 'stale');
  const next = end + 3;
  assert.equal(await take(w, approvalPrompt('new'), 'next', {observedAtMs: next + 1}), 'applied');
  assert.equal(await take(w, fresh(next), 'next', {observedAtMs: next}), 'applied');
  assert.equal(record(w).work.state, 'active');
  assert.equal(record(w).attention.items.length, 1);
  assert.equal(await take(w, runtimeEnded, 'next', {turn: unknown}), 'applied');
});

it('a tied request remains uncertain without establishing active work', async context => {
  const w = await World.open(context);
  await finish(w);
  const end = w.clock.now() + 1;
  await take(w, runtimeEnded, 'old', {turn: unknown});
  assert.equal(await take(w, approvalPrompt('tied'), 'next', {observedAtMs: end}), 'applied');
  assert.equal(await take(w, fresh(end), 'next', {observedAtMs: end}), 'stale');
  assert.equal(record(w).attention.items.length, 1);
  assert.notEqual(record(w).work.state, 'active');
  assert.equal(await take(w, runtimeEnded, 'next', {turn: unknown}), 'applied');
});
