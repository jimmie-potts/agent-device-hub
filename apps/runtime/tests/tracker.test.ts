// The core's action dispatcher, tracker, outcome intake and history (Hub #782) under the runtime: every tracked action
// from sent to its end, deadlines on a manual clock, a restart while an action is pending, duplicate and conflicting
// outcomes, the outcome acknowledgment, a full disk, and history rows written in each step's own transaction. A scripted
// gadget module (fixtures/gadget.ts) plays the device and reports through its own outbox.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import type {TestContext} from 'node:test';
import {MessageValidator, type Message} from '@jimmie-potts/event-contracts/v2';
import {registerCoreFamilies} from '@jimmie-potts/event-contracts/v2/families';
import type {BunnyModule, Sdk} from '@jimmie-potts/sdk';
import {
  DEADLINES, createCoreModule, type ActionAnswer, type CoreHandle, type CoreModule, type LogRecord, type Operation, type OperationChange,
  type OperationStep, type Runtime,
} from '../src/index.js';
import {fillDisk} from './fixtures/disk.js';
import {Gadget, setGadget} from './fixtures/gadget.js';
import {contextOf, fixture, flush, it, manualClock, run, stateDir, waitFor} from './support.js';

const OPERATOR = 'bunny/parts/operator';

type TrackerRun = {
  runtime: Runtime; logs: LogRecord[]; core: CoreModule; gadget: Gadget; changes: OperationChange[];
  clock: ReturnType<typeof manualClock> | undefined;
  database: () => DatabaseSync; handle: () => CoreHandle;
  /** Sends `gadget-set` through the dispatcher as the operator. */
  dispatch: (requestId: string, level?: number, device?: string) => Promise<ActionAnswer>;
  operation: (requestId: string) => Operation | undefined;
  /** History's rows for one request, as kind and the record. */
  history: (requestId: string) => {kind: string; record: Record<string, unknown>}[];
};

/** The runtime with the core, a part that records each tracked change, and the gadget; on a manual clock when asked. */
async function trackerRun(context: TestContext, options: {
  gadget?: Gadget; dir?: string; manual?: boolean; extra?: readonly BunnyModule[];
  /** The spans the runtime may lose, such as a publish that a crash left unfinished. */
  lostSpans?: number;
  /** A request ID whose outcome the recording part fails on, as a faulty part would. */
  failOutcomeOf?: string;
} = {}): Promise<TrackerRun> {
  const changes: OperationChange[] = [];
  let database: DatabaseSync | undefined;
  let handle: CoreHandle | undefined;
  const core = createCoreModule({parts: [{
    open: db => { database = db; },
    start: given => { handle = given; return Promise.resolve(); },
    tracked: change => {
      if (change.outcome !== undefined && change.operation.requestId === options.failOutcomeOf) throw new Error('the part failed');
      changes.push(change);
    },
  }]});
  const gadget = options.gadget ?? new Gadget();
  const clock = options.manual === true ? manualClock(Date.now()) : undefined;
  const {runtime, logs} = await run(context, {
    modules: [core, gadget.module(), ...options.extra ?? []], ...(options.dir === undefined ? {} : {stateDir: options.dir}),
    ...(clock === undefined ? {} : {clock: {now: clock.now}, scheduler: clock.scheduler}),
  }, {dropped: options.lostSpans ?? 0});
  const db = (): DatabaseSync => {
    assert.ok(database, 'the core store is open');
    return database;
  };
  return {
    runtime, logs, core, gadget, changes, clock, database: db,
    handle: () => {
      assert.ok(handle, 'the core started its parts');
      return handle;
    },
    dispatch: (requestId, level = 50, device = 'g1') => core.actions.dispatch({...setGadget(level, device), requestedBy: OPERATOR, requestId}),
    operation: requestId => handle?.operation(requestId),
    history: requestId => (db().prepare('SELECT kind, record FROM core_history WHERE request_id = ? ORDER BY seq').all(requestId) as {kind: string; record: string}[])
      .map(row => ({kind: row.kind, record: JSON.parse(row.record) as Record<string, unknown>})),
  };
}

/** Each history row of a request: an operation step as `<event> <status>`, and an outcome as `outcome <result>`. */
const steps = (t: TrackerRun, requestId: string): string[] => t.history(requestId).map(({kind, record}) =>
  kind === 'operation' ? `${(record as OperationStep).event} ${(record as OperationStep).status}` : `${kind} ${String((record.data as {result?: unknown}).result)}`);
const shape = (operation: Operation | undefined): unknown => [operation?.status, operation?.result, operation?.evidence, operation?.error?.code];
/** Moves the manual clock and lets what it fires settle. */
async function advance(t: TrackerRun, ms: number): Promise<void> {
  assert.ok(t.clock);
  t.clock.advance(ms);
  for (let turn = 0; turn < 5; turn += 1) await flush();
}
const records = (logs: readonly LogRecord[], requestId: string): string[] => logs
  .filter(record => record.attributes['bunny.module'] === 'core' && record.attributes['bunny.request.id'] === requestId && record.event_name.startsWith('command.'))
  .map(record => `${record.event_name} ${record.severity_text} ${String(record.attributes['bunny.outcome'])}`);

it('a late dispatch refusal retains the requester copied at admission', async context => {
  const t = await trackerRun(context, {manual: true});
  t.database().exec("CREATE TRIGGER refuse_operation BEFORE INSERT ON core_operations BEGIN SELECT RAISE(ABORT, 'synthetic'); END");
  const request = {...setGadget(50, 'g1'), requestedBy: OPERATOR, requestId: 'synthetic-refusal'};
  const pending = t.core.actions.dispatch(request);
  request.requestedBy = 'bunny/parts/synthetic-altered';
  const result = await pending;
  assert.ok('error' in result && result.error.code === 'internal');
  const refusal = t.logs.find(record => record.event_name === 'command.rejected');
  assert.equal(refusal?.attributes['bunny.participant'], OPERATOR);
  assert.deepEqual(t.gadget.commands, []);
});

