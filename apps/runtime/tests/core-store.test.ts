// The core store (Hub #831, #1865): the core's sessions in its own SQLite tables, each change committed with the 2.0
// messages it publishes, the published records, history and the intake it took in one transaction, then published
// through the outbox. These tests drive the store directly, as the core does, with a recording participant in place of
// the bus, and check the store's rows and what went out.
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {compareDelivery, errorBody, type Message} from '@jimmie-potts/event-contracts/v2';
import type {Session30Record} from '@jimmie-potts/event-contracts/v2/families';
import {SdkError, type LogFields, type Logger} from '@jimmie-potts/sdk';
import {countCommits} from '@jimmie-potts/sdk/testing';
import {CoreStore, SAVE_COST, type Deriver} from '../src/core/store.js';
import {producerSource} from '../src/hook/index.js';
import {holdRuntimeLease} from '../src/lease.js';
import {MODULE_SCOPE, record, runtimeResource} from '../src/record.js';
import {
  CHILD, CHILD_ID, IDENTITY, OTHER, OTHER_ID, SESSION_ID, approvalPrompt, approvalResolved, lifecycleOf, runtimeEnded, sessionStarted, turnEnded, turnStarted,
  unknownApproval,
} from './fixtures/agents.js';
import {fillDisk} from './fixtures/disk.js';
import {World, lifecycleMessage} from './fixtures/store-world.js';
import {START, flush, it, manualClock, stateDir} from './support.js';

const sessions = (messages: readonly Message[]): Session30Record[] =>
  messages.filter(message => message.type === 'org.bunny.session.updated').map(message => message.data as Session30Record);
const types = (messages: readonly Message[]): string[] => messages.map(message => message.type);

it('a label save completes its action in its own transaction, including a save with no published state change', async context => {
  const world = await World.open(context);
  await world.observe(sessionStarted);
  const changes: number[] = [];
  const complete = (change: {messages: readonly Message[]}): void => { changes.push(change.messages.length); };
  await world.setLabel(IDENTITY, 'Label', complete);
  await world.setLabel(IDENTITY, 'Label', complete);
  assert.deepEqual(changes, [1, 0], 'completion is part of the save even when the session record is unchanged');
  world.clock.advance(86_400_001);
  await world.store.refresh();
  assert.deepEqual(changes, [1, 0], 'a due change completes no label action');
  assert.deepEqual(world.store.records(), [], 'it expired the session');
});

const wrappedEnospc = (): Error => new Error('database operation failed', {cause: Object.assign(new Error('filesystem is full'), {code: 'ENOSPC'})});

function failStoreExec(database: DatabaseSync, shouldFail: (sql: string) => boolean, error: () => Error): DatabaseSync {
  return new Proxy(database, {
    get(target, property) {
      if (property === 'exec') return (sql: string): void => {
        if (shouldFail(sql)) throw error();
        target.exec(sql);
      };
      const value: unknown = Reflect.get(target, property, target);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]): unknown => {
        const result: unknown = Reflect.apply(value, target, args);
        return result;
      };
    },
  });
}

it('classifies a wrapped ENOSPC while the core opens its store as full', async context => {
  const database = new DatabaseSync(join(await stateDir(context), 'startup-full.sqlite'));
  const store = new CoreStore({
    database: failStoreExec(database, sql => sql.includes('CREATE TABLE IF NOT EXISTS core_sessions'), wrappedEnospc),
    clock: {now: () => START},
    sdk: {source: 'bunny/core', publishMessage: <T extends object>(_key: string, message: Message<T>): Promise<Message<T>> => Promise.resolve(message)},
    onError: () => {},
  });
  context.after(() => { store.close(); database.close(); });

  await assert.rejects(store.open(AbortSignal.abort()), /storage-unavailable/);
  assert.deepEqual(store.writeHealth, {status: 'refusing', code: 'capacity', since: START, count: 1}, 'the startup path follows the wrapped filesystem error');
  assert.equal(store.isOpen, false, 'and the store can be opened again');
});

it('classifies a wrapped ENOSPC on a core transaction as full without taking or publishing the observation', async context => {
  let failCommit = false;
  const world = await World.open(context, {wrap: database => failStoreExec(database, sql => failCommit && sql === 'COMMIT', wrappedEnospc)});
  await world.observe(sessionStarted);
  const before = world.snapshot();
  const published = world.published.length;
  failCommit = true;

  const result = await world.observe(turnStarted, {turn: 'turn-2'});
  assert.deepEqual(result, {ok: false, code: 'storage-failed', full: true});
  assert.deepEqual(world.store.writeHealth, {status: 'refusing', code: 'capacity', since: START, count: 1}, 'the transaction path follows the wrapped filesystem error');
  assert.deepEqual(world.snapshot(), before, 'nothing from the failed transaction committed');
  assert.equal(world.published.length, published, 'nothing from the failed transaction was published');
});

it('a refused write with an unreadable commit counter records one failure and consumes the outbox rejection', async context => {
  const world = await World.open(context);
  // Simulate loss of the counter in this disposable store. Both the write and its verification fail.
  world.db.exec('DROP TABLE core_revision');
  await assert.rejects(world.store.transaction(() => {}), /core_revision/);
  assert.deepEqual(world.store.writeHealth, {status: 'refusing', code: 'internal', since: START, count: 1});
  assert.equal(world.store.revision, 0);
  assert.equal(world.published.length, 0);
});

it('a verified commit installs part state before publication and preserves the result if a callback throws', async context => {
  const world = await World.open(context);
  const installed: string[] = [];
  world.publishing = () => { assert.deepEqual(installed, ['committed']); };
  const outcome = await world.store.transaction(tx => {
    tx.afterCommit?.(() => { throw new Error('synthetic callback failure'); });
    tx.afterCommit?.(() => { installed.push('committed'); });
    tx.add('bunny.state.session.synthetic', {
      kind: 'removal', type: 'org.bunny.session.removed', subject: 'synthetic',
      dataschema: 'https://bunny.invalid/events/removal/2.0',
      data: {entity: {family: 'session', id: 'synthetic'}, revision: tx.revision(), reason: 'deleted'},
    });
    return 'saved';
  });
  assert.equal(outcome, 'saved');
  await flush();
  assert.equal(world.published.length, 1);
  assert.deepEqual(installed, ['committed']);
});

