import assert from 'node:assert/strict';
import {errorBody} from '@jimmie-potts/event-contracts/v2';
import type {InboxItem, Session30Record} from '@jimmie-potts/event-contracts/v2/families';
import {observation, SESSION_ID, turnEnded, turnStarted} from './fixtures/agents.js';
import type {BunnyModule, Sdk} from '@jimmie-potts/sdk';
import {createCoreModule, type CoreHandle, type Runtime} from '../src/index.js';
import {openModuleDatabase} from '../src/state.js';
import {Redactions} from '../src/log.js';
import {deviceRecord, deviceState} from './fixtures/device.js';
import {Gadget, gadgetSchemas, setGadget} from './fixtures/gadget.js';
import {contextOf, edgeConfig, fixture, flush, it, manualClock, run, stateDir, waitFor} from './support.js';
const operator = {source: 'bunny/parts/operator', token: 'synthetic-inbox-control', scopes: ['read', 'control'] as const};
const reader = {source: 'bunny/parts/reader', token: 'synthetic-inbox-read', scopes: ['read'] as const};
const ingest = {source: 'bunny/parts/ingest', token: 'synthetic-inbox-ingest', scopes: ['ingest'] as const};

async function gatewayReader(runtime: Runtime) {
  const call = async (path: string, token: string, body?: object, headers: Record<string, string> = {}) => {
    const response = await fetch(new URL(path, runtime.url), {method: body === undefined ? 'GET' : 'POST',
      headers: {authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers}, ...(body === undefined ? {} : {body: JSON.stringify(body)})});
    const text = await response.text(); return {status: response.status, headers: response.headers, body: text === '' ? {} : JSON.parse(text) as Record<string, unknown>};
  };
  const accept = {accept: 'application/json, text/event-stream'};
  const init = await call('/mcp', operator.token, {jsonrpc: '2.0', id: 1, method: 'initialize', params: {
    protocolVersion: '2025-11-25', capabilities: {}, clientInfo: {name: 'inbox-test', version: '1.0.0'},
  }}, accept);
  assert.equal(init.status, 200);
  const mcpHeaders = {...accept, 'mcp-session-id': init.headers.get('mcp-session-id') ?? '', 'mcp-protocol-version': '2025-11-25'};
  await call('/mcp', operator.token, {jsonrpc: '2.0', method: 'notifications/initialized'}, mcpHeaders);
  const tool = async (name: string, args: object) => (await call('/mcp', operator.token, {jsonrpc: '2.0', id: 2, method: 'tools/call', params: {name, arguments: args}}, mcpHeaders)).body.result as {isError: boolean; structuredContent: {data: {result: {items?: unknown[]; rows?: unknown[]}}}};
  return {call, tool, mcpHeaders};
}