it('an action is recorded sent before it goes out, then accepted, then completed by its outcome, each step with its history rows', async context => {
  const t = await trackerRun(context);
  assert.deepEqual(await t.dispatch('req-on'), {status: 'accepted', requestId: 'req-on'});
  await waitFor(() => t.operation('req-on')?.status === 'completed', 5000, 'the outcome');
  const done = t.operation('req-on');
  assert.deepEqual(shape(done), ['completed', 'succeeded', 'observed', undefined]);
  assert.deepEqual([done?.kind, done?.target, done?.requestedBy, done?.command, done?.data, done?.reply, done?.responder],
    ['device', 'g1', OPERATOR, 'org.bunny.gadget.set.requested', {level: 50}, 'accepted', 'bunny/modules/gadget']);
  assert.equal(done?.deadlineAtMs, (done?.sentAtMs ?? 0) + DEADLINES.device.outcomeMs);
  assert.deepEqual(steps(t, 'req-on'), ['sent sent', 'reply accepted', 'outcome succeeded', 'outcome completed']);
  // The gadget got the command once, as the core's participant, with the action's request ID.
  assert.deepEqual(t.gadget.commands.map(command => [command.source, command.data.requestId]), [['bunny/core', 'req-on']]);
  assert.deepEqual(t.changes.map(change => [change.operation.status, change.previous?.status, change.outcome === undefined ? '' : 'outcome']),
    [['sent', undefined, ''], ['accepted', 'sent', ''], ['completed', 'accepted', 'outcome']], 'each change reaches the parts');
  // The core acknowledged the outcome after its commit, and the gadget's outbox forgot it.
  const [outcome] = t.gadget.published;
  await waitFor(() => t.gadget.acknowledged.includes(outcome?.id ?? ''), 5000, 'the acknowledgment');
  await waitFor(() => t.runtime !== undefined && records(t.logs, 'req-on').length === 3, 5000, 'the records');
  assert.deepEqual(records(t.logs, 'req-on'), ['command.queued INFO queued', 'command.admitted INFO accepted', 'command.completed INFO succeeded']);
  const received = t.logs.find(record => record.event_name === 'message.received' && record.attributes['bunny.module'] === 'core' && record.attributes['bunny.request.id'] === 'req-on');
  assert.deepEqual([received?.attributes['bunny.outcome'], received?.trace_id, received?.span_id], ['accepted', outcome?.traceparent.split('-')[1], outcome?.traceparent.split('-')[2]],
    'the intake record carries the outcome\'s own trace and span (#950)');
  const queued = t.logs.find(record => record.event_name === 'command.queued');
  assert.equal(queued?.trace_id, outcome?.traceparent.split('-')[1], 'the action and its outcome share one trace');
});

it('a refusal is failed with no evidence, a stopped module\'s command is failed, and one still queued at its reply deadline is expired', async context => {
  const t = await trackerRun(context, {manual: true});
  t.gadget.script({reply: 'not-found'});
  const refused = await t.dispatch('req-refused');
  assert.equal('error' in refused && refused.error.code, 'not-found');
  assert.deepEqual(shape(t.operation('req-refused')), ['rejected', 'failed', 'none', 'not-found']);
  // Nobody answers another family: its module is not running.
  const unrouted = await t.core.actions.dispatch({
    key: 'bunny.cmd.widget-set.w1', requestedBy: OPERATOR, requestId: 'req-nobody',
    draft: {type: 'org.bunny.widget.set.requested', subject: 'w1', dataschema: 'https://bunny.invalid/events/widget-set/2.0', data: {level: 1}},
  });
  assert.equal('error' in unrouted && unrouted.error.code, 'unavailable');
  assert.deepEqual(shape(t.operation('req-nobody')), ['rejected', 'failed', 'none', 'unavailable']);
  // One held in the handler, then one queued behind it: at their deadline the first is uncertain, the queued one expired.
  t.gadget.script({reply: 'hold'});
  const held = t.dispatch('req-held');
  await waitFor(() => t.gadget.commands.length === 2, 5000, 'the held command');
  const queued = t.dispatch('req-queued');
  await flush();
  await advance(t, DEADLINES.device.replyMs);
  const [heldAnswer, queuedAnswer] = await Promise.all([held, queued]);
  assert.equal('error' in heldAnswer && heldAnswer.error.code, 'uncertain-result');
  assert.equal('error' in queuedAnswer && queuedAnswer.error.code, 'expired');
  assert.deepEqual(shape(t.operation('req-held')), ['uncertain', 'uncertain', 'none', 'uncertain-result']);
  assert.deepEqual(shape(t.operation('req-queued')), ['expired', 'failed', 'none', 'expired']);
  assert.deepEqual(steps(t, 'req-queued'), ['sent sent', 'reply expired']);
  // The held command finishes late: its outcome completes the uncertain record, and history keeps both.
  t.gadget.release();
  await waitFor(() => t.operation('req-held')?.status === 'completed', 5000, 'the late outcome');
  assert.deepEqual(shape(t.operation('req-held')), ['completed', 'succeeded', 'observed', undefined]);
  assert.deepEqual(steps(t, 'req-held'), ['sent sent', 'reply uncertain', 'outcome succeeded', 'outcome completed']);
  assert.deepEqual(t.gadget.commands.map(command => command.data.requestId), ['req-refused', 'req-held'], 'the expired one never reached the gadget, and nothing was sent again');
});

it('an accepted action with no outcome by its deadline is uncertain, and a late outcome still completes it', async context => {
  const t = await trackerRun(context, {manual: true});
  t.gadget.script({outcome: 'none'});
  assert.deepEqual(await t.dispatch('req-quiet'), {status: 'accepted', requestId: 'req-quiet'});
  await advance(t, DEADLINES.device.outcomeMs - 1);
  assert.equal(t.operation('req-quiet')?.status, 'accepted', 'not before its deadline');
  await advance(t, 1);
  await waitFor(() => t.operation('req-quiet')?.status === 'uncertain', 5000, 'uncertain at the deadline');
  assert.deepEqual(shape(t.operation('req-quiet')), ['uncertain', 'uncertain', 'none', 'uncertain-result']);
  await waitFor(() => records(t.logs, 'req-quiet').includes('command.completed WARN uncertain'), 5000, 'the deadline\'s record');
  await t.gadget.report('req-quiet', {result: 'failed', evidence: 'none', error: {code: 'unavailable', retryable: true, detail: 'the gadget did not answer'}});
  await waitFor(() => t.operation('req-quiet')?.status === 'completed', 5000, 'the late outcome');
  assert.deepEqual(shape(t.operation('req-quiet')), ['completed', 'failed', 'none', 'unavailable'], 'a definitive outcome replaces uncertain');
  assert.deepEqual(steps(t, 'req-quiet'), ['sent sent', 'reply accepted', 'deadline uncertain', 'outcome failed', 'outcome completed'], 'history keeps both');
  assert.equal(t.gadget.commands.length, 1, 'nothing was sent again');
});

it('a completed action takes its record level from the SDK table: failed with internal is ERROR (Hub #1143)', async context => {
  const t = await trackerRun(context);
  t.gadget.script({outcome: {result: 'failed', evidence: 'none', error: {code: 'internal', retryable: false}}});
  assert.deepEqual(await t.dispatch('req-fault'), {status: 'accepted', requestId: 'req-fault'});
  await waitFor(() => t.operation('req-fault')?.status === 'completed', 5000, 'the failed outcome');
  await waitFor(() => records(t.logs, 'req-fault').some(entry => entry.startsWith('command.completed ')), 5000, 'the record');
  assert.ok(records(t.logs, 'req-fault').includes('command.completed ERROR failed'), records(t.logs, 'req-fault').join('; '));
  t.gadget.script({outcome: {result: 'failed', evidence: 'none', error: {code: 'unavailable', retryable: true}}});
  assert.deepEqual(await t.dispatch('req-down'), {status: 'accepted', requestId: 'req-down'});
  await waitFor(() => records(t.logs, 'req-down').includes('command.completed WARN failed'), 5000, 'a failed outcome with a WARN code is WARN');
});