it('a committed observation publishes its session state and occurrence after the commit, with history and the intake in the same transaction', async context => {
  const world = await World.open(context);
  assert.deepEqual(await world.observe(sessionStarted), {ok: true, revision: 1, outcome: 'applied'});
  const prompt = await world.observe(approvalPrompt('approval-1'), {sequence: 1});
  assert.equal(prompt.ok, true);
  const messages = world.since(0);
  assert.deepEqual(types(messages), ['org.bunny.session.updated', 'org.bunny.session.updated', 'org.bunny.attention.raised']);
  const [created, waiting, raised] = messages;
  assert.equal(created?.source, 'bunny/core');
  assert.equal((created?.data as Session30Record).revision, 1, 'the record carries the revision of its change');
  assert.equal((created?.data as Session30Record).generation, 1, 'a new record\'s generation is its admission revision');
  assert.deepEqual((waiting?.data as Session30Record).attention.items, [{id: {status: 'known', id: 'approval-1'}, kind: 'approval', turn: {status: 'known', id: 'turn-1'}}]);
  assert.deepEqual(raised?.data, {
    session: SESSION_ID, identity: IDENTITY, turn: {status: 'known', id: 'turn-1'}, observedAtMs: START,
    ordering: {status: 'known', authority: 'claude-code', epoch: 'epoch-1', sequence: 1}, revision: 2,
    attention: {id: {status: 'known', id: 'approval-1'}, kind: 'approval', turn: {status: 'known', id: 'turn-1'}},
  });
  assert.equal(raised?.time, waiting?.time, 'one change\'s messages share their time');
  // Stored with the change: the session row, the record, the revision, the history of the occurrence and the intake.
  assert.deepEqual(world.rows('SELECT id, revision, generation FROM core_sessions'), [{id: SESSION_ID, revision: 2, generation: 1}]);
  const [stored] = world.store.sessions();
  assert.deepEqual(stored?.attention, (waiting?.data as Session30Record).attention.items, 'the row holds the session the record shows');
  assert.equal(stored?.seen.length, 2, 'with its private bookkeeping');
  assert.deepEqual(world.rows('SELECT value FROM core_revision'), [{value: 2}]);
  // History (#782) keeps each state as a compact change event, what changed since the record it held, and the
  // occurrence whole, all in the change's own transaction.
  const history = world.rows('SELECT kind, revision, type, message_id, record FROM core_history ORDER BY seq') as {kind: string; revision: number; type: string; message_id: string; record: string}[];
  assert.deepEqual(history.map(row => [row.kind, row.revision, row.type, row.message_id]), [
    ['change', 1, 'org.bunny.session.updated', created?.id], ['change', 2, 'org.bunny.session.updated', waiting?.id], ['occurrence', 2, 'org.bunny.attention.raised', raised?.id],
  ]);
  const [first, second] = history.map(row => JSON.parse(row.record) as {family: string; id: string; revision: number; previous: number | null; changed: Record<string, unknown>; removed: string[]});
  assert.deepEqual([first?.family, first?.id, first?.revision, first?.previous], ['session', SESSION_ID, 1, null], 'a new entity changes from nothing');
  assert.ok(first !== undefined && 'identity' in first.changed && !('id' in first.changed) && !('revision' in first.changed));
  assert.deepEqual([second?.revision, second?.previous, second?.removed], [2, 1, []]);
  assert.deepEqual(second?.changed.attention, (waiting?.data as Session30Record).attention, 'only what changed, with its new value');
  assert.equal('identity' in (second?.changed ?? {}), false, 'not a snapshot: what stayed the same is left out');
  assert.deepEqual(JSON.parse(history[2]?.record ?? '{}'), raised, 'an occurrence is kept whole');
  assert.equal(world.rows('SELECT * FROM core_taken').length, 2, 'both observations, by (source, id)');
  assert.deepEqual(world.rows('SELECT * FROM bunny_outbox'), [], 'published, so the outbox let them go');
});

it('the store keeps each session in a row of its own, with no state table in the old Hub adapter\'s format, and reads back what it committed', async context => {
  const world = await World.open(context);
  await world.observe(turnStarted, {title: {value: 'Port the core', source: 'user'}, sequence: 1});
  await world.observe(sessionStarted, {identity: CHILD, parent: {status: 'known', identity: IDENTITY}, turn: null});
  await world.observe(turnEnded, {sequence: 2});
  const notice = world.store.records().find(record => record.id === SESSION_ID)?.outcome.notices[0]?.id ?? '';
  assert.equal((await world.acknowledge(IDENTITY, notice, 'nanoleaf')).ok, true);
  await world.observe(runtimeEnded, {identity: OTHER, sequence: 3});
  await world.observe(sessionStarted, {identity: OTHER});
  await world.observe(runtimeEnded, {identity: OTHER, sequence: 4});
  const columns = (world.rows('PRAGMA table_info(core_sessions)') as {name: string; type: string; pk: number}[]).map(({name, type, pk}) => [name, type, pk]);
  assert.deepEqual(columns, [['id', 'TEXT', 1], ['revision', 'INTEGER', 0], ['generation', 'INTEGER', 0], ['session', 'TEXT', 0]]);
  assert.deepEqual(world.rows('SELECT name FROM sqlite_master WHERE name = \'state\''), [], 'no state table');
  const before = world.store.sessions();
  assert.equal(before.length, 2);
  assert.deepEqual(world.rows('SELECT id FROM core_session_guards'), [{id: OTHER_ID}], 'the retired session leaves its guard');
  await world.crashAndRestart();
  // The start transaction stores the restart's marking on the running child (#1865 step 8), and nothing else changes.
  const marked = before.map(session => session.id === CHILD_ID ? {...session, restartUnconfirmed: true as const} : session);
  assert.deepEqual(world.store.sessions(), marked, 'every committed session, with its generation, notices, acknowledgments and bookkeeping');
  assert.equal(world.store.records().find(record => record.id === SESSION_ID)?.title?.value, 'Port the core');
  assert.deepEqual(world.store.records().find(record => record.id === SESSION_ID)?.outcome.notices[0]?.acknowledgedBy, ['nanoleaf']);
  assert.deepEqual((await world.observe(turnStarted, {identity: OTHER, turn: 'turn-old', sequence: 3})), {ok: true, revision: world.store.revision, outcome: 'stale'},
    'and the retirement guard still holds after the restart');
});