it('gateway and MCP readers see the whole inbox/history; handling needs control and records its actor', async context => {
  let handle: CoreHandle | undefined;
  const core = createCoreModule({parts: [{open: database => {
    database.exec(`WITH RECURSIVE n(i) AS (VALUES (1) UNION ALL SELECT i+1 FROM n WHERE i<205)
      INSERT INTO core_history (at_ms, revision, kind, source, type, subject, record)
      SELECT 1000-i, 1, 'occurrence', 'bunny/parts/paging', 'synthetic.event', 'demo', '{}' FROM n`);
  }, start: given => { handle = given; return Promise.resolve(); }}]});
  const gadget = new Gadget(), files = await edgeConfig(context, [operator, reader, ingest], {mcp: true});
  const publisher = fixture('synthetic-history-device');
  const clock = manualClock(1_800_000_000_000), redactions = new Redactions();
  let historyAnswer: object | undefined;
  const tools = core.manifest.tools?.map(tool => tool.name === 'history' ? {...tool, read: (args: Parameters<typeof tool.read>[0]) => historyAnswer ?? tool.read(args)} : tool) ?? [];
  const coreWithFixture = {...core, manifest: {...core.manifest, tools}};
  const genericReader: BunnyModule = {...fixture('synthetic-history-reader'), manifest: {name: 'synthetic-history-reader', apiVersion: '1.2', tools: [{
    name: 'history', description: 'Read a synthetic fixture.', input: {type: 'object', additionalProperties: false},
    output: {type: 'object'}, read: () => ({open: []}),
  }]}};
  const {runtime} = await run(context, {modules: [coreWithFixture, gadget.module(), publisher, genericReader],
    configFile: files.config, edge: {schemas: gadgetSchemas}, clock, scheduler: clock.scheduler, redactions});
  const {call, tool, mcpHeaders} = await gatewayReader(runtime);
  gadget.script({reply: 'unavailable'}, {reply: 'expired'});
  for (const id of ['first', 'second']) await core.actions.dispatch({...setGadget(21, id), requestedBy: operator.source, requestId: id});
  const items = async () => ((await call('/api/v2/families/inbox-item', reader.token)).body.records as {id: string; revision: number}[]);
  assert.equal((await items()).length, 2);
  assert.equal((await call('/api/v2/history', ingest.token)).status, 403);
  assert.equal((await call('/api/v2/history', 'unknown')).status, 401);
  for (const query of ['?kind=unknown', '?fromAtMs=-1', '?fromAtMs=5&toAtMs=2', '?kind=operation&kind=outcome', '?session=', '?other=value', '?limit=0', '?limit=-1', '?limit=1.5', '?limit=501', '?limit=word', '?limit=', '?limit=1&limit=2'])
    assert.equal((await call(`/api/v2/history${query}`, reader.token)).status, 400, query);
  const history = (await call('/api/v2/history?kind=operation&source=bunny%2Fparts%2Foperator', reader.token)).body.rows as {kind: string; source: string}[];
  assert.equal(history.length, 4); assert.ok(history.every(row => row.kind === 'operation' && row.source === operator.source));
  for (const limit of [1, 200, 500]) {
    const bounded = await call(`/api/v2/history?kind=operation&source=bunny%2Fparts%2Foperator&limit=${limit}`, reader.token);
    assert.equal(bounded.status, 200);
    assert.deepEqual(bounded.body.rows, history.slice(-limit));
  }
  assert.equal((await call('/api/v2/history?limit=1', ingest.token)).status, 403);
  assert.equal((await call('/api/v2/history?limit=1', 'unknown')).status, 401);
  assert.equal(gadget.commands.length, 2, 'reads issue no device command');
  const item = (await items())[0]; assert.ok(item);
  const action = {target: item.id, data: {action: 'dismiss', expectedRevision: item.revision}, requestId: 'http-handle'};
  assert.equal((await call('/api/v2/commands/inbox-handle', reader.token, action)).status, 403);
  assert.equal((await call('/api/v2/commands/inbox-handle', operator.token, {...action, data: {...action.data, actor: 'forged'}})).status, 400);
  assert.equal((await tool('core_inbox', {})).structuredContent.data.result.items?.length, 2);
  const operationPage = (await tool('core_history', {kind: 'operation'})).structuredContent.data.result;
  assert.deepEqual(operationPage, {rows: history});

  const source = 'bunny/parts/paging';
  const page = async (suffix = '') => (await call('/api/v2/history?source=' + source + suffix, reader.token)).body.rows as {seq: number}[];
  const latest = await page();
  assert.equal(latest.length, 200);
  assert.deepEqual((await tool('core_history', {source})).structuredContent.data.result.rows, latest);
  const beforeSeq = latest[0]?.seq;
  assert.ok(beforeSeq !== undefined);
  const older = await page('&beforeSeq=' + String(beforeSeq));
  assert.equal(older.length, 5);
  assert.deepEqual((await tool('core_history', {source, beforeSeq})).structuredContent.data.result.rows, older);
  assert.deepEqual([...older, ...latest], await page('&limit=500'));
  for (const value of [0, -1, 0.5, Number.MAX_SAFE_INTEGER + 1, 'bad']) {
    assert.equal((await call('/api/v2/history?beforeSeq=' + String(value), reader.token)).status, 400);
    assert.match(JSON.stringify(await tool('core_history', {beforeSeq: value})), /invalid-request/);
  }
  assert.equal((await call('/api/v2/history?beforeSeq=1&beforeSeq=2', reader.token)).status, 400);
  const {sdk} = contextOf(publisher);
  const device = deviceRecord('synthetic-lamp', 1, 'wemo', 'available');
  const filter = {kind: 'change', source: sdk.source, limit: 1};
  const historyPath = `/api/v2/history?${new URLSearchParams({...filter, limit: String(filter.limit)})}`;
  const openingAt = clock.now();
  await sdk.publish('bunny.state.device.synthetic-lamp', {kind: 'state', ...deviceState(device)});
  await flush();
  await flush();
  const opening = await call(historyPath, reader.token);
  assert.deepEqual(Object.keys(opening.body), ['schema', 'rows']);
  assert.ok(Array.isArray(opening.body.rows));
  assert.equal(opening.body.rows.length, 1, 'the opening row commits before the clock advances');
  clock.advance(5000);
  await sdk.publish('bunny.state.device.synthetic-lamp', {kind: 'state', ...deviceState({...device, revision: 2})});
  await flush();
  await flush();
  const http = await call(historyPath, reader.token);
  assert.equal(http.status, 200);
  assert.ok(Array.isArray(http.body.rows));
  assert.equal(http.body.rows.length, 1);
  assert.deepEqual(http.body.open, [{source: sdk.source, family: 'device', id: device.id, revision: 1,
    sinceAtMs: openingAt, lastConfirmedAtMs: clock.now(), confirmations: 2}]);
  const mcp = await tool('core_history', filter);
  assert.equal(mcp.isError, false);
  assert.deepEqual(mcp.structuredContent.data.result, {rows: http.body.rows, open: http.body.open});
  const listed = (await call('/mcp', operator.token, {jsonrpc: '2.0', id: 3, method: 'tools/list'}, mcpHeaders)).body.result as
    {tools: {name: string; inputSchema: {properties: Record<string, unknown>}; outputSchema?: {additionalProperties?: unknown; properties?: Record<string, unknown>}}[]};
  assert.deepEqual(listed.tools.find(item => item.name === 'core_history')?.inputSchema.properties.limit, {type: 'integer', minimum: 1, maximum: 500});
  assert.ok(listed.tools.some(item => item.name === 'core_device_power_history'));
  const typed = await tool('core_device_power_history', {source: 'bunny/modules/wemo', target: device.id, fromAtMs: openingAt, toAtMs: clock.now()});
  assert.equal(typed.isError, false);
  assert.match(JSON.stringify(typed), /device-history\/1\.0/);

  // The MCP package embeds the gateway's closed `{result}|{error}` schema as `data`.
  const published = listed.tools.find(item => item.name === 'core_history')?.outputSchema?.properties?.data as {additionalProperties?: unknown; properties?: Record<string, unknown>} | undefined;
  assert.equal(published?.additionalProperties, false);
  assert.deepEqual(published?.properties?.result, {type: 'object', additionalProperties: false, required: ['rows'], properties: {rows: {type: 'array'}, open: {type: 'array'}}, $id: 'urn:bunny:tool:core:history:output'});
  for (const limit of [1, 200, 500]) assert.deepEqual((await tool('core_history', {kind: 'operation', source: operator.source, limit})).structuredContent.data.result.rows, history.slice(-limit));
  for (const limit of [0, -1, 1.5, 501, '200', null, true]) {
    const refused = await tool('core_history', {limit});
    assert.equal(refused.isError, true, String(limit));
    assert.match(JSON.stringify(refused), /invalid-request/);
  }
  assert.equal(gadget.commands.length, 2, 'bounded HTTP and MCP reads issue no device command');
  assert.equal((await tool('core_handle_inbox', {id: item.id, expectedRevision: item.revision, action: 'dismiss'})).isError, false);
  await waitFor(async () => (await items()).length === 1);
  assert.equal((await call('/api/v2/commands/inbox-handle', operator.token, action)).status, 409);
  assert.ok(handle);
  assert.equal((await tool('core_inbox', {})).structuredContent.data.result.items?.length, 1, 'MCP observes shared handling');

  const internal = async (name: string, args: object, detail: string) => {
    const refused = await tool(name, args);
    assert.equal(refused.isError, true);
    assert.match(JSON.stringify(refused.structuredContent), /"code":"internal"/);
    assert.match(JSON.stringify(refused.structuredContent), new RegExp(detail));
  };
  redactions.add('open');
  const cleanHttp = await call(historyPath, reader.token);
  assert.equal(cleanHttp.status, 200);
  assert.deepEqual(cleanHttp.body, http.body);
  const cleanMcp = await tool('core_history', filter);
  assert.equal(cleanMcp.isError, false, 'the new fixed result key cannot cause a clean history page to be refused');
  assert.deepEqual(cleanMcp.structuredContent.data.result, {rows: http.body.rows, open: http.body.open});
  assert.deepEqual((await tool('core_history', {kind: 'operation'})).structuredContent.data.result, {rows: (await call('/api/v2/history?kind=operation', reader.token)).body.rows});
  await internal('synthetic-history-reader_history', {}, 'holds a secret');

  historyAnswer = {rows: [], open: undefined};
  const nonJson = await tool('core_history', filter);
  assert.equal(nonJson.isError, true);
  assert.deepEqual(nonJson.structuredContent, {kind: 'gateway-error', code: 'transport-failure', priorEffects: 'none', retry: 'never-automatically'},
    'an explicit undefined value remains a non-JSON result and is refused by MCP');
  historyAnswer = {rows: [], open: 'malformed'};
  await internal('core_history', filter, 'holds a secret');
  historyAnswer = errorBody('unavailable', {detail: 'synthetic open refusal'});
  await internal('core_history', filter, 'holds a secret');
  historyAnswer = undefined;

  const spanSecret = String(clock.now());
  assert.ok(!JSON.stringify(http.body.rows).includes(spanSecret));
  redactions.add(spanSecret);
  await internal('core_history', filter, 'holds a secret');
  assert.equal((await call(historyPath, reader.token)).status, 500);
  redactions.add('rows');
  await internal('core_history', {kind: 'operation'}, 'holds a secret');

});