it('a restart while an action is pending: it ends uncertain at its deadline, and the command is never sent again', async context => {
  const dir = await stateDir(context);
  const gadget = new Gadget();
  gadget.script({outcome: 'none'});
  const first = await trackerRun(context, {gadget, dir});
  assert.deepEqual(await first.dispatch('req-pending'), {status: 'accepted', requestId: 'req-pending'});
  await first.runtime.stop();
  const second = await trackerRun(context, {gadget, dir, manual: true});
  assert.equal(second.operation('req-pending')?.status, 'accepted', 'still pending after the restart');
  await advance(second, DEADLINES.device.outcomeMs);
  await waitFor(() => second.operation('req-pending')?.status === 'uncertain', 5000, 'uncertain at its deadline');
  assert.equal(gadget.commands.length, 1, 'never sent again');
  // The same request ID cannot send it again either: it answers what the action got.
  assert.deepEqual(await second.dispatch('req-pending'), {status: 'accepted', requestId: 'req-pending'});
  assert.equal(gadget.commands.length, 1);
});

/**
 * The budget of the clean-stop test, above the sum of its phases' bounds: two starts, each within the runtime's 10 s
 * module start timeout, the 5 s wait for the gadget's handler, and the stop, within the runtime's 5 s close and 5 s stop
 * timeouts, which it waits out for the handler that holds the command. Under load the first start took up to 3.6 s, the
 * stop 5.2 s and the second start 1.4 s; on the hosted runners the test took up to 12.6 s of the 20 s default (Hub #1521).
 */
const CLEAN_STOP_BUDGET_MS = 40_000;

it('a clean stop ends an action the owner\'s handler holds uncertain at once, not at its deadline, cancels one still queued, and the restart sends neither', async context => {
  const dir = await stateDir(context);
  const gadget = new Gadget();
  gadget.script({reply: 'hold', outcome: 'none'}, {outcome: 'none'});
  const first = await trackerRun(context, {gadget, dir});
  const held = first.dispatch('req-held-stop');
  await waitFor(() => gadget.commands.length === 1, 5000, 'the gadget\'s handler has the command');
  const queued = first.dispatch('req-queued-stop');
  await flush();
  // The stop closes the core's participant, which settles its requests: the requester closed before the reply.
  await first.runtime.stop();
  assert.deepEqual([await held, await queued].map(answer => 'error' in answer ? [answer.error.code, answer.error.detail] : answer),
    [['uncertain-result', 'the requester closed before the reply'], ['cancelled', 'the requester closed']]);
  const second = await trackerRun(context, {gadget, dir, manual: true});
  assert.deepEqual(shape(second.operation('req-held-stop')), ['uncertain', 'uncertain', 'none', 'uncertain-result'], 'uncertain at the stop');
  assert.deepEqual(shape(second.operation('req-queued-stop')), ['rejected', 'failed', 'none', 'cancelled'], 'failed: it never ran');
  assert.deepEqual([steps(second, 'req-held-stop'), steps(second, 'req-queued-stop')], [['sent sent', 'reply uncertain'], ['sent sent', 'reply rejected']]);
  await advance(second, DEADLINES.device.outcomeMs);
  assert.deepEqual(steps(second, 'req-held-stop'), ['sent sent', 'reply uncertain'], 'its deadline adds nothing');
  assert.equal(gadget.commands.length, 1, 'the queued command never reached the gadget, and the restart sends neither');
}, CLEAN_STOP_BUDGET_MS);

it('a module that crashed between saving its outcome and reporting it reports it at its next start; history takes it once, and nothing is sent again', async context => {
  const dir = await stateDir(context);
  const gadget = new Gadget();
  // The publish that never finishes leaves its span unfinished when this runtime stops.
  const first = await trackerRun(context, {gadget, dir, lostSpans: 1});
  gadget.dead = true;
  assert.deepEqual(await first.dispatch('req-crash'), {status: 'accepted', requestId: 'req-crash'});
  await flush();
  assert.equal(first.operation('req-crash')?.status, 'accepted', 'the outcome never went out');
  await first.runtime.stop();
  gadget.dead = false;
  const second = await trackerRun(context, {gadget, dir});
  await waitFor(() => second.operation('req-crash')?.status === 'completed', 5000, 'the republished outcome');
  assert.deepEqual(steps(second, 'req-crash'), ['sent sent', 'reply accepted', 'outcome succeeded', 'outcome completed']);
  await waitFor(() => gadget.acknowledged.length === 1, 5000, 'the acknowledgment');
  assert.equal(gadget.commands.length, 1, 'no command was sent again');
});

it('a resent outcome counts once and is acknowledged again, so a lost acknowledgment recovers at the next start', async context => {
  const dir = await stateDir(context);
  const gadget = new Gadget();
  gadget.loseAcknowledgments = true;
  const first = await trackerRun(context, {gadget, dir});
  await first.dispatch('req-lost');
  await waitFor(() => first.operation('req-lost')?.status === 'completed', 5000, 'the outcome');
  await first.runtime.stop();
  gadget.loseAcknowledgments = false;
  const second = await trackerRun(context, {gadget, dir});
  const [outcome] = gadget.published;
  await waitFor(() => gadget.acknowledged.includes(outcome?.id ?? ''), 5000, 'the acknowledgment of the resent outcome');
  assert.equal(gadget.published.filter(message => message.id === outcome?.id).length, 2, 'the outbox sent it again');
  assert.equal(second.history('req-lost').filter(row => row.kind === 'outcome').length, 1, 'history took it once');
  assert.deepEqual(shape(second.operation('req-lost')), ['completed', 'succeeded', 'observed', undefined]);
  await waitFor(() => second.logs.some(record => record.event_name === 'message.received' && record.attributes['bunny.outcome'] === 'duplicate'
    && record.severity_text === 'INFO' && record.attributes['bunny.request.id'] === 'req-lost'), 5000, 'the duplicate\'s record, a recovery at INFO');
  // The gadget's outbox forgets it at the end of the turn that brought the acknowledgment; a third start sends nothing.
  await waitFor(() => second.logs.some(record => record.event_name === 'outbox.acknowledged' && record.attributes['bunny.module'] === 'gadget' &&
    record.attributes['bunny.message.id'] === outcome?.id), 5000, 'the gadget forgetting the outcome');
  await second.runtime.stop();
  const sent = gadget.published.length;
  await trackerRun(context, {gadget, dir});
  await flush();
  assert.equal(gadget.published.length, sent);
});

it('late and conflicting outcomes: a succeeded and a failed one keep both in either order, and an identical retransmission is no change', async context => {
  const t = await trackerRun(context);
  for (const [requestId, first, second] of [['req-a', 'succeeded', 'failed'], ['req-b', 'failed', 'succeeded']] as const) {
    const report = (result: 'succeeded' | 'failed'): {result: 'succeeded' | 'failed'; evidence: 'observed' | 'none'; error?: {code: 'unavailable'; retryable: true}} =>
      result === 'succeeded' ? {result, evidence: 'observed'} : {result, evidence: 'none', error: {code: 'unavailable', retryable: true}};
    t.gadget.script({outcome: report(first)});
    await t.dispatch(requestId);
    await waitFor(() => t.operation(requestId)?.status === 'completed', 5000, 'the first outcome');
    const changesBefore = t.changes.length;
    const later = await t.gadget.report(requestId, report(second));
    await waitFor(() => t.operation(requestId)?.status === 'conflict', 5000, 'the conflict');
    const operation = t.operation(requestId);
    assert.deepEqual([operation?.result, operation?.outcomes.map(item => item.result)], ['conflict', [first, second]], `${first} then ${second}`);
    assert.equal(t.changes.at(-1)?.operation.result, 'conflict', 'the parts hear of the conflict, so #923 opens or reopens its item');
    // The same message again is a duplicate: history and the tracker take it once, and the core acknowledges it again.
    const acknowledged = t.gadget.acknowledged.filter(id => id === later.id).length;
    await t.gadget.forge(later, later.data);
    await waitFor(() => t.gadget.acknowledged.filter(id => id === later.id).length > acknowledged, 5000, 'the acknowledgment of the duplicate');
    assert.equal(t.changes.length, changesBefore + 1, 'the duplicate changed nothing');
    assert.equal(t.history(requestId).filter(row => row.kind === 'outcome').length, 2, 'history keeps both outcomes, each once');
  }
});

