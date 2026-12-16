import {writeFile} from 'node:fs/promises';
import {errorBody, RETRYABLE} from '@jimmie-potts/event-contracts/v2';
import {connectRemote} from '@jimmie-potts/sdk';
import {registration} from '@jimmie-potts/blisslights';
import {contextOf, edgeConfig, fixture, it, run, waitFor} from './support.js';

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseCredentials, tokenDigest} from '../src/credentials.js';
import {edgePermissions, principalOf} from '../src/gateway/access.js';

void test('the fixed Sky Lite helper has only the work responder and result publisher', () => {
  const credential = {id: 'test', source: 'bunny/parts/blisslights-mac', digest: 'a'.repeat(64), role: 'blisslights-mac', scopes: []};
  const parse = (fields: object) => parseCredentials({schema: 'edge-credentials/1.0', credentials: [{...credential, ...fields}]});
  const [credentialEntry] = parse({});
  assert.ok(credentialEntry);
  const grant = edgePermissions(principalOf(credentialEntry));
  assert.deepEqual(grant.calls, ['respond', 'publish']);
  assert.deepEqual(grant.keys, ['bunny.cmd.blisslights-work.sky-lite', 'bunny.event.blisslights-result.sky-lite']);
  assert.deepEqual(grant.publishes, ['blisslights-result']);
  for (const change of [{role: undefined}, {scopes: ['read']}, {scopes: ['control']}, {source: 'bunny/parts/other'}, {robotId: 'other'}])
    assert.throws(() => parse(change));
});

it('a loopback writer can answer exactly one Sky Lite work key and report the correlated result', async t => {
  const source = 'bunny/parts/blisslights-mac', token = 'tok_SYNTHETIC2224_projector';
  const credentials = [{id: 'mac', source, scopes: [], digest: tokenDigest(token), role: 'blisslights-mac'}];
  const files = await edgeConfig(t, [], {credentials: JSON.stringify({schema: 'edge-credentials/1.0', credentials})});
  const core = fixture('core'), module = fixture('blisslights');
  const {runtime} = await run(t, {configFile: files.config, modules: [core, module], edge: {schemas: registration.schemas ?? {}}});
  const sdk = contextOf(module).sdk;
  const mac = await connectRemote({url: runtime.url, source, token});
  t.after(() => mac.close());
  const key = 'bunny.cmd.blisslights-work.sky-lite', report = 'bunny.event.blisslights-result.sky-lite';
  const replies: string[] = [];
  await sdk.subscribe<{requestId: string}>(report, message => {
    if (message.source === source) replies.push(message.data.requestId);
  });
  await assert.rejects(mac.subscribe('bunny.state.device.*', () => {}));
  await assert.rejects(mac.respond('bunny.cmd.blisslights-control.sky-lite', () => ({status: 'accepted'})));
  await assert.rejects(mac.publish(report, {kind: 'occurrence', subject: 'sky-lite', type: 'org.bunny.blisslights.result.reported',
    dataschema: 'https://bunny.invalid/events/blisslights-result/2.0',
    data: {requestId: 'invalid', result: {error: {code: 'unavailable', retryable: !RETRYABLE.unavailable}}}}));
  const settings = {red: 0, green: 255, blue: 3, stars: 4, motor: 5, brightness: 6, breathing: 0};
  const reading = {rotation: 'rotating', resumable: false, observedAtMs: 100};
  const reportSettings = (result: object) => mac.publish(report, {kind: 'occurrence', subject: 'sky-lite',
    type: 'org.bunny.blisslights.result.reported', dataschema: 'https://bunny.invalid/events/blisslights-result/2.1',
    data: {requestId: 'settings', result}});
  for (const invalid of [{red: 44}, {...settings, red: -1}, {...settings, stars: 256}, {...settings, motor: 0.5}, {...settings, extra: 0}])
    await assert.rejects(reportSettings({...reading, settings: invalid}));
  await assert.rejects(reportSettings({error: {code: 'unavailable', retryable: !RETRYABLE.unavailable}}));
  await reportSettings({...reading, settings});
  await waitFor(() => replies.length === 1);
  assert.deepEqual(replies.splice(0), ['settings']);
  await mac.respond(key, async command => {
    await mac.publish(report, {kind: 'occurrence', subject: 'sky-lite', type: 'org.bunny.blisslights.result.reported',
      dataschema: 'https://bunny.invalid/events/blisslights-result/2.0',
      data: {requestId: command.data.requestId, result: errorBody('unavailable')}}, {parent: command});
    return {status: 'accepted'};
  });
  const result = await sdk.request(key, {type: 'org.bunny.blisslights.work.requested', subject: 'sky-lite',
    dataschema: 'https://bunny.invalid/events/blisslights-work/2.0', data: {action: 'refresh'}}, {requestId: 'read', timeoutMs: 2000});
  assert.equal(result.status, 'accepted');
  await waitFor(() => replies.length === 1);
  assert.deepEqual(replies, ['read']);
});