it('authenticated HTTP inbox handling continues its trace through removal and explicit resend', async context => {
  let handle: CoreHandle | undefined;
  const core = createCoreModule({parts: [{start: given => { handle = given; return Promise.resolve(); }}]});
  const gadget = new Gadget(), files = await edgeConfig(context, [operator]);
  const lines: string[] = [];
  const {runtime} = await run(context, {modules: [core, gadget.module()], configFile: files.config, edge: {schemas: gadgetSchemas}, spans: line => { lines.push(line); }});
  assert.ok(handle);
  const removals: {subject: string; traceparent: string}[] = [];
  const subscription = await handle.sdk.subscribe('bunny.state.inbox-item.*', message => {
    if (message.kind === 'removal') removals.push(message);
  });
  context.after(() => subscription.close());
  const items = async () => {
    const response = await fetch(new URL('/api/v2/families/inbox-item', runtime.url), {headers: {authorization: `Bearer ${operator.token}`}});
    return (await response.json() as {records: {id: string; revision: number}[]}).records;
  };
  for (const [index, action] of ['dismiss', 'send-again'].entries()) {
    gadget.script({reply: 'unavailable'});
    await core.actions.dispatch({...setGadget(42), requestedBy: operator.source, requestId: `trace-original-${index}`});
    await waitFor(async () => (await items()).length === 1);
    const item = (await items())[0]; assert.ok(item);
    const traceId = index === 0 ? '0af7651916cd43dd8448eb211c80319c' : '11111111111111111111111111111111';
    const parentSpanId = 'b7ad6b7169203331';
    const response = await fetch(new URL('/api/v2/commands/inbox-handle', runtime.url), {
      method: 'POST', headers: {authorization: `Bearer ${operator.token}`, 'content-type': 'application/json', traceparent: `00-${traceId}-${parentSpanId}-01`},
      body: JSON.stringify({target: item.id, requestId: `trace-handle-${index}`, data: {action, expectedRevision: item.revision}}),
    });
    assert.equal(response.status, 200); await response.json();
    await waitFor(() => removals.some(message => message.subject === item.id));
    assert.equal(removals.find(message => message.subject === item.id)?.traceparent.slice(3, 35), traceId, 'shared removal continues the authenticated HTTP trace');
    if (action === 'send-again') {
      await waitFor(() => gadget.commands.length === 3);
      const resent = gadget.commands[2]; assert.ok(resent);
      assert.equal(resent.traceparent.slice(3, 35), traceId, 'fresh device command remains in the handling trace');
      assert.equal(handle.operation(resent.data.requestId)?.traceparent.slice(3, 35), traceId, 'new tracked operation retains that context');
    }
  }
  await runtime.stop();
  for (const traceId of ['0af7651916cd43dd8448eb211c80319c', '11111111111111111111111111111111']) {
    const spans = lines.flatMap(line => (JSON.parse(line) as {resourceSpans: {scopeSpans: {spans: {name: string; traceId: string; spanId: string; parentSpanId?: string; kind: number}[]}[]}[]}).resourceSpans.flatMap(group => group.scopeSpans.flatMap(scope => scope.spans)));
    const server = spans.find(span => span.traceId === traceId && span.kind === 2 && span.name === 'bunny.command.request' && span.parentSpanId === 'b7ad6b7169203331');
    assert.ok(server, 'the authenticated handling HTTP server span is recorded');
    assert.equal(server.parentSpanId, 'b7ad6b7169203331');
    assert.ok(spans.some(span => span.traceId === traceId && span.kind === 3 && span.name === 'bunny.command.request' && span.parentSpanId === server.spanId), 'the SDK request is a child of the HTTP server span');
  }
});