it('a reused (source, id) with other content is refused as duplicate-conflict, kept for diagnosis, and changes no action', async context => {
  const t = await trackerRun(context);
  t.gadget.script({outcome: 'none'});
  await t.dispatch('req-reused');
  const outcome = await t.gadget.report('req-reused', {result: 'succeeded', evidence: 'observed'});
  await waitFor(() => t.operation('req-reused')?.status === 'completed', 5000, 'the outcome');
  const changes = t.changes.length;
  const acknowledged = t.gadget.acknowledged.length;
  await t.gadget.forge(outcome, {requestId: 'req-reused', result: 'failed', evidence: 'none', error: {code: 'unavailable', retryable: true}});
  await waitFor(() => t.logs.some(record => record.event_name === 'message.received' && record.attributes['bunny.code'] === 'duplicate-conflict'), 5000, 'the refusal');
  const refusal = t.logs.find(record => record.event_name === 'message.received' && record.attributes['bunny.code'] === 'duplicate-conflict');
  assert.deepEqual([refusal?.severity_text, refusal?.attributes['bunny.reason'], refusal?.trace_id], ['WARN', 'duplicate', outcome.traceparent.split('-')[1]]);
  const kept = t.database().prepare('SELECT source, message_id, message FROM core_refused').all() as {source: string; message_id: string; message: string}[];
  assert.deepEqual(kept.map(row => [row.source, row.message_id, (JSON.parse(row.message) as Message<{result: string}>).data.result]), [['bunny/modules/gadget', outcome.id, 'failed']]);
  assert.deepEqual(shape(t.operation('req-reused')), ['completed', 'succeeded', 'observed', undefined], 'the stored outcome stands');
  assert.equal(t.changes.length, changes, 'no change, so no inbox item');
  assert.deepEqual(inboxRecords(t), [], 'a reused source and ID opens no item');
  await flush();
  assert.equal(t.gadget.acknowledged.length, acknowledged, 'and no acknowledgment');
});

it('a request ID names one action: the same action again answers what it got and sends nothing; anything else is duplicate-conflict', async context => {
  const t = await trackerRun(context);
  assert.deepEqual(await t.dispatch('req-once', 20), {status: 'accepted', requestId: 'req-once'});
  assert.deepEqual(await t.core.actions.dispatch({key: 'bunny.cmd.gadget-set.g1', draft: {...setGadget(20).draft, data: {level: 20}}, requestedBy: OPERATOR, requestId: 'req-once'}),
    {status: 'accepted', requestId: 'req-once'});
  const other = await t.dispatch('req-once', 80);
  assert.equal('error' in other && other.error.code, 'duplicate-conflict');
  const someoneElse = await t.core.actions.dispatch({...setGadget(20), requestedBy: 'bunny/parts/panel', requestId: 'req-once'});
  assert.equal('error' in someoneElse && someoneElse.error.code, 'duplicate-conflict');
  t.gadget.script({reply: 'invalid-state'});
  await t.dispatch('req-refused-once');
  const again = await t.dispatch('req-refused-once');
  assert.equal('error' in again && again.error.code, 'invalid-state', 'a refused action answers its refusal again');
  assert.deepEqual(t.gadget.commands.map(command => command.data.requestId), ['req-once', 'req-refused-once'], 'each sent once');
  const generated = await t.core.actions.dispatch({...setGadget(5), requestedBy: OPERATOR});
  assert.ok('status' in generated && /^[0-9a-f-]{36}$/.test(generated.requestId), 'one is generated otherwise');
});

it('the dispatcher refuses what is no tracked action before anything is recorded, and names moments and mode changes by their kind', async context => {
  const t = await trackerRun(context);
  const answer = (action: Parameters<CoreModule['actions']['dispatch']>[0]): Promise<string> =>
    t.core.actions.dispatch(action).then(result => 'error' in result ? result.error.code : result.status);
  assert.equal(await answer({key: 'bunny.state.gadget.g1', draft: setGadget(1).draft, requestedBy: OPERATOR}), 'invalid-request');
  assert.equal(await answer({key: 'bunny.cmd.gadget-set.g2', draft: setGadget(1).draft, requestedBy: OPERATOR}), 'invalid-message', 'a subject that is not its key\'s target');
  assert.equal(await answer({key: `bunny.cmd.approval-recover.${'0'.repeat(64)}`, draft: {...setGadget(1).draft, subject: '0'.repeat(64)}, requestedBy: OPERATOR}), 'invalid-request',
    'the core\'s own operator commands are no tracked actions');
  assert.equal(await answer({...setGadget(1), requestedBy: OPERATOR, requestId: 'not a request id'}), 'invalid-request');
  assert.equal(t.database().prepare('SELECT COUNT(*) AS count FROM core_operations').get()?.count, 0, 'nothing was recorded');
  // Nobody answers moments or mode changes here, but each is tracked with its kind's deadline.
  const moment = await t.core.actions.dispatch({
    key: 'bunny.cmd.moment-play.wall', requestedBy: OPERATOR, requestId: 'req-moment',
    draft: {type: 'org.bunny.moment.play.requested', subject: 'wall', dataschema: 'https://bunny.invalid/events/moment-play/2.0',
      data: {momentId: 'm1', mood: 'calm', durationMs: 5000, priorityClass: 'event', coversStatus: false, startAtMs: Date.now(), toleranceMs: 1000}},
  });
  assert.equal('error' in moment && moment.error.code, 'unavailable');
  const mode = await t.core.actions.dispatch({
    key: 'bunny.cmd.mode-set.fixture-hub', requestedBy: OPERATOR, requestId: 'req-mode',
    draft: {type: 'org.bunny.mode.set.requested', subject: 'fixture-hub', dataschema: 'https://bunny.invalid/events/mode-set/2.0', data: {mode: 'quiet'}},
  });
  assert.equal('error' in mode && mode.error.code, 'unavailable');
  for (const [requestId, kind] of [['req-moment', 'moment'], ['req-mode', 'mode']] as const) {
    const operation = t.operation(requestId);
    assert.deepEqual([operation?.kind, (operation?.deadlineAtMs ?? 0) - (operation?.sentAtMs ?? 0), operation?.result], [kind, DEADLINES[kind].outcomeMs, 'failed']);
  }
});

