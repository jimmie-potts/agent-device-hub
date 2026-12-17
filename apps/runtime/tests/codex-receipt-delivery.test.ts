import {CodexReadObserver} from '../src/read-receipts/codex-observer.js';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {join} from 'node:path';
import {errorBody} from '@jimmie-potts/event-contracts/v2';
import {REMOTE_SCHEMA} from '@jimmie-potts/sdk';
import {CodexAttentionPublisher, type Coverage} from '../src/read-receipts/codex-attention-publisher.js';
import type {CodexAttention} from '../src/read-receipts/codex-requests.js';
import {it, stateDir, waitFor} from './support.js';

const fact = (kind: 'attention-approval' | 'attention-resolved'): CodexAttention => ({
  sessionId: 'thread', turn: {status: 'known', id: 'turn'}, observedAtMs: Date.now(), event: {kind, attention: {status: 'known', id: 'first'}},
});

for (const refusal of ['unavailable', 'forbidden', 'uncertain-result'] as const) {
  it(`SDK delivery keeps publication order and identity after ${refusal}`, async context => {
    const messages: string[] = [], states: Coverage[] = [];
    const server = createServer((request, response) => {
      let data = '';
      request.setEncoding('utf8').on('data', chunk => {data += String(chunk);});
      request.on('end', () => {
        messages.push(data);
        if (messages.length === 1) response.writeHead(503).end(JSON.stringify(errorBody(refusal)));
        else response.end(JSON.stringify({schema: REMOTE_SCHEMA, status: 'published'}));
      });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    context.after(() => {server.closeAllConnections(); server.close();});
    const address = server.address(); assert.ok(address !== null && typeof address !== 'string');
    const path = join(await stateDir(context), 'producer.json');
    const source = {provider: 'codex', client: 'local', hostId: 'test', sourceId: 'hooks'};
    await writeFile(path, JSON.stringify({source, token: 'x'.repeat(43), qualified: true, enabled: true,
      endpoint: `http://127.0.0.1:${address.port}/api/monitor/v1/events`}), {mode: 0o600});
    const publisher = new CodexAttentionPublisher(path, state => {states.push(state);});
    context.after(() => {publisher.close();});
    await publisher.enrollment;
    publisher.initialized();
    await waitFor(() => states.includes('observing'));
    publisher.accept(fact('attention-approval'));
    await waitFor(() => messages.length > 0);
    if (refusal === 'unavailable') {
      assert.equal(states.includes('degraded'), false, 'retry remains a single observed publication');
    } else {
      await waitFor(() => states.includes('degraded'));
      const attention = {status: 'known', id: 'fallback'} as const;
      for (const kind of ['attention-approval', 'attention-resolved'] as const) {
        publisher.accept({...fact(kind), event: {kind, attention}});
      }
    }
    publisher.accept(fact('attention-resolved'));
    await waitFor(() => messages.at(-1)?.includes('attention-resolved') === true);
    assert.equal(messages[0]?.includes('attention-approval'), true);

    if (refusal === 'unavailable') {
      await waitFor(() => states.at(-1) === 'published');
      assert.equal(messages.length, 3);
      assert.equal(messages[1], messages[0]);
    } else {
      assert.equal(messages.length, 2);
      assert.equal(messages.some(text => text.includes('fallback')), false);
      assert.equal(states.at(-1), 'degraded');
    }
  });
}

it('a server initialized before enrollment cannot adopt the next hook wait halfway through routing', async context => {
  const path = join(await stateDir(context), 'producer.json');
  const source = {provider: 'codex', client: 'local', hostId: 'test', sourceId: 'hooks'};
  await writeFile(path, JSON.stringify({source, token: 'x'.repeat(43), qualified: true, enabled: true,
    endpoint: 'http://127.0.0.1:1/api/monitor/v1/events'}), {mode: 0o600});
  const states: Coverage[] = [];
  const publisher = new CodexAttentionPublisher(path, state => {states.push(state);});
  context.after(() => {publisher.close();});
  publisher.initialized();
  await publisher.enrollment;
  assert.deepEqual(states, ['degraded']);
});

it('a continuation requires the same feed and stays ahead of later approvals during SDK retry', async context => {
  const messages: string[] = [];
  const server = createServer((request, response) => {
    let data = '';
    request.setEncoding('utf8').on('data', chunk => {data += String(chunk);});
    request.on('end', () => {
      messages.push(data);
      if (messages.length === 1) response.writeHead(503).end(JSON.stringify(errorBody('unavailable')));
      else response.end(JSON.stringify({schema: REMOTE_SCHEMA, status: 'published'}));
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => {server.closeAllConnections(); server.close();});
  const address = server.address(); assert.ok(address !== null && typeof address !== 'string');
  const path = join(await stateDir(context), 'producer.json');
  const source = {provider: 'codex', client: 'local', hostId: 'test', sourceId: 'hooks'} as const;
  await writeFile(path, JSON.stringify({source, token: 'x'.repeat(43), qualified: true, enabled: true,
    endpoint: `http://127.0.0.1:${address.port}/api/monitor/v1/events`}), {mode: 0o600});
  const publisher = new CodexAttentionPublisher(path, () => {});
  context.after(() => publisher.close());
  await publisher.enrollment;
  publisher.initialized();
  const start = {identity: {...source, sessionId: 'thread'}, sessionId: 'thread', turn: {status: 'known', id: 'turn'},
    observedAtMs: Date.now(), event: {kind: 'turn-started', continuation: {generation: 5, previousTurnId: 'before'}}} as const;
  publisher.continueTurn({...start, identity: {...start.identity, hostId: 'elsewhere'},
    event: {...start.event, continuation: {...start.event.continuation, previousTurnId: 'wrong-owner'}}});
  publisher.continueTurn(start);
  publisher.accept(fact('attention-approval'));
  await waitFor(() => messages.at(-1)?.includes('attention-approval') === true);
  assert.equal(messages.length, 3);
  assert.equal(messages[0], messages[1]);
  assert.equal(messages[0]?.includes('lifecycle/2.6'), true);
  assert.equal(messages[0]?.includes('wrong-owner'), false);
});

for (const variant of ['continuation', 'resume']) for (const loss of ['sync', 'coverage', 'closed', 'archive-other'] as const) {
  it(`queued ${variant} starts respect ${loss} scope without losing an admitted approval pair`, async context => {
    const messages: string[] = [];
    let release = () => {};
    const hold = new Promise<void>(resolve => {release = resolve;});
    const server = createServer((request, response) => {
      let data = '';
      request.setEncoding('utf8').on('data', chunk => {data += String(chunk);});
      request.on('end', () => {
        messages.push(data);
        void hold.then(() => {response.end(JSON.stringify({schema: REMOTE_SCHEMA, status: 'published'}));});
      });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    context.after(() => {release(); server.closeAllConnections(); server.close();});
    const address = server.address(); assert.ok(address !== null && typeof address !== 'string');
    const path = join(await stateDir(context), 'producer.json');
    const source = {provider: 'codex', client: 'local', hostId: 'test', sourceId: 'hooks'} as const;
    await writeFile(path, JSON.stringify({source, token: 'x'.repeat(43), qualified: true, enabled: true,
      endpoint: `http://127.0.0.1:${address.port}/api/monitor/v1/events`}), {mode: 0o600});
    const publisher = new CodexAttentionPublisher(path, () => {});
    context.after(() => publisher.close());
    await publisher.enrollment;
    const observer = new CodexReadObserver({
      accept: () => {}, bind: () => ({identity: {...source,sessionId:'other'}, turnId:'before', generation:1, noticeId:'notice'}),
      onReady: () => {publisher.initialized();}, onGap: () => {publisher.gap();},
      bindResume: thread => ({identity: {...source, sessionId: thread}}),
      onContinuationGap: thread => {publisher.discardStarts(thread);},
      onAttention: value => {publisher.accept(value);}, onContinuation: value => {publisher.continueTurn(value);},
    });
    const frame = (side: 'client' | 'server', value: object) => observer.observe(side, Buffer.from(JSON.stringify(value)+'\n'));
    const threadId = 'other';
    const notice = (method: string, params: object) => frame('server', {method, params:{threadId, ...params}});
    const turn = (id: string, status: string) => notice(status === 'inProgress' ? 'turn/started' : 'turn/completed',
      {turn:{id,status,rootTurnId:id,clientTurnId:null}});
    frame('client', {method:'initialize',id:1,params:{clientInfo:{name:'Codex Desktop'}}});
    frame('server', {id:1,result:{}});
    publisher.accept(fact('attention-approval'));
    await waitFor(() => messages.length === 1);
    if (variant === 'resume') {
      frame('client', {id: 2, method: 'thread/resume', params: {threadId}});
      frame('server', {id: 2, result: {thread: {id: threadId, parentThreadId: null, source: 'vscode', status: {type: 'idle'}}}});
      notice('thread/goal/updated', {turnId: null, goal: {threadId, status: 'paused'}});
      frame('client', {id: 3, method: 'thread/goal/set', params: {threadId, status: 'active'}});
      frame('server', {id: 3, result: {goal: {threadId, status: 'active'}}});
      notice('thread/goal/updated', {turnId: null, goal: {threadId, status: 'active'}});
      notice('thread/status/changed', {status: {type: 'active'}});
    } else {
      turn('before','inProgress');
      notice('hook/started',{turnId:'before',run:{eventName:'stop'}});
      notice('thread/goal/updated',{turnId:'before',goal:{threadId,status:'active'}});
      turn('before','completed');
    }
    turn('automatic','inProgress');
    if (loss === 'sync') observer.reset();
    else if (loss === 'coverage') publisher.gap();
    else if (loss === 'closed') notice('thread/closed',{});
    else notice('thread/archived',{threadId:'separate'});
    turn('automatic','failed');
    publisher.accept(fact('attention-resolved'));
    release();
    await waitFor(() => messages.at(-1)?.includes('attention-resolved') === true);
    assert.equal(messages.length,loss === 'archive-other' ? 4 : 2);
    if (loss === 'archive-other') {
      assert.equal(messages[1]?.includes(variant === 'resume' ? 'lifecycle/2.7' : 'lifecycle/2.6'), true);
      assert.equal(messages[1]?.includes('turn-started'), true);
      assert.equal(messages[2]?.includes('turn-ended'), true);
    }
    assert.equal(messages[0]?.includes('attention-approval'), true);
  });
}

for (const loss of ['gap', 'thread', 'unrelated'] as const) {
  it(`a refused automatic start respects ${loss} invalidation before retry and still drains approvals`, async context => {
    const messages: string[] = [];
    const server = createServer((request, response) => {
      let data = '';
      request.setEncoding('utf8').on('data', chunk => {data += String(chunk);});
      request.on('end', () => {
        messages.push(data);
        if (messages.length === 1) response.writeHead(503).end(JSON.stringify(errorBody('unavailable')));
        else response.end(JSON.stringify({schema: REMOTE_SCHEMA, status: 'published'}));
      });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    context.after(() => {server.closeAllConnections(); server.close();});
    const address = server.address(); assert.ok(address !== null && typeof address !== 'string');
    const path = join(await stateDir(context), 'producer.json');
    const source = {provider: 'codex', client: 'local', hostId: 'test', sourceId: 'hooks'} as const;
    await writeFile(path, JSON.stringify({source, token: 'x'.repeat(43), qualified: true, enabled: true,
      endpoint: `http://127.0.0.1:${address.port}/api/monitor/v1/events`}), {mode: 0o600});
    const publisher = new CodexAttentionPublisher(path, coverage => {
      // The second observing report is synchronous, immediately before the retry timer starts.
      if (messages.length !== 1 || coverage !== 'observing') return;
      if (loss === 'gap') publisher.gap();
      else publisher.discardStarts(loss === 'thread' ? 'other' : 'separate');
    });
    context.after(() => publisher.close());
    await publisher.enrollment;
    publisher.initialized();
    publisher.continueTurn({identity: {...source, sessionId: 'other'}, sessionId:'other', turn:{status:'known', id:'auto'},
      observedAtMs: Date.now(), event:{kind:'turn-started', continuation:{generation:2,previousTurnId:'before'}}});
    publisher.accept(fact('attention-approval'));
    publisher.accept(fact('attention-resolved'));
    await waitFor(() => messages.at(-1)?.includes('attention-resolved') === true);
    assert.equal(messages.at(-2)?.includes('attention-approval'),true);
    assert.equal(messages.length,loss === 'unrelated' ? 4 : 3);
    if (loss === 'unrelated') assert.equal(messages[1],messages[0]);
  });
}