it('HTTP send-again accepts committed handling when the fresh device command refuses', async context => {
  let handle: CoreHandle | undefined;
  const core = createCoreModule({parts: [{start: given => { handle = given; return Promise.resolve(); }}]});
  const gadget = new Gadget(), files = await edgeConfig(context, [operator]);
  const {runtime} = await run(context, {modules: [core, gadget.module()], configFile: files.config, edge: {schemas: gadgetSchemas}});
  assert.ok(handle);
  const items = async () => {
    const response = await fetch(new URL('/api/v2/families/inbox-item', runtime.url), {headers: {authorization: `Bearer ${operator.token}`}});
    return (await response.json() as {records: {id: string; revision: number; item: {requestId: string; result: string}}[]}).records;
  };
  gadget.script({reply: 'unavailable'}, {reply: 'unavailable'});
  await core.actions.dispatch({...setGadget(37), requestedBy: operator.source, requestId: 'refused-original'});
  await waitFor(async () => (await items()).length === 1);
  const original = (await items())[0]; assert.ok(original);
  const response = await fetch(new URL('/api/v2/commands/inbox-handle', runtime.url), {
    method: 'POST', headers: {authorization: `Bearer ${operator.token}`, 'content-type': 'application/json'},
    body: JSON.stringify({target: original.id, requestId: 'refused-resend-handle', data: {action: 'send-again', expectedRevision: original.revision}}),
  });
  assert.equal(response.status, 200, 'handling committed even though the new device command refused');
  assert.equal((await response.json() as {status: string}).status, 'accepted');
  assert.equal(gadget.commands.length, 2, 'only one explicit new command was sent');
  const resent = gadget.commands[1]; assert.ok(resent);
  assert.notEqual(resent.data.requestId, 'refused-original');
  assert.equal(resent.data.level, 37, 'resend keeps the saved command data');
  assert.equal(handle.operation(resent.data.requestId)?.result, 'failed', 'device refusal stays on the fresh operation');
  assert.equal(handle.operation(resent.data.requestId)?.error?.code, 'unavailable');
  await waitFor(async () => (await items()).some(item => item.item.requestId === resent.data.requestId));
  const current = await items();
  assert.equal(current.length, 1);
  assert.equal(current[0]?.item.result, 'failed');
  assert.ok(current.every(item => item.id !== original.id), 'the handled original is removed');
});