it('a full disk refuses an action with unavailable and storage-full before anything is sent, and an outcome is not acknowledged until it commits', async context => {
  const sender = fixture('sender');
  const t = await trackerRun(context, {extra: [sender]});
  await t.dispatch('req-before');
  await waitFor(() => t.operation('req-before')?.status === 'completed', 5000, 'the first action');
  t.gadget.script({outcome: 'none'});
  await t.dispatch('req-outcome-later');
  fillDisk(t.database());
  const refused = await t.dispatch('req-full');
  assert.equal('error' in refused && refused.error.code, 'unavailable');
  assert.equal('error' in refused && refused.error.detail, 'storage-full');
  assert.deepEqual(t.logs.filter(record => record.attributes['bunny.operation'] === 'storage' && record.severity_text !== 'DEBUG')
    .map(record => [record.event_name, record.attributes['bunny.code']]), [['operation.failed', 'capacity']]);
  assert.equal(t.operation('req-full'), undefined, 'nothing was recorded');
  assert.equal(t.operation('req-before')?.status, 'completed', 'a failed write leaves committed operations readable');
  assert.deepEqual(t.history('req-full'), [], 'neither the operation nor its history row: they commit together or not at all');
  assert.deepEqual(t.gadget.commands.map(command => command.data.requestId), ['req-before', 'req-outcome-later'], 'and nothing was sent');
  // An outcome that cannot commit is not acknowledged: the gadget keeps it and sends it again later.
  const outcome = await t.gadget.report('req-outcome-later', {result: 'succeeded', evidence: 'observed'});
  await waitFor(() => t.logs.some(record => record.event_name === 'message.received' && record.attributes['bunny.message.id'] === outcome.id && record.attributes['bunny.outcome'] === 'rejected'),
    5000, 'the refused intake');
  assert.equal(t.gadget.acknowledged.includes(outcome.id), false, 'no acknowledgment before the commit');
  assert.equal(t.operation('req-outcome-later')?.status, 'accepted');
  // Each refused intake is logged at its code's level: `unavailable` is WARN, for an outcome and an occurrence alike.
  const occurred = await contextOf(sender).sdk.publish('bunny.event.thing.t1', {
    kind: 'occurrence', type: 'org.bunny.thing.switched', subject: 't1', dataschema: 'https://bunny.invalid/events/thing-switched/2.0', data: {thing: 't1'},
  });
  const refusalOf = (id: string): LogRecord | undefined => t.logs.find(record => record.event_name === 'message.received' && record.attributes['bunny.message.id'] === id &&
    record.attributes['bunny.outcome'] === 'rejected');
  await waitFor(() => refusalOf(occurred.id) !== undefined, 5000, 'the refused occurrence');
  for (const id of [outcome.id, occurred.id]) {
    assert.deepEqual([refusalOf(id)?.severity_text, refusalOf(id)?.attributes['bunny.code'], refusalOf(id)?.attributes['bunny.reason']], ['WARN', 'unavailable', 'unavailable']);
  }
  // An outcome no action awaits changes no operation row; its history row alone would commit, and still it is not
  // acknowledged while the commit is refused.
  const untracked = await t.gadget.report('req-untracked', {result: 'succeeded', evidence: 'observed'});
  await waitFor(() => t.logs.some(record => record.event_name === 'message.received' && record.attributes['bunny.message.id'] === untracked.id && record.attributes['bunny.outcome'] === 'rejected'),
    5000, 'the refused intake of an untracked outcome');
  await flush();
  assert.equal(t.gadget.acknowledged.includes(untracked.id), false, 'no acknowledgment of an outcome that did not commit');
  // Room again: the gadget's next start sends it again, and the core takes and acknowledges it.
  t.database().exec('PRAGMA max_page_count = 1073741823');
  await t.gadget.forge(outcome, outcome.data);
  await waitFor(() => t.operation('req-outcome-later')?.status === 'completed', 5000, 'the outcome once there is room');
  await waitFor(() => t.gadget.acknowledged.includes(outcome.id), 5000, 'its acknowledgment');
});

it('history keeps every occurrence and removal another module publishes, once, and each state as what changed', async context => {
  const sender = fixture('sender');
  const t = await trackerRun(context, {extra: [sender]});
  const {sdk} = contextOf(sender);
  const thing = {type: 'org.bunny.thing.updated', subject: 't1', dataschema: 'https://bunny.invalid/events/thing/2.0'};
  const state = (data: object): Promise<unknown> => sdk.publish('bunny.state.thing.t1', {kind: 'state', ...thing, data});
  await state({id: 't1', revision: 1, power: 'off', label: 'desk'});
  await state({id: 't1', revision: 2, power: 'on', label: 'desk'});
  await state({id: 't1', revision: 2, power: 'on', label: 'desk'});
  await state({id: 't1', revision: 1, power: 'off', label: 'desk'});
  await state({id: 't1', revision: 3, power: 'on'});
  const occurred = await sdk.publish('bunny.event.thing.t1', {
    kind: 'occurrence', type: 'org.bunny.thing.switched', subject: 't1', dataschema: 'https://bunny.invalid/events/thing-switched/2.0', data: {thing: 't1'},
  });
  await sdk.publishMessage('bunny.event.thing.t1', occurred);
  await sdk.publish('bunny.state.thing.t1', {
    kind: 'removal', type: 'org.bunny.thing.removed', subject: 't1', dataschema: 'https://bunny.invalid/events/removal/2.0',
    data: {entity: {family: 'thing', id: 't1'}, revision: 4, reason: 'deleted'},
  });
  await state({id: 't1', revision: 4, power: 'off'});
  const rows = (): {kind: string; record: Record<string, unknown>}[] =>
    (t.database().prepare('SELECT kind, record FROM core_history WHERE source = \'bunny/modules/sender\' ORDER BY seq').all() as {kind: string; record: string}[])
      .map(row => ({kind: row.kind, record: JSON.parse(row.record) as Record<string, unknown>}));
  await waitFor(() => rows().some(row => row.kind === 'removal'), 5000, 'the removal in history');
  await new Promise(resolve => { setTimeout(resolve, 50); });
  const changes = rows().filter(row => row.kind === 'change').map(({record}) => [record.revision, record.previous, record.changed, record.removed]);
  assert.deepEqual(changes, [
    [1, null, {power: 'off', label: 'desk'}, []], [2, 1, {power: 'on'}, []], [3, 2, {}, ['label']],
  ], 'what changed, not a snapshot: a repeat, a stale state and a state at the removal\'s revision add nothing');
  assert.deepEqual(rows().map(row => row.kind), ['change', 'change', 'change', 'occurrence', 'removal'], 'the resent occurrence is taken once');
  assert.deepEqual(rows()[3]?.record, occurred, 'an occurrence is kept whole');
});

const THING_SWITCHED = {type: 'org.bunny.thing.switched', dataschema: 'https://bunny.invalid/events/thing-switched/2.0'};
/** How many occurrences from `source` history holds. */
const occurrences = (t: TrackerRun, source: string): number =>
  (t.database().prepare('SELECT COUNT(*) AS n FROM core_history WHERE kind = \'occurrence\' AND source = ?').get(source) as {n: number}).n;