it('each occurrence follows MAPPING.md: resolved, turn-ended, turn-retired, and a runtime end before each removal', async context => {
  const world = await World.open(context);
  await world.observe(turnStarted, {sequence: 1});
  await world.observe(approvalPrompt('approval-1'), {sequence: 2});
  let from = world.published.length;
  await world.observe(approvalResolved('approval-1'), {sequence: 3});
  const resolved = world.since(from).find(message => message.type === 'org.bunny.attention.cleared');
  assert.equal((resolved?.data as {cause: string}).cause, 'resolved');

  // A turn end forgets its turn's approvals without a request ID, and retains a notice.
  await world.observe(unknownApproval, {sequence: 4});
  from = world.published.length;
  await world.observe(turnEnded, {sequence: 5});
  const ended = world.since(from);
  assert.deepEqual(types(ended), ['org.bunny.session.updated', 'org.bunny.attention.cleared', 'org.bunny.turn.ended']);
  const record = sessions(ended)[0];
  assert.equal(record?.work.state, 'idle');
  assert.equal(record?.outcome.notices.length, 1);
  assert.equal((ended[1]?.data as {cause: string}).cause, 'turn-ended');
  assert.equal((ended[2]?.data as {noticeId?: string}).noticeId, record?.outcome.notices[0]?.id, 'turn-ended names the notice it retained');

  // A newer turn retires the old one: an approval without a request ID raised there is cleared, naming both turns.
  await world.observe(unknownApproval, {turn: 'turn-1', sequence: 6});
  from = world.published.length;
  await world.observe(turnStarted, {turn: 'turn-2', sequence: 7});
  const retired = world.since(from).find(message => message.type === 'org.bunny.attention.cleared');
  assert.equal((retired?.data as {cause: string}).cause, 'turn-retired');
  assert.deepEqual((retired?.data as {turn: unknown}).turn, {status: 'known', id: 'turn-2'}, 'the observation\'s turn');
  assert.deepEqual((retired?.data as {attention: {turn: unknown}}).attention.turn, {status: 'known', id: 'turn-1'}, 'the turn it was raised on');

  // A runtime end retires the record and its known descendants: session-ended, then one removal per record.
  await world.observe(sessionStarted, {identity: CHILD, parent: {status: 'known', identity: IDENTITY}, turn: null});
  from = world.published.length;
  await world.observe(runtimeEnded, {turn: 'turn-2', sequence: 8});
  const gone = world.since(from);
  assert.deepEqual(types(gone), ['org.bunny.session.ended', 'org.bunny.session.removed', 'org.bunny.session.removed']);
  assert.equal((gone[0]?.data as {session: string}).session, SESSION_ID);
  assert.deepEqual(gone.slice(1).map(message => (message.data as {entity: {id: string}; reason: string})).map(({entity, reason}) => [entity.id, reason]).sort(),
    [[SESSION_ID, 'retired'], [CHILD_ID, 'retired']].sort());
  assert.deepEqual(world.store.records(), []);
  assert.deepEqual((world.rows('SELECT type FROM core_history ORDER BY seq') as {type: string}[]).map(row => row.type).slice(-3),
    ['org.bunny.session.ended', 'org.bunny.session.removed', 'org.bunny.session.removed'], 'history keeps what happened');
});

it('a finished turn stays on its session record as an unread notice; it is no inbox item', async context => {
  const world = await World.open(context);
  await world.observe(turnStarted);
  await world.observe(turnEnded);
  const messages = world.since(0);
  assert.equal(messages.some(message => message.dataschema.includes('/inbox-item/')), false);
  const record = world.store.records()[0];
  assert.deepEqual(record?.outcome.notices.map(notice => [notice.turn, notice.acknowledgedBy]), [[{status: 'known', id: 'turn-1'}, []]]);
});

it('owner-started clearings carry the session\'s current turn, the owner\'s instant and unknown ordering', async context => {
  const world = await World.open(context);
  await world.observe(turnStarted, {sequence: 1});
  await world.observe(unknownApproval, {sequence: 2});
  // Explicit approval recovery needs running work a core restart left unconfirmed (Hub #1947): silence alone leaves work
  // confirmed, however long it lasts.
  world.clock.advance(300_000);
  await world.store.refresh();
  assert.deepEqual(await world.recoverApproval(IDENTITY, 'turn-1'), {ok: false, code: 'invalid-state'}, 'five silent minutes leave work confirmed');
  await world.crashAndRestart();
  await world.store.refresh();
  const from = world.published.length;
  const recovered = await world.recoverApproval(IDENTITY, 'turn-1');
  assert.equal(recovered.ok, true);
  const cleared = world.since(from).find(message => message.type === 'org.bunny.attention.cleared');
  assert.deepEqual({...cleared?.data as object, revision: 0}, {
    session: SESSION_ID, identity: IDENTITY, turn: {status: 'known', id: 'turn-1'}, observedAtMs: START + 300_000, ordering: {status: 'unknown'}, revision: 0,
    attention: {id: {status: 'unknown'}, kind: 'approval', turn: {status: 'known', id: 'turn-1'}}, cause: 'recovered',
  });
  assert.deepEqual(await world.recoverApproval(IDENTITY, 'turn-1'), {ok: false, code: 'invalid-state'}, 'the marker is gone');
});

