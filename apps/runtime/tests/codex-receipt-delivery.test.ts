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