/** How many transactions the core store has committed. */
const commits = (t: TrackerRun): number => (t.database().prepare('SELECT commits FROM core_revision').get() as {commits: number}).commits;
/** The core's intake records of one message. */
const intakeOf = (t: TrackerRun, id: string): string[] => t.logs
  .filter(record => record.event_name === 'message.received' && record.attributes['bunny.module'] === 'core' && record.attributes['bunny.message.id'] === id)
  .map(record => `${String(record.attributes['bunny.outcome'])} ${record.severity_text}${record.attributes['bunny.code'] === undefined ? '' : ` ${String(record.attributes['bunny.code'])}`}`);

/** Publishes `count` occurrences from `sdk` in one turn, round robin over ten things; resolves once each went out. */
function burst(sdk: Sdk, count: number): Promise<unknown> {
  const sent: Promise<unknown>[] = [];
  for (let n = 0; n < count; n += 1) sent.push(sdk.publish(`bunny.event.thing.t${n % 10}`, {kind: 'occurrence', ...THING_SWITCHED, subject: `t${n % 10}`, data: {n}}));
  return Promise.all(sent);
}

it('a burst of 600 messages in one turn reaches history in a few grouped commits, and the event loop turns between them', async context => {
  const sender = fixture('burst');
  const t = await trackerRun(context, {extra: [sender]});
  const before = commits(t);
  const began = performance.now();
  const sent = burst(contextOf(sender).sdk, 600);
  // A timer set right after the burst runs between two of the intake's commits, not once all of them are done.
  const timer = await new Promise<{afterMs: number; taken: number}>(resolve => {
    setTimeout(() => { resolve({afterMs: performance.now() - began, taken: occurrences(t, 'bunny/modules/burst')}); }, 0);
  });
  await sent;
  assert.ok(timer.afterMs < 1000, `the timer ran ${Math.round(timer.afterMs)} ms after the burst`);
  assert.ok(timer.taken < 600, `the intake yields between its commits: ${timer.taken} of 600 were in history when the timer ran`);
  await waitFor(() => occurrences(t, 'bunny/modules/burst') === 600, 15_000, 'all 600 in history');
  const used = commits(t) - before;
  assert.ok(used <= 30, `the intake groups its commits: ${used} for 600 messages`);
});

it('a burst of outcomes is taken in grouped commits, and each is acknowledged once, after the commit that took it', async context => {
  const witness = fixture('witness');
  const t = await trackerRun(context, {extra: [witness]});
  // A participant that hears each acknowledgment checks that history already holds the outcome it acknowledges.
  const heldWhenAcknowledged: boolean[] = [];
  await contextOf(witness).sdk.subscribe('bunny.event.outcome-recorded.gadget', message => {
    const {source, id} = message.data as {source: string; id: string};
    heldWhenAcknowledged.push(t.database().prepare('SELECT 1 FROM core_history WHERE source = ? AND message_id = ?').get(source, id) !== undefined);
  });
  const before = commits(t);
  const outcomes = await t.gadget.reportAll(Array.from({length: 300}, (_, n) => `req-burst-${n}`), {result: 'succeeded', evidence: 'observed'});
  const ids = new Set(outcomes.map(outcome => outcome.id));
  await waitFor(() => t.gadget.acknowledged.filter(id => ids.has(id)).length >= 300, 15_000, 'every acknowledgment');
  await new Promise(resolve => { setTimeout(resolve, 100); });
  const acknowledged = t.gadget.acknowledged.filter(id => ids.has(id));
  assert.deepEqual([acknowledged.length, new Set(acknowledged).size], [300, 300], 'one acknowledgment for each outcome');
  assert.deepEqual([heldWhenAcknowledged.length, heldWhenAcknowledged.every(Boolean)], [300, true], 'none before its commit');
  const rows = (t.database().prepare('SELECT COUNT(*) AS n FROM core_history WHERE kind = \'outcome\' AND source = \'bunny/modules/gadget\'').get() as {n: number}).n;
  assert.equal(rows, 300);
  const used = commits(t) - before;
  assert.ok(used <= 15, `the intake groups its commits: ${used} for 300 outcomes`);
});

it('each message in a group keeps its own verdict: a copy is a duplicate, other content a conflict, and an outcome is acknowledged once', async context => {
  const sender = fixture('sender');
  const t = await trackerRun(context, {extra: [sender]});
  const {sdk} = contextOf(sender);
  // An occurrence and an outcome that history already holds.
  const held = await sdk.publish('bunny.event.thing.t1', {kind: 'occurrence', ...THING_SWITCHED, subject: 't1', data: {n: 1}});
  await t.dispatch('req-held');
  await waitFor(() => t.operation('req-held')?.status === 'completed', 5000, 'the first outcome');
  const [heldOutcome] = t.gadget.published;
  assert.ok(heldOutcome);
  await waitFor(() => t.gadget.acknowledged.includes(heldOutcome.id) && intakeOf(t, held.id).length === 1, 5000, 'the first intake');
  t.gadget.script({outcome: 'none'});
  await t.dispatch('req-new');
  const before = commits(t);
  // All in one turn, so one group takes them: each message's verdict is its own.
  const fresh = {...held, id: randomUUID(), data: {n: 2}};
  const outcome = {...heldOutcome, id: randomUUID(), data: {requestId: 'req-new', result: 'succeeded', evidence: 'observed'}};
  await Promise.all([
    sdk.publishMessage('bunny.event.thing.t1', held),
    sdk.publishMessage('bunny.event.thing.t1', {...held, data: {n: 9}}),
    sdk.publishMessage('bunny.event.thing.t1', fresh),
    sdk.publishMessage('bunny.event.thing.t1', fresh),
    sdk.publishMessage('bunny.event.thing.t1', {...fresh, data: {n: 8}}),
    t.gadget.forge(heldOutcome, heldOutcome.data),
    t.gadget.forge(outcome, outcome.data),
    t.gadget.forge(outcome, outcome.data),
  ]);
  await waitFor(() => t.operation('req-new')?.status === 'completed', 5000, 'the new outcome');
  await waitFor(() => t.gadget.acknowledged.filter(id => id === heldOutcome.id).length === 2 && t.gadget.acknowledged.includes(outcome.id), 5000, 'the acknowledgments');
  await new Promise(resolve => { setTimeout(resolve, 50); });
  assert.equal(commits(t) - before, 1, 'one group, one commit');
  assert.deepEqual(intakeOf(t, held.id), ['accepted INFO', 'rejected WARN duplicate-conflict'], 'a copy of a held message is a duplicate at DEBUG, other content a conflict');
  assert.deepEqual(intakeOf(t, fresh.id), ['accepted INFO', 'rejected WARN duplicate-conflict'], 'within the group too');
  assert.deepEqual(intakeOf(t, outcome.id), ['accepted INFO', 'duplicate INFO']);
  const rows = (id: string): number => (t.database().prepare('SELECT COUNT(*) AS n FROM core_history WHERE message_id = ?').get(id) as {n: number}).n;
  assert.deepEqual([rows(held.id), rows(fresh.id), rows(outcome.id)], [1, 1, 1], 'history holds each message once');
  const kept = t.database().prepare('SELECT message FROM core_refused ORDER BY seq').all() as {message: string}[];
  assert.deepEqual(kept.map(row => (JSON.parse(row.message) as Message<{n: number}>).data.n), [9, 8], 'both conflicts are kept for diagnosis');
  assert.equal(t.operation('req-new')?.outcomes.length, 1);
  assert.deepEqual(t.gadget.acknowledged.filter(id => id === outcome.id), [outcome.id], 'the new outcome and its copy are acknowledged once, after their commit');
});