it('expiry after 24 hours without evidence publishes a removal with reason expired, and the turn-ended occurrence stays in history', async context => {
  const world = await World.open(context);
  await world.observe(turnStarted);
  await world.observe(turnEnded);
  world.clock.advance(86_399_999);
  await world.store.refresh();
  assert.equal(world.store.records().length, 1, 'a millisecond before the day ends, the session stays');
  assert.equal(world.store.nextDue(), START + 86_400_000, 'expiry is the next change due');
  world.clock.advance(1);
  const from = world.published.length;
  assert.equal(await world.store.refresh(), true);
  await flush();
  const removed = world.since(from).filter(message => message.type === 'org.bunny.session.removed');
  assert.deepEqual(removed.map(message => (message.data as {reason: string}).reason), ['expired']);
  assert.deepEqual(world.store.records(), []);
  assert.ok((world.rows('SELECT type FROM core_history') as {type: string}[]).some(row => row.type === 'org.bunny.turn.ended'));
});

it('running work stays confirmed through silence, and nothing falls due before the session expires (Hub #1947)', async context => {
  const world = await World.open(context);
  await world.observe(turnStarted);
  const revision = world.store.revision, from = world.published.length;
  assert.equal(world.store.nextDue(), START + 86_400_000, 'nothing turns on its own before the session expires');
  world.clock.advance(300_000);
  assert.equal(await world.store.refresh(), false, 'five silent minutes publish nothing');
  world.clock.advance(23 * 3_600_000);
  assert.equal(await world.store.refresh(), false, 'nor do 23 hours');
  await flush();
  assert.deepEqual(sessions(world.since(from)), []);
  const [record] = world.store.records();
  assert.deepEqual([record?.work.confidence, record?.work.reasons, record?.revision], ['confirmed', [], revision]);
});

it('after a restart running work is unconfirmed until qualifying evidence, at revisions above every earlier one', async context => {
  const world = await World.open(context);
  await world.observe(turnStarted, {hostSessionId: 'local_0f8e2c4a'});
  const before = world.store.revision;
  const from = world.published.length;
  await world.crashAndRestart();
  const [restarted] = sessions(world.since(from));
  assert.deepEqual([restarted?.work.confidence, restarted?.work.reasons], ['unconfirmed', ['restart']]);
  assert.ok((restarted?.revision ?? 0) > before);
  assert.equal(restarted?.hostSessionId, 'local_0f8e2c4a', 'the host session ID persists in the private store');
  world.clock.advance(1);
  await world.observe(turnStarted, {turn: 'turn-2'});
  assert.deepEqual(world.store.records()[0]?.work.reasons, [], 'a new turn after the start ends it');
  assert.equal(world.store.records()[0]?.hostSessionId, undefined, 'a 1.2 observation without one clears it');
});

it('a full disk refuses the change before anything reports it accepted, changes nothing, and the next change after room is freed is taken', async context => {
  const world = await World.open(context);
  await world.observe(sessionStarted);
  fillDisk(world.db);
  const before = world.snapshot();
  const from = world.published.length;
  const message = lifecycleMessage(lifecycleOf(sessionStarted, world.clock.now(), {identity: CHILD, title: {value: 'x'.repeat(160), source: 'user'}}), world.clock.now());
  const refused = await world.take(message);
  assert.deepEqual(refused, {ok: false, code: 'storage-failed', full: true});
  assert.deepEqual(world.store.writeHealth, {status: 'refusing', code: 'capacity', since: START, count: 1}, 'the store tells a full disk from other failures');
  assert.deepEqual(world.published.slice(from), [], 'nothing published');
  assert.deepEqual(world.snapshot(), before, 'nothing changed');
  assert.equal(world.store.received(message), 'new', 'not taken, so the same message is new again');

  // Room again: the store, which a failed commit leaves as it was, takes the same message.
  world.db.exec('PRAGMA max_page_count = 1073741823');
  assert.equal((await world.take(message)).ok, true);
  assert.deepEqual(sessions(world.since(from)).map(record => record.identity.sessionId), [CHILD.sessionId]);
});

it('a publication refused after the commit is committed and awaiting publication, never a rollback, and goes out later unchanged', async context => {
  const world = await World.open(context);
  world.refuse = new SdkError(errorBody('unavailable', {detail: 'the participant has closed'}));
  const result = await world.observe(sessionStarted);
  assert.deepEqual(result, {ok: true, revision: 1, outcome: 'applied'}, 'the change stands, and is reported as taken');
  await world.observe(turnStarted, {turn: 'turn-2'});
  assert.equal(world.refused.length, 1, 'reported once per run of refusals');
  const [report] = world.refused;
  assert.ok(report instanceof SdkError);
  assert.deepEqual([report.body.error.code, report.body.error.detail], ['unavailable', 'committed, awaiting publication']);
  assert.equal(world.store.records()[0]?.work.state, 'active', 'committed');
  const stored = (world.rows('SELECT message FROM bunny_outbox ORDER BY seq') as {message: string}[]).map(row => JSON.parse(row.message) as Message);
  assert.equal(stored.length, 2);
  assert.equal(world.published.length, 0);

  world.refuse = undefined;
  assert.equal(await world.store.republish(), 2);
  assert.deepEqual(world.published.map(({message}) => compareDelivery(stored.shift(), message)), ['duplicate', 'duplicate'], 'the stored messages, with their id, time and trace');
});