it('the Mac edge carries guarded lighting and breathing requests on the existing work key without a browser launcher', async t => {
  const source = 'bunny/parts/blisslights-mac', token = 'tok_SYNTHETIC2235_lighting';
  const credentials = [{id: 'mac', source, scopes: [], digest: tokenDigest(token), role: 'blisslights-mac'}];
  const files = await edgeConfig(t, [], {credentials: JSON.stringify({schema: 'edge-credentials/1.0', credentials})});
  await writeFile(files.config, JSON.stringify({schema: 'runtime-config/1.0', modules: {},
    edge: {credentials: files.credentials, launcher: false}}), {mode: 0o600});
  const module = fixture('blisslights');
  const {runtime} = await run(t, {configFile: files.config, modules: [fixture('core'), module], edge: {schemas: registration.schemas ?? {}}});
  const sdk = contextOf(module).sdk;
  const mac = await connectRemote({url: runtime.url, source, token});
  t.after(() => mac.close());
  const key = 'bunny.cmd.blisslights-work.sky-lite';
  const dataschema = 'https://bunny.invalid/events/blisslights-work/2.1';
  const expected = {red: 43, green: 0, blue: 0, stars: 255, brightness: 2, motor: 30, breathing: 0};
  const lighting = {red: 0, green: 128, blue: 255, stars: 255, brightness: 2};
  const data = {action: 'apply', expected, lighting, observedAtMs: Date.now()};
  const received: unknown[] = [];
  await mac.respond(key, command => {
    received.push({dataschema: command.dataschema, data: command.data});
    return {status: 'accepted'};
  });
  const answer = await sdk.request(key, {type: 'org.bunny.blisslights.work.requested', subject: 'sky-lite',
    dataschema, data}, {requestId: 'lighting', timeoutMs: 2000});
  assert.equal(answer.status, 'accepted');
  const schema = 'https://bunny.invalid/events/blisslights-work/2.2';
  const effect = {action: 'set-breathing', expected, observedAtMs: Date.now(), enabled: true};
  const send = (fields: object) => sdk.request(key, {type: 'org.bunny.blisslights.work.requested', subject: 'sky-lite',
    dataschema: schema, data: fields}, {requestId: 'breathe', timeoutMs: 2000});
  assert.equal((await send(effect)).status, 'accepted');
  const levelSchema = 'https://bunny.invalid/events/blisslights-work/2.3';
  const motor = {action: 'set-motor', expected, observedAtMs: Date.now(), motor: 161};
  const set = await sdk.request(key, {type: 'org.bunny.blisslights.work.requested', subject: 'sky-lite',
    dataschema: levelSchema, data: motor}, {requestId: 'level', timeoutMs: 2000});
  assert.equal(set.status, 'accepted');
  assert.deepEqual(received, [{dataschema, data: {...data, requestId: 'lighting'}},
    {dataschema: schema, data: {...effect, requestId: 'breathe'}},
    {dataschema: levelSchema, data: {...motor, requestId: 'level'}}]);
});