it('retained inbox and notice stay unavailable until the whole store opens, then recover without a resend', async context => {
  const dir = await stateDir(context);
  const clock = manualClock(1_800_000_000_000);
  const files = await edgeConfig(context, [operator, reader], {mcp: true});
  const options = {clock, scheduler: clock.scheduler, stateDir: dir, configFile: files.config, edge: {schemas: gadgetSchemas}};
  const gadget = new Gadget(), hook = fixture('hook'), first = createCoreModule();
  const seed = await run(context, {...options, modules: [first, gadget.module(), hook]});
  const source = contextOf(hook).sdk;
  const notices = async (sdk: Sdk) => {
    const sync = await sdk.sync<Session30Record>(['session'], () => {}, {timeoutMs: 2000});
    assert.equal(sync.status, 'synced');
    if (sync.status !== 'synced') throw new Error('session unavailable');
    try {return sync.copy.states().find(state => state.subject === SESSION_ID)?.data.outcome.notices;}
    finally {await sync.copy.close();}
  };
  for (const event of [turnStarted, turnEnded]) {
    clock.advance(10);
    const {key, draft} = observation(event, clock.now());
    await source.publish(key, draft);
  }
  await waitFor(async () => (await notices(source))?.length === 1);
  const notice = (await notices(source))?.[0]; assert.ok(notice);
  gadget.script({reply: 'unavailable'});
  await first.actions.dispatch({...setGadget(21), requestedBy: operator.source, requestId: 'kept-request'});
  const before = await gatewayReader(seed.runtime);
  const items = (await before.tool('core_inbox', {})).structuredContent.data.result.items as InboxItem[];
  assert.equal(items.length, 1);
  const item = items[0]; assert.ok(item);
  await seed.runtime.stop();

  // The inbox part has prepared statements, but the store has not finished loading.
  let full = true, attempts = 0;
  const core = createCoreModule({parts: [{open: () => {
    attempts++;
    if (full) throw Object.assign(new Error('synthetic full disk'), {code: 'ENOSPC'});
  }}]});
  const pixoo = fixture('pixoo'), other = fixture('other');
  const second = await run(context, {...options, modules: [core, gadget.module(), pixoo, other]});
  const {call, tool} = await gatewayReader(second.runtime);
  const consumer = contextOf(pixoo).sdk;
  const ack = async (sdk: Sdk) => {
    const reply = await sdk.request(`bunny.cmd.notice-acknowledge.${SESSION_ID}`, {
      type: 'org.bunny.notice.acknowledge.requested', subject: SESSION_ID, dataschema: 'https://bunny.invalid/events/notice-acknowledge/2.0',
      data: {consumerId: 'pixoo', noticeId: notice.id},
    }, {timeoutMs: 2000});
    return reply.status === 'accepted' ? reply.status : reply.error.error.code;
  };
  const handle = async (action: 'dismiss' | 'send-again') => {
    const reply = await consumer.request(`bunny.cmd.inbox-handle.${item.id}`, {
      type: 'org.bunny.inbox.handle.requested', subject: item.id, dataschema: 'https://bunny.invalid/events/inbox-handle/2.0',
      data: {expectedRevision: item.revision, action},
    }, {timeoutMs: 2000});
    return reply.status === 'accepted' ? reply.status : reply.error.error.code;
  };
  assert.equal(await ack(contextOf(other).sdk), 'forbidden');
  full = false;
  clock.advance(1000);
  const inbox = await tool('core_inbox', {});
  assert.deepEqual([inbox.isError, await ack(consumer), await handle('dismiss'), await handle('send-again')],
    [true, 'unavailable', 'unavailable', 'unavailable']);
  assert.match(JSON.stringify(inbox.structuredContent), /"code":"unavailable"/);
  const history = await tool('core_history', {});
  assert.equal(history.isError, true);
  assert.match(JSON.stringify(history.structuredContent), /"code":"unavailable"/);
  // Send again checks the saved device command via an inbox sync on a fresh gateway.
  const data = {expectedRevision: item.revision, action: 'send-again'};
  const resend = await tool('core_handle_inbox', {id: item.id, ...data});
  const generic = await tool('core_send_command', {family: 'inbox-handle', target: item.id, data});
  const family = await call('/api/v2/families/inbox-item', reader.token);
  assert.deepEqual({refused: resend.isError, status: family.status, attempts, commands: gadget.commands.length},
    {refused: true, status: 503, attempts: 1, commands: 1}, 'inbox sync and handling do not reopen storage or send');
  for (const answer of [resend, generic]) {
    assert.equal(answer.isError, true);
    assert.match(JSON.stringify(answer.structuredContent), /"code":"unavailable"/);
  }
  assert.equal((family.body.error as {code: string}).code, 'unavailable');

  const combined = await consumer.sync(['session', 'inbox-item'], () => {}, {timeoutMs: 2000});
  assert.equal(combined.status, 'synced', 'a session sync can still recover storage with the inbox included');
  try {
    assert.equal(attempts, 2, 'sync retries after backoff');
    assert.deepEqual(combined.copy.get({family: 'inbox-item', id: item.id})?.data, item);
  } finally {await combined.copy.close();}
  assert.deepEqual((await notices(consumer))?.[0], notice);
  const recovered = await call('/api/v2/families/inbox-item', reader.token);
  assert.equal(recovered.status, 200);
  assert.deepEqual(recovered.body.records, items);
  assert.deepEqual((await tool('core_inbox', {})).structuredContent.data.result.items, items);
  assert.equal(await ack(consumer), 'accepted');
  assert.deepEqual((await notices(consumer))?.[0]?.acknowledgedBy, ['pixoo']);
  assert.equal(await handle('dismiss'), 'accepted');
  assert.deepEqual((await tool('core_inbox', {})).structuredContent.data.result.items, []);
  assert.equal(gadget.commands.length, 1, 'no command is replayed by recovery');
});