it('a crash between commit and publish loses and duplicates nothing: the restart sends each stored message once, with its id and time', async context => {
  const world = await World.open(context);
  world.dead = true;
  await world.observe(sessionStarted);
  await world.observe(approvalPrompt('approval-1'));
  assert.equal(world.published.length, 0, 'the process died before it published');
  const stored = (world.rows('SELECT message FROM bunny_outbox ORDER BY seq') as {message: string}[]).map(row => JSON.parse(row.message) as Message);
  assert.deepEqual(types(stored), ['org.bunny.session.updated', 'org.bunny.session.updated', 'org.bunny.attention.raised']);

  await world.crashAndRestart();
  // A consumer that drops duplicates by (source, id) sees each message once; the restart's own record follows.
  const seen = new Map<string, Message>();
  for (const {message} of world.published) {
    const prior = seen.get(`${message.source} ${message.id}`);
    assert.notEqual(compareDelivery(prior, message), 'conflict');
    seen.set(`${message.source} ${message.id}`, message);
  }
  for (const message of stored) assert.equal(compareDelivery(seen.get(`${message.source} ${message.id}`), message), 'duplicate', `${message.type} went out as stored`);
  assert.equal(world.published.length, seen.size, 'nothing twice');

  const count = world.published.length;
  await world.crashAndRestart();
  assert.equal(world.published.slice(count).filter(({message}) => stored.some(old => old.id === message.id)).length, 0, 'the next start sends none of them again');
});

// Hub #972: each commit is a sync to disk on the event loop. A change commits once with everything it records, and what
// it published is forgotten in one more commit, after the sends.

/** SQLite's `synchronous = FULL`: each commit syncs to disk before it returns. */
const FULL = 2;

it('an observation commits its change once, and what it published once more, after the sends', async context => {
  const {wrap, commits} = countCommits();
  const world = await World.open(context, {wrap});
  await world.observe(sessionStarted);
  const before = {commits: commits.length, published: world.published.length};
  await world.observe(approvalPrompt('approval-1'));
  assert.deepEqual(types(world.since(before.published)), ['org.bunny.session.updated', 'org.bunny.attention.raised']);
  assert.deepEqual(commits.slice(before.commits), [FULL, FULL],
    'the change with its records, history and intake, then one for the two messages that went out');
  assert.deepEqual(world.rows('SELECT * FROM bunny_outbox'), []);
});

it('opened as the runtime opens it, a change and its publication bookkeeping each commit at FULL', async context => {
  const {wrap, commits} = countCommits();
  const world = await World.open(context, {wrap, wal: true});
  assert.deepEqual([...world.rows('PRAGMA journal_mode'), ...world.rows('PRAGMA locking_mode')], [{journal_mode: 'wal'}, {locking_mode: 'exclusive'}]);
  const before = commits.length;
  await world.observe(sessionStarted);
  await world.observe(approvalPrompt('approval-1'));
  assert.deepEqual(commits.slice(before), [FULL, FULL, FULL, FULL], 'each change, then what it published, each synced');
});

it('a crash after the sends and before their bookkeeping committed sends the change again at the next start, and a consumer that drops duplicates takes it once', async context => {
  const world = await World.open(context, {wal: true});
  await world.observe(sessionStarted);
  const from = world.published.length;
  world.hangAfter = from + 2;
  await world.observe(approvalPrompt('approval-1'));
  const sent = world.since(from);
  assert.deepEqual(types(sent), ['org.bunny.session.updated', 'org.bunny.attention.raised'], 'both went out before the crash');
  assert.equal(world.rows('SELECT * FROM bunny_outbox').length, 2, 'their bookkeeping never committed');

  await world.crashAndRestart();
  const again = world.since(from + 2).filter(message => sent.some(old => old.id === message.id));
  assert.deepEqual(again.map(message => compareDelivery(sent.find(old => old.id === message.id), message)), ['duplicate', 'duplicate'],
    'the restart sends both again, exactly as first sent, so a consumer that drops duplicates takes each once');
  assert.deepEqual(world.rows('SELECT * FROM bunny_outbox'), []);
  const count = world.published.length;
  await world.crashAndRestart();
  assert.equal(world.published.slice(count).filter(({message}) => sent.some(old => old.id === message.id)).length, 0, 'the next start sends neither again');
});

it('a duplicate observation after a restart is dropped by its (source, id), and the same id with other content is a conflict', async context => {
  const world = await World.open(context);
  const message = lifecycleMessage(lifecycleOf(sessionStarted, START), START, 'hook-retried');
  await world.take(message);
  await world.crashAndRestart();
  assert.equal(world.store.received(message), 'duplicate');
  assert.equal(world.store.received({...message, data: {...message.data, observedAtMs: START + 1}}), 'conflict');
});

it('two host-local producers may reuse message, native-event and session IDs without sharing intake or sessions (#566)', async context => {
  const world = await World.open(context, {file: ':memory:'});
  const configuration = {provider: 'claude', client: 'code', sourceId: 'claude-code'} as const;
  const pc = {...configuration, hostId: 'synthetic-pc'};
  const mac = {...configuration, hostId: 'synthetic-mac'};
  const messages = [pc, mac].map(source => ({
    ...lifecycleMessage(lifecycleOf(sessionStarted, START, {
      identity: {...source, sessionId: 'shared-session'}, nativeEventId: 'shared-native-event',
    }), START, 'shared-message'), source: producerSource(source),
  }));
  assert.notEqual(messages[0]?.source, messages[1]?.source, 'the host is part of the credential source');
  assert.notEqual(messages[0]?.subject, messages[1]?.subject, 'the host is part of the session identity');
  for (const message of messages) {
    assert.equal(world.store.received(message), 'new', 'the other host cannot occupy this source/message pair');
    assert.equal((await world.take(message)).ok, true);
  }
  const records = sessions(world.since(0));
  assert.deepEqual(records.map(record => record.identity.hostId).sort(), ['synthetic-mac', 'synthetic-pc']);
  assert.ok(records.every(record => record.identity.sessionId === 'shared-session'));
  assert.deepEqual(world.rows('SELECT source, id FROM core_taken ORDER BY source'),
    messages.map(message => ({source: message.source, id: message.id})).sort((a, b) => a.source.localeCompare(b.source)));
  const before = world.snapshot();
  for (const message of messages) {
    assert.equal(world.store.received(message), 'duplicate');
    assert.equal(world.store.received({...message, data: {...message.data, observedAtMs: START + 1}}), 'conflict');
  }
  assert.deepEqual(world.snapshot(), before, 'duplicate/conflict classification has no state effects');
});