it('a part that fails on one outcome refuses that outcome alone: the rest of its group still reaches history', async context => {
  const sender = fixture('sender');
  const t = await trackerRun(context, {extra: [sender], failOutcomeOf: 'req-boom'});
  t.gadget.script({outcome: 'none'});
  await t.dispatch('req-boom');
  const {sdk} = contextOf(sender);
  const [first, outcome, second] = await Promise.all([
    sdk.publish('bunny.event.thing.t1', {kind: 'occurrence', ...THING_SWITCHED, subject: 't1', data: {n: 1}}),
    t.gadget.report('req-boom', {result: 'succeeded', evidence: 'observed'}),
    sdk.publish('bunny.event.thing.t2', {kind: 'occurrence', ...THING_SWITCHED, subject: 't2', data: {n: 2}}),
  ]);
  await waitFor(() => intakeOf(t, outcome.id).length === 1 && occurrences(t, 'bunny/modules/sender') === 2, 5000, 'the intake');
  assert.deepEqual(intakeOf(t, outcome.id), ['rejected ERROR internal'], 'the faulty outcome is refused, at ERROR');
  assert.deepEqual([intakeOf(t, first.id), intakeOf(t, second.id)], [['accepted INFO'], ['accepted INFO']]);
  assert.equal(t.operation('req-boom')?.status, 'accepted', 'its action is unchanged');
  await flush();
  assert.equal(t.gadget.acknowledged.includes(outcome.id), false, 'and it is not acknowledged');
});

it('an intake queue that overflows logs what it dropped as operation.failed with capacity, and takes the rest', async context => {
  const sender = fixture('burst');
  const t = await trackerRun(context, {extra: [sender]});
  // The core's subscription holds 1,024 waiting messages, the bus's default; a burst past that loses the rest.
  const sent = burst(contextOf(sender).sdk, 1300);
  const overflows = (): LogRecord[] => t.logs.filter(record => record.event_name === 'operation.failed' && record.attributes['bunny.module'] === 'core' &&
    record.attributes['bunny.code'] === 'capacity');
  await waitFor(() => overflows().length > 0, 5000, 'the overflow record');
  await sent;
  const dropped = overflows().reduce((sum, record) => sum + Number(record.attributes['bunny.delivery.dropped_count']), 0);
  assert.ok(dropped > 0);
  await waitFor(() => occurrences(t, 'bunny/modules/burst') + dropped === 1300, 15_000, 'every message not dropped in history');
  assert.deepEqual(overflows().map(record => [
    record.severity_text, record.attributes['bunny.operation'], record.attributes['bunny.outcome'], record.attributes['bunny.reason'], record.attributes['bunny.pattern'],
  ]), [['WARN', 'storage', 'failed', 'busy', 'bunny.*.*.*']], 'one record for the gap');
});

// #923: the shipped core, without the fixture stand-in, owns failed items.
it('a failed command creates one durable shared inbox item', async context => {
  const t = await trackerRun(context);
  t.gadget.script({reply: 'unavailable'});
  await t.dispatch('inbox-failed');
  const items = t.database().prepare('SELECT record FROM inbox_records WHERE handled_by IS NULL').all() as {record: string}[];
  assert.equal(items.length, 1);
  const item = JSON.parse(items[0]?.record ?? '{}') as {item: {requestId: string; result: string}};
  assert.deepEqual(item.item.requestId, 'inbox-failed');
  assert.equal(item.item.result, 'failed');
  const synced = await t.handle().sdk.sync(['inbox-item'], () => {}, {timeoutMs: 5000});
  assert.equal(synced.status, 'synced');
  assert.equal(synced.copy.states().length, 1, 'the shipped sync serves the item');
  await synced.copy.close();
});

const inboxRecords = (t: TrackerRun): {id: string; revision: number; item: {requestId: string; result: string; outcomes?: unknown[]}; dismissedBy: string[]}[] =>
  (t.database().prepare('SELECT record FROM inbox_records WHERE handled_by IS NULL').all() as {record: string}[]).map(row => JSON.parse(row.record) as ReturnType<typeof inboxRecords>[number]);
const handleInbox = (t: TrackerRun, id: string, revision: number, action = 'dismiss') => t.handle().sdk.request(`bunny.cmd.inbox-handle.${id}`, {
  type: 'org.bunny.inbox.handle.requested', subject: id, dataschema: 'https://bunny.invalid/events/inbox-handle/2.0',
  data: {expectedRevision: revision, action},
}, {timeoutMs: 5000});

it('late evidence updates an open item, handling survives restart, and only conflict reopens above its removal', async context => {
  const dir = await stateDir(context), t = await trackerRun(context, {dir, manual: true});
  t.gadget.script({outcome: {result: 'uncertain', evidence: 'none'}});
  await t.dispatch('inbox-late');
  await waitFor(() => inboxRecords(t).length === 1);
  const first = inboxRecords(t)[0]; assert.ok(first);
  await t.gadget.report('inbox-late', {result: 'succeeded', evidence: 'observed'});
  await waitFor(() => inboxRecords(t)[0]?.item.result === 'succeeded');
  const updated = inboxRecords(t)[0]; assert.ok(updated); assert.equal(updated.id, first.id);
  assert.equal((await handleInbox(t, updated.id, first.revision)).status, 'rejected', 'stale handling changes nothing');
  assert.equal((await handleInbox(t, updated.id, updated.revision)).status, 'accepted');
  assert.deepEqual(inboxRecords(t), []);
  const removed = t.database().prepare('SELECT handled_by, removal_revision FROM inbox_records WHERE id = ?').get(updated.id) as {handled_by: string; removal_revision: number};
  assert.equal(removed.handled_by, 'bunny/core');
  await t.gadget.report('inbox-late', {result: 'succeeded', evidence: 'transmitted'});
  await flush(); await flush(); assert.deepEqual(inboxRecords(t), [], 'late nonconflicting outcome does not reopen');
  await t.runtime.stop();
  const next = await trackerRun(context, {dir}); assert.deepEqual(inboxRecords(next), [], 'handling survives restart');
  await next.gadget.report('inbox-late', {result: 'failed', evidence: 'none', error: {code: 'unavailable', retryable: true}});
  await waitFor(() => inboxRecords(next).length === 1);
  const reopened = inboxRecords(next)[0]; assert.ok(reopened);
  assert.equal(reopened.id, first.id); assert.equal(reopened.item.result, 'conflict'); assert.equal(reopened.item.outcomes?.length, 2);
  assert.ok(reopened.revision > removed.removal_revision);
  assert.equal((await handleInbox(next, reopened.id, reopened.revision)).status, 'accepted');
  assert.equal((await handleInbox(next, reopened.id, reopened.revision)).status, 'rejected', 'handling happens once');
  await next.gadget.report('inbox-late', {result: 'succeeded', evidence: 'observed'});
  await waitFor(() => (next.operation('inbox-late')?.outcomes.length ?? 0) >= 5);
  assert.deepEqual(inboxRecords(next), [], 'a further nonconflicting outcome does not reopen a handled conflict');
});

