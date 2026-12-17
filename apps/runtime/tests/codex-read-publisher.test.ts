import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {chmod, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import type {TestContext} from 'node:test';
import type {Identity, LifecycleEvent, Session30Record} from '@jimmie-potts/event-contracts/v2/families';
import {readSession} from '@jimmie-potts/event-contracts/v2/session';
import {loadSessionCases} from '@jimmie-potts/event-contracts/v2/session-cases';
import {prepareMessage, publishOnce} from '@jimmie-potts/sdk';
import {createCoreModule} from '../src/core/core.js';
import {producerSource} from '../src/hook/producer.js';
import {CodexAttentionPublisher, type Coverage} from '../src/read-receipts/codex-attention-publisher.js';
import {CodexReadObserver} from '../src/read-receipts/codex-observer.js';
import {openCodexReadPublisher} from '../src/read-receipts/codex-publisher.js';
import {CODEX_RECEIPT_FEED, codexReceiptSource} from '../src/read-receipts/qualification.js';
import {observation, turnEnded, turnStarted, unknownApproval} from './fixtures/agents.js';
import {asSession20, current, rebuilt, servedSessions} from './fixtures/session-owner.js';
import {edgeConfig, flush, it, run, waitFor} from './support.js';

const FEED = {provider: 'codex', client: 'local', hostId: 'test-host', sourceId: 'codex-hooks'} as const;
const IDENTITY: Identity = {...FEED, sessionId: 'thread-a'};

async function setup(context: TestContext, scopes: ('read' | 'ingest')[] = ['read', 'ingest']) {
  const token = randomBytes(32).toString('base64url'), hookToken = randomBytes(32).toString('base64url');
  const source = codexReceiptSource(FEED), hookSource = producerSource(FEED);
  const files = await edgeConfig(context, [{source, token, scopes}, {source: hookSource, token: hookToken, scopes: ['ingest']},
    {source: 'bunny/parts/test-reader', token: 'test-reader-token', scopes: ['read']}]);
  const {runtime, logs} = await run(context, {modules: [createCoreModule()], configFile: files.config, edge: {schemas: {}}});
  const path = join(files.dir, 'codex-receipt-producer.json');
  const config = {enabled: true, qualified: true, endpoint: `${runtime.url}/api/monitor/v1/events`, token, source: {...FEED, feed: CODEX_RECEIPT_FEED}};
  await writeFile(path, JSON.stringify(config), {mode: 0o600});
  const records = async () => {
    const response = await fetch(`${runtime.url}/api/v2/families/session`, {headers: {authorization: 'Bearer test-reader-token'}});
    assert.equal(response.status, 200);
    return (await response.json() as {records: Session30Record[]}).records;
  };
  const local = join(files.dir, 'local-producer.json');
  await writeFile(local, JSON.stringify({...config, source: FEED, token: hookToken}), {mode: 0o600});
  const publish = async (event: LifecycleEvent, turn: string, identity = IDENTITY) => {
    const before = logs.filter(row => row.event_name === 'message.received').length;
    const {key, draft} = observation(event, Date.now(), {identity, turn});
    const result = await publishOnce({url: runtime.url, source: hookSource, token: hookToken, timeoutMs: 1000}, key, prepareMessage(hookSource, draft));
    assert.equal(result.status, 'published');
    await waitFor(() => logs.filter(row => row.event_name === 'message.received').length > before);
  };
  const emit = async (turn: string, identity = IDENTITY) => {
    for (const event of [turnStarted, turnEnded]) await publish(event, turn, identity);
  };
  await emit('turn-a');
  return {runtime, path, config, source, records, emit, local, publish, logs};
}

it('the synced Codex publisher binds exact existing targets and commits through authenticated intake', async context => {
  const world = await setup(context), publisher = await openCodexReadPublisher(world.path, () => {});
  assert.ok(publisher); context.after(() => publisher.close());
  assert.equal(publisher.bind('missing', 'turn-a'), undefined);
  assert.equal(publisher.bind('thread-a', 'missing'), undefined);
  const target = publisher.bind('thread-a', 'turn-a'); assert.ok(target);
  const before = (await world.records())[0]; assert.ok(before);
  assert.deepEqual(publisher.bindResume('missing'), {identity: {...FEED, sessionId: 'missing'}});
  assert.deepEqual(publisher.bindResume('thread-a'), {identity: IDENTITY, previous: {generation: before.generation, previousTurnId: 'turn-a'}});
  assert.equal(before.outcome.read, 'unknown');
  assert.equal(target.noticeId, before.outcome.notices[0]?.id);
  const receipt = {target, seenRevision: 'native-before', acceptedRevision: 'native-after', observedAtMs: Date.now()};
  publisher.accept(receipt);
  await waitFor(async () => (await world.records())[0]?.outcome.read === 'read');
  const after = (await world.records())[0]; assert.ok(after);
  assert.equal(after.outcome.readReceipt?.source, world.source);
  assert.equal(after.outcome.readReceipt?.receipt.kind, 'provider-client');
  assert.deepEqual(after.outcome.notices, before.outcome.notices);
  assert.deepEqual(after.attention, before.attention);
  publisher.accept(receipt);
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal((await world.records())[0]?.revision, after.revision);
  await world.emit('turn-b');
  await waitFor(() => publisher.bind('thread-a', 'turn-b') !== undefined);
  publisher.accept(receipt);
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal((await world.records())[0]?.outcome.read, 'unknown');
});

it('missing read scope, unsafe configuration and a different enrollment cannot enable a Codex publisher', async context => {
  const world = await setup(context);
  await chmod(world.path, 0o644);
  assert.equal(await openCodexReadPublisher(world.path, () => {}), undefined);
  await chmod(world.path, 0o600);
  await writeFile(world.path, JSON.stringify({...world.config, source: {...world.config.source, feed: 'unqualified-enrollment'}}));
  assert.equal(await openCodexReadPublisher(world.path, () => {}), undefined);
  const denied = await setup(context, ['ingest']);
  assert.equal(await openCodexReadPublisher(denied.path, () => {}, 500), undefined);
  assert.equal((await denied.records())[0]?.outcome.read, 'unknown');
});

it('a lost owner connection immediately invalidates bindings and tells native observation to discard pending reads', async context => {
  const world = await setup(context); let gaps = 0;
  const publisher = await openCodexReadPublisher(world.path, () => {gaps += 1;});
  assert.ok(publisher); context.after(() => publisher.close());
  assert.ok(publisher.bind('thread-a', 'turn-a'));
  await world.runtime.stop();
  await waitFor(() => publisher.bind('thread-a', 'turn-a') === undefined);
  assert.equal(publisher.bindResume('missing'), undefined);
  assert.equal(publisher.bindResume('thread-a'), undefined);
  assert.ok(gaps > 0);
});

it('a refused publication leaves read unchanged and discards pending native evidence without retry', async context => {
  const world = await setup(context, ['read']); let gaps = 0;
  const publisher = await openCodexReadPublisher(world.path, () => {gaps += 1;});
  assert.ok(publisher); context.after(() => publisher.close());
  const target = publisher.bind('thread-a', 'turn-a'); assert.ok(target);
  publisher.accept({target, seenRevision: 'before-refusal', acceptedRevision: 'after-refusal', observedAtMs: Date.now()});
  await waitFor(() => gaps > 0);
  assert.equal(publisher.bind('thread-a', 'turn-a'), undefined);
  assert.equal((await world.records())[0]?.outcome.read, 'unknown');
});

it('the Codex publisher binds a session/3.0 record, and sends nothing, silently, for the session/2.0 an older core published (Hub #1865)', async context => {
  // A finished Codex root from the shared cases, served as session/3.0 and as an older core's session/2.0 by a stand-in core.
  const found = loadSessionCases().cases.find(item => item.id === 'out-of-order')?.checks[0]?.messages
    .find(message => message.data.identity.client === 'local' && message.data.parent.status !== 'known');
  assert.ok(found);
  const state = current(found);
  const {identity, turn, generation, outcome} = state.data;
  assert.ok(turn.status === 'known');
  const feed = {provider: identity.provider, client: identity.client, hostId: identity.hostId, sourceId: identity.sourceId};
  const runs = [];
  for (const message of [state, asSession20(state)]) {
    const world = await servedSessions(context, codexReceiptSource(feed), {...feed, feed: CODEX_RECEIPT_FEED}, [message]);
    let gaps = 0;
    const publisher = await openCodexReadPublisher(world.producer, () => {gaps += 1;});
    assert.ok(publisher); context.after(() => publisher.close());
    runs.push({accepted: readSession(message) !== undefined, world, publisher, gaps: () => gaps, target: publisher.bind(identity.sessionId, turn.id)});
  }
  assert.deepEqual(runs.map(item => item.accepted), [true, false], 'readSession reads session/3.0 only');
  const target = runs[0]?.target;
  assert.deepEqual(target, {identity, turnId: turn.id, generation, noticeId: outcome.notices[0]?.id});
  // The owner accepted that a helper meeting a version it does not read stops sending receipts, quietly (design decision 13).
  for (const {world, publisher, gaps, target: refused} of runs.filter(item => !item.accepted)) {
    assert.equal(refused, undefined);
    // `accept` rebinds before it sends: a record the publisher does not read stops it before any publication.
    publisher.accept({target, seenRevision: 'native-before', acceptedRevision: 'native-after', observedAtMs: Date.now()});
    await flush();
    assert.deepEqual(world.received, [], 'no receipt reaches the core');
    assert.equal(gaps(), 0, 'nothing failed, so native observation keeps going');
  }
});

it('the Codex publisher binds no target while the session\'s work still runs, though its turn and notice match (Hub #1865)', async context => {
  const found = loadSessionCases().cases.find(item => item.id === 'out-of-order')?.checks[0]?.messages
    .find(message => message.data.identity.client === 'local' && message.data.parent.status !== 'known');
  assert.ok(found);
  const finished = current(found);
  const {identity, turn, generation, outcome} = finished.data;
  const notices = outcome.notices;
  assert.ok(turn.status === 'known');
  const state = {...finished, data: rebuilt(finished.data, {work: 'active'})};
  assert.equal(readSession(state)?.work.state, 'active');
  const feed = {provider: identity.provider, client: identity.client, hostId: identity.hostId, sourceId: identity.sourceId};
  const world = await servedSessions(context, codexReceiptSource(feed), {...feed, feed: CODEX_RECEIPT_FEED}, [state]);
  let gaps = 0;
  const publisher = await openCodexReadPublisher(world.producer, () => {gaps += 1;});
  assert.ok(publisher); context.after(() => publisher.close());
  assert.equal(publisher.bind(identity.sessionId, turn.id), undefined, 'an unfinished turn binds nothing');
  const noticeId = notices[0]?.id;
  assert.ok(noticeId !== undefined);
  publisher.accept({target: {identity, turnId: turn.id, generation, noticeId}, seenRevision: 'native-before', acceptedRevision: 'native-after', observedAtMs: Date.now()});
  await flush();
  assert.deepEqual(world.received, [], 'no receipt reaches the core');
  assert.equal(gaps, 0);
});

it('the observer uses the shared lifecycle intake and keeps overlapping inputs and hook waits across answers', async context => {
  const {world, coverage, send, snapshot, threadId, turnId} = await startObservedTurn(context);
  await world.publish(unknownApproval, turnId);
  await waitFor(async () => (await snapshot())?.length === 1);
  for (const [id, method] of ['item/commandExecution/requestApproval', 'item/permissions/requestApproval',
    'item/tool/requestUserInput', 'mcpServer/elicitation/request'].entries()) {
    send('server', {id, method, params: {threadId, turnId, isBlocking: true, command: 'PRIVATE_CANARY'}});
  }
  await waitFor(async () => (await snapshot())?.length === 5);
  const before = await snapshot();
  assert.deepEqual(before?.map(item => item.kind), ['approval', 'approval', 'approval', 'input', 'input']);
  assert.equal(before?.[0]?.id.status, 'unknown');
  const answer = (requestId: number) => {send('server', {method: 'serverRequest/resolved', params: {threadId, requestId}});};
  answer(1); answer(1);
  await waitFor(async () => (await snapshot())?.length === 4);
  assert.deepEqual(await snapshot(), before?.filter((_, index) => index !== 2));
  answer(0); answer(3);
  await waitFor(async () => (await snapshot())?.length === 2);
  assert.deepEqual((await snapshot())?.map(item => item.kind), ['approval', 'input']);
  answer(2);
  await waitFor(async () => (await snapshot())?.length === 1);
  assert.deepEqual(await snapshot(), before?.slice(0, 1));
  assert.equal(coverage.filter(state => state === 'published').length, 8);
  assert.equal(coverage.includes('degraded'), false);
  assert.equal(JSON.stringify(world.logs).includes('PRIVATE_CANARY'), false);
});

async function startObservedTurn(context: TestContext) {
  const world = await setup(context);
  const coverage: Coverage[] = [];
  const publisher = new CodexAttentionPublisher(world.local, state => {coverage.push(state);});
  context.after(() => {publisher.close();});
  await publisher.enrollment;
  const observer = new CodexReadObserver({bind: () => undefined, accept: () => {},
    onReady: () => {publisher.initialized();}, onAttention: fact => {publisher.accept(fact);}, onGap: () => {publisher.gap();}});
  const send = (side: 'client' | 'server', frame: object) => {observer.observe(side, Buffer.from(JSON.stringify(frame) + '\n'));};
  send('client', {id: 0, method: 'initialize', params: {clientInfo: {name: 'Codex Desktop'}}});
  send('server', {id: 0, result: {userAgent: 'test'}});
  await waitFor(() => coverage.includes('observing'));
  const threadId = IDENTITY.sessionId, turnId = 'turn-b';
  const snapshot = async () => (await world.records())[0]?.attention.items;
  await world.publish(turnStarted, turnId);
  return {world, coverage, send, snapshot, threadId, turnId};
}

it('after the only approval ends a blocking question still requires input until its own resolution', async context => {
  const {send, snapshot, threadId, turnId} = await startObservedTurn(context);
  send('server', {id: 1, method: 'item/tool/requestUserInput', params: {threadId, turnId, isBlocking: true}});
  send('server', {id: 2, method: 'item/commandExecution/requestApproval', params: {threadId, turnId}});
  await waitFor(async () => (await snapshot())?.length === 2);
  send('server', {method: 'serverRequest/resolved', params: {threadId, requestId: 2}});
  await waitFor(async () => (await snapshot())?.length === 1);
  assert.equal((await snapshot())?.[0]?.kind, 'input');
  send('server', {method: 'serverRequest/resolved', params: {threadId, requestId: 1}});
  await waitFor(async () => (await snapshot())?.length === 0);
});

it('the separate read credential never enables lifecycle reporting', async context => {
  const world = await setup(context), states: Coverage[] = [];
  const publisher = new CodexAttentionPublisher(world.path, state => {states.push(state);});
  context.after(() => {publisher.close();});
  await publisher.enrollment;
  publisher.initialized();
  await waitFor(() => states.length > 0);
  assert.deepEqual(states, ['degraded']);
});

it('a goal continues through the enrolled Desktop stream and both credentials retain separate roles', async context => {
  const world = await setup(context);
  const read = await openCodexReadPublisher(world.path, () => {});
  assert.ok(read); context.after(() => read.close());
  const states: Coverage[] = [];
  const publisher = new CodexAttentionPublisher(world.local, state => {states.push(state);});
  context.after(() => publisher.close());
  await publisher.enrollment;
  const observer = new CodexReadObserver({
    bind: (thread, turn) => read.bind(thread, turn),
    accept: receipt => {read.accept(receipt);},
    onReady: () => {publisher.initialized();}, onGap: () => {publisher.gap();},
    onAttention: fact => {publisher.accept(fact);},
    onContinuationGap: thread => {publisher.discardStarts(thread);},
    onContinuation: fact => {publisher.continueTurn(fact);}});
  const frame = (side: 'client' | 'server', data: object) => {observer.observe(side, Buffer.from(JSON.stringify(data) + '\n'));};
  const notice = (method: string, params: object) => frame('server', {method, params: {threadId: 'thread-a', ...params}});
  const turn = (id: string, status: string) => notice(status === 'inProgress' ? 'turn/started' : 'turn/completed',
    {turn: {id, status, rootTurnId: id, clientTurnId: null}});
  frame('client', {method: 'initialize', id: 1, params: {clientInfo: {name: 'Codex Desktop'}}});
  frame('server', {id: 1, result: {}});
  assert.equal(states.at(-1), 'observing');
  const before = (await world.records())[0]; assert.ok(before);
  turn('turn-a','inProgress');
  notice('hook/started', {turnId:'turn-a',run:{eventName:'stop'}});
  notice('thread/goal/updated',{turnId:'turn-a',goal:{threadId:'thread-a',status:'active',objective:'PRIVATE_SYNTHETIC_GOAL'}});
  turn('turn-a','completed');
  turn('auto','inProgress');
  await waitFor(async () => (await world.records())[0]?.work.state === 'active');
  const during = (await world.records())[0]; assert.ok(during);
  assert.deepEqual(during.turn,{status:'known',id:'auto'});
  assert.equal(during.generation,before.generation);
  assert.equal(during.outcome.readReceipt, undefined);
  assert.deepEqual(during.attention.items, []);
  frame('server', {method:'item/commandExecution/requestApproval',id: 2,params:{threadId:'thread-a',turnId:'auto'}});
  await waitFor(async () => (await world.records())[0]?.attention.items.length === 1);
  observer.reset();
  turn('auto','failed');
  await waitFor(async () => (await world.records())[0]?.work.state === 'idle');
  const final = (await world.records())[0]; assert.ok(final);
  assert.equal(final.attention.items.length,1);
  assert.equal(final.outcome.notices.length,before.outcome.notices.length+1);
  notice('serverRequest/resolved',{requestId:2});
  await waitFor(async () => (await world.records())[0]?.attention.items.length === 0);
  assert.equal(JSON.stringify(world.logs).includes('PRIVATE_SYNTHETIC_GOAL'),false);
  assert.ok(!states.includes('degraded'));
});