it('a part\'s rows commit in the change\'s transaction, and a part that throws rolls the whole change back', async context => {
  let fail = false;
  const derive: Deriver = (change, tx) => {
    tx.database.prepare('INSERT INTO part_rows VALUES (?, ?)').run(change.revision, change.messages.length);
    if (fail) throw new Error('the part failed');
  };
  const dir = await stateDir(context);
  const file = join(dir, 'core.sqlite');
  const setup = new DatabaseSync(file);
  setup.exec('CREATE TABLE part_rows (revision INTEGER, messages INTEGER)');
  setup.close();
  const world = await World.open(context, {file, derivers: [derive]});
  await world.observe(sessionStarted);
  assert.deepEqual(world.rows('SELECT * FROM part_rows'), [{revision: 1, messages: 1}]);
  fail = true;
  const before = world.snapshot();
  const from = world.published.length;
  assert.deepEqual(await world.observe(turnStarted, {turn: 'turn-2'}), {ok: false, code: 'storage-failed'});
  assert.equal(world.store.writeHealth.status, 'ok', 'a part rollback is not a storage failure');
  assert.deepEqual(world.snapshot(), before);
  assert.deepEqual(world.published.slice(from), []);
  assert.equal(world.rows('SELECT * FROM part_rows').length, 1);
});

/** A second store on the file, as a second core on the same state directory would open it. */
function secondStore(file: string, clock: {now: () => number}): CoreStore {
  return new CoreStore({
    database: new DatabaseSync(file), clock, onError: () => {},
    sdk: {source: 'bunny/core', publishMessage: <T extends object>(_key: string, message: Message<T>): Promise<Message<T>> => Promise.resolve(message)},
  });
}

it('the lease is exclusive: a second store on the same file is refused while the first holds it, and takes over once the first lets go', async context => {
  const world = await World.open(context);
  await world.observe(sessionStarted);
  const second = secondStore(world.file, {now: world.clock.now});
  context.after(() => second.close());
  await assert.rejects(second.open(AbortSignal.abort()), /storage-unavailable/, 'refused while the first holds the lease');
  assert.equal(second.isOpen, false, 'it opened nothing');
  const waiting = second.open(AbortSignal.timeout(3000));
  world.store.close();
  await waiting;
  assert.deepEqual(second.sessions().map(session => session.identity.sessionId), [IDENTITY.sessionId], 'it reads what the first committed');
});

it('an offline tool that holds the runtime\'s lease stops the core store from opening, and once it lets go the store opens', async context => {
  const dir = await stateDir(context);
  const lease = await holdRuntimeLease(dir);
  const store = secondStore(join(dir, 'modules', 'core.sqlite'), {now: () => START});
  context.after(() => store.close());
  await assert.rejects(store.open(AbortSignal.abort()), /storage-unavailable/);
  assert.equal(store.writeHealth.status, 'ok', 'a lease held elsewhere is no full disk');
  assert.equal(store.isOpen, false);
  lease.release();
  await store.open(AbortSignal.abort());
  assert.equal(store.isOpen, true);
});

it('the lease needs no journal: a lock database whose journal cannot be written still gives it, as on a full disk', async context => {
  const file = join(await stateDir(context), 'core.sqlite');
  // A directory where SQLite would write the lock database's rollback journal: any journal write fails.
  await mkdir(`${file}-owner-journal`);
  const world = await World.open(context, {file});
  assert.equal((await world.observe(sessionStarted)).ok, true);
});

it('the store keeps its lock through a failed commit, so a second store waiting for it never gets it', async context => {
  const world = await World.open(context);
  await world.observe(sessionStarted);
  const second = secondStore(world.file, {now: world.clock.now});
  const contending = second.open(AbortSignal.timeout(500)).then(() => 'took the lease', () => 'refused');
  const revision = world.store.revision;
  fillDisk(world.db);
  assert.deepEqual(await world.observe(sessionStarted, {identity: CHILD}), {ok: false, code: 'storage-failed', full: true});
  assert.equal(world.store.isOpen, true, 'the store stays open with its lock held');
  assert.equal(await contending, 'refused');
  second.close();
  world.db.exec('PRAGMA max_page_count = 1073741823');
  const taken = await world.observe(sessionStarted, {identity: CHILD});
  assert.equal(taken.ok, true);
  assert.ok(world.store.revision > revision, 'the revision only rises');
  assert.deepEqual(world.rows('SELECT value, commits FROM core_revision').map(row => (row as {value: number}).value), [world.store.revision], 'as the file holds it');
});

it('an observation\'s (source, id) is kept 24 hours past its own instant, even from a hook whose clock runs two hours ahead', async context => {
  const world = await World.open(context);
  const ahead = lifecycleMessage(lifecycleOf(approvalPrompt('approval-1'), START + 7_200_000), START, 'hook-ahead');
  assert.equal((await world.take(ahead)).ok, true);
  // A day and an hour later, after another intake pruned what was due, agent-state would still admit the observation.
  world.clock.advance(90_000_000);
  await world.observe(sessionStarted, {identity: CHILD});
  assert.equal(world.store.received(ahead), 'duplicate', 'so it is still dropped as a duplicate');
});

it('a (source, id) is pruned once its 24 hours have passed, and not before', async context => {
  const world = await World.open(context);
  const first = lifecycleMessage(lifecycleOf(sessionStarted, START), START, 'hook-first');
  await world.take(first);
  world.clock.advance(86_399_999);
  await world.observe(turnStarted, {turn: 'turn-2'});
  assert.equal(world.store.received(first), 'duplicate', 'kept until 24 hours have passed');
  world.clock.advance(1);
  await world.observe(sessionStarted, {identity: CHILD});
  assert.equal(world.store.received(first), 'new', 'pruned by the next intake once they have');
  assert.equal(world.rows('SELECT id FROM core_taken WHERE id = \'hook-first\'').length, 0);
});