it('a reader cannot use HTTP or MCP to prepare a stopped prior store', async context => {
  const dir = await stateDir(context);
  const files = await edgeConfig(context, [operator, reader], {mcp: true});
  const seed = await run(context, {modules: [createCoreModule()], stateDir: dir});
  await seed.runtime.stop();
  const db = openModuleDatabase(dir, 'core');
  try {
    db.exec(`DROP INDEX core_history_subject;
      INSERT INTO core_history(at_ms, revision, kind, source, type, subject, record)
      VALUES (1, 1, 'occurrence', 'bunny/test', 'synthetic', 'demo', '{}')`);
  } finally {db.close();}
  const {runtime} = await run(context, {stateDir: dir, modules: [createCoreModule()], onCoreFailure: () => {},
    edge: {schemas: gadgetSchemas}, configFile: files.config, lagCheck: {limitMs: 10_000}});
  assert.equal(runtime.health().lagCheck.status, 'active');
  assert.equal(runtime.health().modules[0]?.state, 'refused');
  const {call, mcpHeaders} = await gatewayReader(runtime);
  const page = await call('/api/v2/history', reader.token);
  assert.equal(page.status, 503);
  const tool = await call('/mcp', operator.token, {jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: {name: 'core_history', arguments: {}}}, mcpHeaders);
  assert.match(JSON.stringify(tool.body), /unavailable|not-found|Unknown tool/i);
  await runtime.stop();
  const check = openModuleDatabase(dir, 'core');
  try {
    assert.equal(check.prepare("SELECT 1 FROM sqlite_schema WHERE name='core_history_subject'").get(), undefined);
    assert.equal(check.prepare('SELECT origin_seq FROM core_history WHERE source=?').get('bunny/test')?.origin_seq, null);
  } finally {check.close();}
});