it('an explicit resend atomically handles the item with one fresh tracked command and saved data', async context => {
  const t = await trackerRun(context);
  t.gadget.script({outcome: {result: 'failed', evidence: 'none', error: {code: 'unavailable', retryable: true}}});
  await t.dispatch('inbox-resend', 37); await waitFor(() => inboxRecords(t).length === 1);
  const original = inboxRecords(t)[0]; assert.ok(original);
  const copy = await t.handle().sdk.sync(['inbox-item'], () => {}, {timeoutMs: 5000}); assert.equal(copy.status, 'synced');
  const answers = await Promise.all([handleInbox(t, original.id, original.revision, 'send-again'), handleInbox(t, original.id, original.revision, 'send-again')]);
  assert.deepEqual(answers.map(answer => answer.status).sort(), ['accepted', 'rejected']);
  await waitFor(() => t.gadget.commands.length === 2);
  const resent = t.gadget.commands[1]; assert.ok(resent);
  assert.notEqual(resent.data.requestId, 'inbox-resend'); assert.equal(resent.data.level, 37);
  assert.deepEqual(inboxRecords(t), []);
  assert.equal(t.operation(resent.data.requestId)?.requestedBy, 'bunny/core');
  await waitFor(() => copy.copy.states().length === 0); await copy.copy.close();
});

it('a resend the device refuses again accepts the committed handling and opens a separate item for the fresh request', async context => {
  const t = await trackerRun(context);
  t.gadget.script({reply: 'unavailable'}, {reply: 'unavailable'});
  await t.dispatch('inbox-refused-twice', 42);
  const original = inboxRecords(t)[0]; assert.ok(original);
  const answer = await handleInbox(t, original.id, original.revision, 'send-again');
  assert.equal(answer.status, 'accepted', 'the sent operation and original handling committed before the fresh refusal');
  await waitFor(() => t.gadget.commands.length === 2);
  const resent = t.gadget.commands[1]; assert.ok(resent);
  await waitFor(() => t.operation(resent.data.requestId)?.status === 'rejected');
  const current = inboxRecords(t);
  assert.deepEqual(current.map(item => [item.item.requestId, item.item.result]), [[resent.data.requestId, 'failed']], 'the original is handled, and the fresh refusal has its own item');
});

it('a failed resend commit preserves the original item and sends nothing', async context => {
  const t = await trackerRun(context);
  t.gadget.script({reply: 'unavailable'}); await t.dispatch('inbox-full');
  const original = inboxRecords(t)[0]; assert.ok(original);
  t.database().exec("CREATE TRIGGER reject_inbox_handle BEFORE UPDATE OF handled_by ON inbox_records BEGIN SELECT RAISE(ABORT, 'synthetic commit refusal'); END");
  const answer = await handleInbox(t, original.id, original.revision, 'send-again');
  assert.equal(answer.status, 'rejected'); assert.equal(t.gadget.commands.length, 1, 'only the original refused command reached the handler');
  assert.equal(inboxRecords(t)[0]?.id, original.id);
  assert.equal((t.database().prepare('SELECT count(*) AS count FROM core_operations').get() as {count: number}).count, 1, 'failed admission leaves no new tracked row');
});

it('a conflict opens an item after success', async context => {
  const t = await trackerRun(context);
  await t.dispatch('inbox-success'); await waitFor(() => t.operation('inbox-success')?.result === 'succeeded');
  assert.deepEqual(inboxRecords(t), []);
  await t.gadget.report('inbox-success', {result: 'failed', evidence: 'none', error: {code: 'unavailable', retryable: true}});
  await waitFor(() => inboxRecords(t)[0]?.item.result === 'conflict');
  assert.equal(inboxRecords(t).length, 1);
});

it('one thousand synthetic open items fit the existing per-message sync cap', async context => {
  const t = await trackerRun(context);
  await t.handle().transaction(tx => {
    const insert = tx.database.prepare('INSERT INTO inbox_records (id, record) VALUES (?, ?)');
    for (let n = 0; n < 1000; n += 1) {
      const id = `synthetic-${n}`, record = {id, revision: tx.revision(), createdAtMs: tx.atMs, dismissedBy: [],
        item: {kind: 'operation', requestId: `size-${n}`, command: 'org.bunny.power.set.requested', target: 'lamp-1', result: 'uncertain', evidence: 'none'}};
      insert.run(id, JSON.stringify(record));
    }
  });
  const synced = await t.handle().sdk.sync(['inbox-item'], () => {}, {timeoutMs: 5000});
  assert.equal(synced.status, 'synced'); assert.equal(synced.copy.states().length, 1000);
  const validator = new MessageValidator(); registerCoreFamilies(validator);
  for (const message of [...synced.copy.states(), synced.message]) assert.equal(validator.validate(message).ok, true);
  const sizes = [...synced.copy.states(), synced.message].map(message => Buffer.byteLength(JSON.stringify(message)));
  const largestMessageBytes = Math.max(...sizes), totalAnswerBytes = sizes.reduce((sum, size) => sum + size, 0);
  assert.ok(largestMessageBytes <= 256 * 1024); assert.ok(totalAnswerBytes > 256 * 1024, 'the aggregate is not the cap');
  context.diagnostic(JSON.stringify({items: 1000, largestMessageBytes, totalAnswerBytes}));
  await synced.copy.close();
});

it('open expired items survive restart and display dismissal never handles an item', async context => {
  const dir = await stateDir(context), t = await trackerRun(context, {dir});
  t.gadget.script({reply: 'expired'}); await t.dispatch('inbox-expired');
  const original = inboxRecords(t)[0]; assert.ok(original); assert.equal(original.item.result, 'failed');
  t.database().prepare('UPDATE inbox_records SET record = ? WHERE id = ?').run(JSON.stringify({...original, dismissedBy: ['dashboard']}), original.id);
  assert.equal(inboxRecords(t).length, 1, 'a display dismissal remains an open item');
  await t.runtime.stop();
  const next = await trackerRun(context, {dir});
  assert.deepEqual(inboxRecords(next)[0]?.dismissedBy, ['dashboard']);
  assert.equal(inboxRecords(next)[0]?.id, original.id, 'open item survives restart');
});

it('gateway-only operator metadata failures remain in tracker/history and never enter the device inbox', async context => {
  const t = await trackerRun(context), target = 'f'.repeat(64);
  for (const [family, type, data] of [
    ['session-label-set', 'org.bunny.session-label.set.requested', {label: null, expectedRevision: 0}],
    ['notice-clear', 'org.bunny.notice.clear.requested', {noticeId: null, expectedRevision: 0}],
  ] as const) {
    const requestId = `metadata-${family}`;
    const answer = await t.core.operatorActions.dispatch({key: `bunny.cmd.${family}.${target}`, requestedBy: OPERATOR, requestId,
      draft: {type, subject: target, dataschema: `https://bunny.invalid/events/${family}/2.0`, data}});
    assert.equal('error' in answer && answer.error.code, 'not-found');
    assert.equal(t.operation(requestId)?.result, 'failed'); assert.ok(t.history(requestId).length > 0);
  }
  assert.deepEqual(inboxRecords(t), []);
});