it('a rollback that fails is not taken for a commit: the change is refused and nothing is kept', async context => {
  let failRollback = false;
  let failing = false;
  const wrap = (db: DatabaseSync): DatabaseSync => new Proxy(db, {
    get(target, property) {
      if (property === 'exec') {
        return (sql: string) => {
          if (sql === 'ROLLBACK' && failRollback) {
            failRollback = false;
            throw new Error('the rollback failed');
          }
          target.exec(sql);
        };
      }
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
  const derive: Deriver = () => { if (failing) throw new Error('the part failed'); };
  const world = await World.open(context, {wrap, derivers: [derive]});
  await world.observe(sessionStarted);
  const before = world.snapshot();
  failing = true;
  failRollback = true;
  assert.deepEqual(await world.observe(turnStarted, {turn: 'turn-2'}), {ok: false, code: 'storage-failed'});
  assert.deepEqual(world.store.writeHealth, {status: 'refusing', code: 'internal', since: START, count: 1});
  assert.equal(failRollback, false, 'the outbox\'s rollback failed');
  assert.deepEqual(world.snapshot(), before, 'the store rolled the change back itself');
});

it('a failure names only the commit it came from: a later commit clears it', async context => {
  const world = await World.open(context);
  await world.observe(turnStarted);
  fillDisk(world.db);
  world.clock.advance(86_400_000);
  await assert.rejects(world.store.refresh(), 'the store refuses to commit the session\'s expiry');
  world.db.exec('PRAGMA max_page_count = 1073741823');
  await world.store.refresh();
  assert.equal(world.store.writeHealth.status, 'ok', 'the full disk is no longer named');
});

it('a database that closed under the store, as a crash closes it, ends the store\'s use: a transaction is refused, and nothing is left unhandled', async context => {
  const world = await World.open(context);
  await world.observe(sessionStarted);
  assert.equal(world.store.isOpen, true);
  const unhandled: unknown[] = [];
  const heard = (reason: unknown): void => { unhandled.push(reason); };
  process.on('unhandledRejection', heard);
  context.after(() => { process.off('unhandledRejection', heard); });
  world.db.close();
  assert.equal(world.store.isOpen, false, 'the store is no longer open, so the tracker takes nothing more');
  await assert.rejects(world.store.transaction(() => {}));
  await new Promise(resolve => { setImmediate(resolve); });
  assert.deepEqual(unhandled, [], 'the outbox\'s refusal is taken');
});

it('a store whose old state row holds another owner\'s state is reset like any other: the owner check went with the row', async context => {
  const file = join(await stateDir(context), 'core.sqlite');
  const other = new DatabaseSync(file);
  other.exec('CREATE TABLE state (id INTEGER PRIMARY KEY CHECK (id = 1), revision INTEGER NOT NULL, payload TEXT NOT NULL)');
  other.prepare('INSERT INTO state VALUES (1, 1, ?)').run(JSON.stringify({ownerId: 'someone-else'}));
  other.close();
  const world = await World.open(context, {file});
  assert.deepEqual(world.rows('SELECT name FROM sqlite_master WHERE name = \'state\''), []);
  assert.equal(world.store.revision, 1, 'the reset raised the revision from nothing');
  assert.equal((await world.observe(sessionStarted)).ok, true);
  assert.equal(world.store.records()[0]?.generation, 2);
});

/** What a store logged, as level, event and fields. */
type Logged = [level: string, event: string, fields: LogFields];

/** A logger that keeps each record; with `failing`, every call throws after keeping its record. */
function recorder(failing = false): {log: Logger; logged: Logged[]} {
  const logged: Logged[] = [];
  const keep = (level: string) => (event: string, fields: LogFields = {}): void => {
    logged.push([level, event, fields]);
    if (failing) throw new Error('the sink failed');
  };
  return {logged, log: {debug: keep('debug'), info: keep('info'), warn: keep('warn'), error: keep('error')}};
}

/** The save-cost records among what a store logged. */
const costs = (logged: readonly Logged[]): Logged[] => logged.filter(([, event]) => event.startsWith('storage.cost.'));

/** Each record as the runtime writes it for the core: kept whole, with only its own fields, or the test fails. */
function asWritten(logged: readonly Logged[]): void {
  const resource = runtimeResource('test', '00000000-0000-4000-8000-000000000976');
  for (const [level, event, fields] of logged) {
    const written = record(level === 'warn' ? 'warn' : 'info', MODULE_SCOPE, event, {...fields, 'bunny.module': 'core'}, START, resource);
    assert.ok(written, `${event} is a registered module record`);
    assert.deepEqual(written.attributes, {...fields, 'bunny.module': 'core', 'bunny.provenance': 'source'}, `${event} keeps every field it was given`);
  }
}

it('128 sessions with the largest notices and attention log no size record: no state block exists, and only a slow save is recorded (#1865)', async context => {
  const {log, logged} = recorder();
  const world = await World.open(context, {watch: {log, timer: () => 0}, wrap: db => { db.exec('PRAGMA synchronous = OFF'); return db; }});
  const title = {value: 'x'.repeat(160), source: 'user'} as const;
  for (let index = 0; index < 128; index++) {
    const identity = {...IDENTITY, sessionId: `session-${String(index).padStart(3, '0')}-${'s'.repeat(100)}`};
    assert.equal((await world.observe(turnStarted, {identity, title, turn: `turn-${'t'.repeat(120)}`})).ok, true);
    assert.equal((await world.observe(approvalPrompt(`approval-${'a'.repeat(110)}`), {identity, turn: `turn-${'t'.repeat(120)}`})).ok, true);
  }
  for (const session of world.store.sessions()) assert.equal((await world.observe(turnEnded, {identity: session.identity, turn: `turn-${'t'.repeat(120)}`})).ok, true);
  assert.equal(world.store.sessions().length, 128);
  assert.deepEqual(costs(logged), [], 'no save logged a size record, and none was slow');
  assert.equal(logged.some(([, , fields]) => 'bunny.state.bytes' in fields), false);
});

it('a save that takes longer than 100 ms is recorded once with its time, and once more when a save is quick again (Hub #976)', async context => {
  const {log, logged} = recorder();
  // Each save takes `work` milliseconds of the store's timer, in a part's rows in the save's transaction. Each message's
  // publication after the commit takes a second, which is no part of the save.
  let now = 0, work = 0;
  const slowPart: Deriver = () => { now += work; };
  const world = await World.open(context, {derivers: [slowPart], watch: {log, timer: () => now}});
  world.publishing = () => { now += 1000; };
  assert.deepEqual(SAVE_COST, {saveMs: 100}, '100 ms');
  const save = async (ms: number, ...observation: Parameters<World['observe']>): Promise<void> => {
    work = ms;
    const result = await world.observe(...observation);
    assert.equal(result.ok && result.outcome, 'applied');
  };
  await save(5, sessionStarted);
  await save(100, turnStarted, {turn: 'turn-2'});
  assert.deepEqual(costs(logged), [], 'a save of exactly 100 ms is not past the limit');
  await save(100.25, approvalPrompt('approval-1'), {turn: 'turn-2'});
  await save(250, approvalResolved('approval-1'), {turn: 'turn-2'});
  await save(5, turnEnded, {turn: 'turn-2'});
  await save(5, turnStarted, {turn: 'turn-3'});

  assert.deepEqual(costs(logged), [
    ['warn', 'storage.cost.high', {'bunny.operation': 'storage', 'bunny.save.duration_ms': 101}],
    ['info', 'storage.cost.normal', {'bunny.operation': 'storage', 'bunny.save.duration_ms': 5}],
  ], 'one WARN for the run of slow saves and one INFO once a save is quick, each with only the save\'s time in whole milliseconds rounded up');
  asWritten(costs(logged));
  assert.deepEqual(world.rows('SELECT value FROM core_revision'), [{value: 6}], 'every save committed');
});

it('a costly save stands when its record cannot be written (Hub #976)', async context => {
  const {log, logged} = recorder(true);
  let now = 0, work = 0;
  const world = await World.open(context, {derivers: [() => { now += work; }], watch: {log, timer: () => now}});
  work = 150;
  assert.deepEqual(await world.observe(sessionStarted), {ok: true, revision: 1, outcome: 'applied'});
  work = 5;
  assert.deepEqual(await world.observe(turnStarted, {turn: 'turn-2'}), {ok: true, revision: 2, outcome: 'applied'}, 'the store kept taking changes');
  assert.deepEqual(costs(logged).map(([level, event]) => [level, event]), [['warn', 'storage.cost.high'], ['info', 'storage.cost.normal']]);
  assert.deepEqual(world.rows('SELECT value FROM core_revision'), [{value: 2}]);
  assert.deepEqual(world.store.sessions()[0]?.turn, {status: 'known', id: 'turn-2'}, 'the session row holds the second');
});

it('a save that does not commit changes neither condition (Hub #976)', async context => {
  const {log, logged} = recorder();
  let now = 0, work = 0, failing = false;
  const part: Deriver = () => {
    now += work;
    if (failing) throw new Error('the part failed');
  };
  const world = await World.open(context, {derivers: [part], watch: {log, timer: () => now}});
  work = 150;
  assert.equal((await world.observe(sessionStarted)).ok, true);
  failing = true;
  work = 5;
  assert.deepEqual(await world.observe(turnStarted, {turn: 'turn-2'}), {ok: false, code: 'storage-failed'}, 'the part rolls the quick save back');
  assert.deepEqual(costs(logged).map(([level]) => level), ['warn'], 'a refused save does not end the run');
  failing = false;
  assert.equal((await world.observe(turnStarted, {turn: 'turn-2'})).ok, true);
  assert.deepEqual(costs(logged), [
    ['warn', 'storage.cost.high', {'bunny.operation': 'storage', 'bunny.save.duration_ms': 150}],
    ['info', 'storage.cost.normal', {'bunny.operation': 'storage', 'bunny.save.duration_ms': 5}],
  ]);
});


it('a same-title metadata confirmation durably advances its watermark without refreshing core lifecycle facts', async context => {
  const world = await World.open(context, {clock: manualClock(1000)});
  const identity = {...IDENTITY, provider: 'codex', client: 'desktop'} as const;
  const title = {value: 'A', source: 'provider'} as const;
  await world.observe(turnEnded, {identity, atMs: 100, title, hostSessionId: 'synthetic-host-session'});
  await world.setLabel(identity, 'Owner label');
  await world.observe({kind: 'read-observed', state: 'unread'}, {identity, atMs: 100, hostSessionId: 'synthetic-host-session'});
  await world.crashAndRestart();
  const before = structuredClone(world.store.records()[0]);assert.ok(before);
  assert.equal(before.hostSessionId, 'synthetic-host-session');
  // #1865 step 8: a finished session has no running work for the restart to leave unconfirmed.
  assert.deepEqual(before.work.reasons, []);
  const confirm = async (value: string, atMs: number) => {
    const result = await world.title(identity, {value, source: 'provider'}, atMs);
    assert.ok(result.ok);
    return result;
  };
  assert.equal((await confirm('A', 200)).outcome, 'applied');
  const after = world.store.records()[0];assert.ok(after);
  for (const field of ['title', 'label', 'status', 'work', 'attention', 'outcome', 'relationships', 'turn', 'ordering', 'lastEvidenceAtMs', 'observedAtMs', 'hostSessionId'] as const) assert.deepEqual(after[field], before[field], field);
  assert.equal((await confirm('B', 150)).outcome, 'stale');
  assert.equal(world.store.sessions()[0]?.metadataObservedAtMs, 200);
  await world.crashAndRestart();
  assert.equal((await confirm('B', 150)).outcome, 'stale');
  assert.equal(world.store.sessions()[0]?.metadataObservedAtMs, 200);
  assert.deepEqual(world.store.records()[0]?.title, title);
});
