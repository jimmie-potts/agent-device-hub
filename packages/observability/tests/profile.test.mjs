// Profile 1.2 (Hub #903) registers the B.U.N.N.Y. runtime: its service, its two scopes, its events and attributes.
// Profile 1.3 (Hub #949) adds the runtime's decision records, the outbox's and a device's records, and two span names.
// Profile 1.4 (Hub #835) adds the gateway's route and method to the edge's refusal records, and the credentials reload.
// Profile 1.5 (Hub #976) adds a store's costly saves: the state block's size and one save's time.
// Profile 1.6 (Hub #499) adds assistant execution. Profile 1.7 (Hub #777) adds filtered private exception fields to the
// runtime's own scopes, and admits the runtime's telemetry-loss summary under bunny.runtime.
// Each profile's additions are closed to the earlier profiles, and producers still default to profile 1.1.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {ARTIFACT_VERSION, MAX_RECORD_BYTES, toOtlp, parseRecord, EXCEPTION_ATTRIBUTES, SCHEMA_VERSION, catalog, createRecord, projectRecord, validateRecord} from '../dist/index.js';
import {createPinoEmitter} from '../dist/node.js';
import {record as hub} from './sample.mjs';

const schema = JSON.parse(readFileSync(new URL('../src/record.schema.json', import.meta.url), 'utf8'));
const properties = schema.properties;
const versions = catalog.schema_versions;
const runtimeResource = {...hub.resource, 'service.name': 'runtime', 'service.version': '0.1.0'};
const runtime = {...hub, schema_version: '1.2', event_name: 'runtime.started', body: 'Runtime started',
  resource: runtimeResource, scope: {name: 'bunny.runtime', version: '1.0.0'}};
const module = {...hub, schema_version: '1.2', event_name: 'command.completed', body: 'Command completed',
  resource: runtimeResource, scope: {name: 'bunny.module', version: '1.0.0'},
  attributes: {'bunny.provenance': 'source', 'bunny.module': 'lamp', 'bunny.outcome': 'succeeded'}};
/**
 * Profile 1.0's vocabulary, pinned here: each later profile is the one before plus its `additions`, so a name the catalog
 * registers without listing it as an addition fails this test instead of silently joining every profile.
 */
const PROFILE_1_0 = {
  services: ['hub', 'hub-dashboard', 'local-controllers', 'tidbyt', 'lifx', 'pixoo', 'pixoo-web', 'pixoo-media-worker', 'nanoleaf-controller',
    'nanoleaf-worker', 'nanoleaf-wall', 'nanoleaf-wall-ui', 'nanoleaf-mcp', 'bunny-tool'],
  scopes: ['bunny.host', 'bunny.http', 'bunny.mcp', 'bunny.state', 'bunny.provider', 'bunny.controller', 'bunny.queue', 'bunny.status', 'bunny.feed',
    'bunny.automation', 'bunny.playback', 'bunny.media', 'bunny.storage', 'bunny.browser', 'bunny.helper', 'bunny.verification', 'bunny.telemetry'],
  events: ['process.started', 'process.stopped', 'process.failed', 'command.admitted', 'command.rejected', 'command.queued', 'command.executing',
    'command.completed', 'command.cancelled', 'lifecycle.observed', 'feed.changed', 'operation.completed', 'operation.failed', 'telemetry.dropped'],
  attributes: ['bunny.controller.id', 'bunny.device.id', 'bunny.source.id', 'bunny.request.id', 'bunny.ticket.epoch', 'bunny.operation.id',
    'bunny.task.epoch', 'bunny.effect.epoch', 'bunny.clock.epoch', 'bunny.ticket.sequence', 'bunny.state.revision', 'bunny.source.revision',
    'bunny.generation', 'bunny.telemetry.dropped_count', 'bunny.telemetry.failure_count', 'bunny.duration_ms', 'bunny.queue.wait_ms',
    'bunny.execution.duration_ms', 'bunny.operation', 'bunny.outcome', 'bunny.reason', 'bunny.provenance', 'bunny.observed.service',
    'bunny.write.possible', 'bunny.build.revision'],
  span_names: ['bunny.command.request', 'bunny.command.queue', 'bunny.command.execute', 'bunny.lifecycle.observe', 'bunny.feed.read',
    'bunny.process.start', 'bunny.helper.run'],
};
const KINDS = ['services', 'scopes', 'events', 'attributes', 'span_names'];
/** Each profile's vocabulary: profile 1.0's, then each later profile's additions on top of the one before. */
function profiles() {
  const result = {'1.0': PROFILE_1_0};
  for (const [index, version] of versions.entries()) {
    if (index === 0) continue;
    const previous = result[versions[index - 1]], addition = catalog.additions[version] ?? {};
    result[version] = Object.fromEntries(KINDS.map(kind => [kind, [...previous[kind], ...(addition[kind] ?? [])]]));
  }
  return result;
}
/** A valid value for each attribute that a profile after 1.0 adds. Adding an attribute needs an example here. */
const examples = {
  'bunny.queue.depth': 2,
  'bunny.module': 'lamp',
  'bunny.participant': 'bunny/modules/lamp',
  'bunny.pattern': 'bunny.event.*.*',
  'bunny.code': 'internal',
  'bunny.phase': 'handler',
  'bunny.module_count': 2,
  'bunny.timeout_ms': 5000,
  'bunny.exit_code': 1,
  'bunny.lag.duration_ms': 10250,
  'bunny.lag.limit_ms': 10000,
  'bunny.delivery.dropped_count': 3,
  'bunny.message.id': '6f1c2d4e-8a9b-4c3d-9e2f-0a1b2c3d4e5f',
  'bunny.message.kind': 'outcome',
  'bunny.outbox.republished_count': 3,
  'bunny.simulate': true,
  'bunny.edge': true,
  'bunny.grant_count': 1,
  'bunny.route': 'stream',
  'server.port': 41000,
  'error.type': 'RuntimeError',
  'error.code': 'state-dir-relative',
  'bunny.routing.key': 'bunny.cmd.lamp.lamp-1',
  'bunny.outbox.waiting_count': 3,
  'bunny.attempt_count': 12,
  'http.route': '/api/v2/families/{family}',
  'http.request.method': 'GET',
  'bunny.state.bytes': 8_388_609,
  'bunny.save.duration_ms': 150,
  'bunny.assistant.task_id': 'task-test',
  'bunny.assistant.run_id': 'run-test',
  'bunny.assistant.effect_id': 'task-test-step-0',
  'exception.message': 'Cannot read properties of undefined (reading \'power\')',
  'exception.stacktrace': 'TypeError: Cannot read properties of undefined (reading \'power\')\n    at apply (/opt/bunny/modules/lifx/dist/src/module.js:496:21)',
  'bunny.exception.redacted_count': 1,
  'bunny.exception.truncated': false,
  'bunny.history.family': 'device',
  'bunny.history.entity_id': 'fixture-plug',
  'bunny.history.row_count': 121,
  'bunny.history.row_threshold': 120,
  'bunny.nanoleaf.read.source': 'music-session',
  'bunny.nanoleaf.read.end': 'link-deadline',
  'bunny.nanoleaf.probe.sample_count': 1,
  'bunny.nanoleaf.probe.pending_ms': 300,
  'bunny.nanoleaf.failure.http_error_count': 1,
  'bunny.nanoleaf.failure.transport_deadline_count': 1,
  'bunny.nanoleaf.failure.transport_rejection_count': 1,
  'bunny.nanoleaf.failure.link_deadline_count': 1,
  'bunny.nanoleaf.failure.probe_max_observed_ms': 25,
  'bunny.nanoleaf.failure.probe_max_pending_ms': 1075,
  'bunny.history.hour_start_at_ms': 1_790_856_000_000,
};
/** Profile 1.7's exception fields travel together, under the runtime's scopes: a module failure record carries them all. */
const EXCEPTION = Object.fromEntries(EXCEPTION_ATTRIBUTES.map(name => [name, examples[name]]));
const failed = {...runtime, schema_version: '1.7', event_name: 'runtime.module.failed', body: catalog.events['runtime.module.failed'], severity_text: 'ERROR', severity_number: 17,
  attributes: {'bunny.provenance': 'source', 'bunny.module': 'lamp', 'bunny.code': 'internal', 'bunny.phase': 'handler', 'error.type': 'TypeError', ...EXCEPTION}};
const noisy = JSON.parse(readFileSync(new URL('../fixtures/records.json', import.meta.url), 'utf8'))
  .cases.find(({name}) => name === 'history-alarm-1.9').record;
const valid = value => validateRecord(value).ok;
const at = (value, version) => ({...value, schema_version: version});

const nanoleaf = new Map(JSON.parse(readFileSync(new URL('../fixtures/records.json', import.meta.url), 'utf8'))
  .cases.filter(({name}) => name.startsWith('nanoleaf-http-timing-')).map(({record}) => [record.event_name, record]));

const checkpoints = new Map(JSON.parse(readFileSync(new URL('../fixtures/records.json', import.meta.url), 'utf8'))
  .cases.filter(({name, valid: admitted}) => admitted && name.startsWith('music-freshness-')).map(({record}) => [record.event_name, record]));
const producerCheckpoint = checkpoints.get('music.capture.producer.checkpoint');

test('artifact 1.13.0 adds profile 1.13, and producers still default to profile 1.1', () => {
  assert.equal(ARTIFACT_VERSION, '1.13.0');
  assert.equal(catalog.artifact_version, '1.13.0');
  assert.deepEqual(versions, ['1.0', '1.1', '1.2', '1.3', '1.4', '1.5', '1.6', '1.7', '1.8', '1.9', '1.10', '1.11', '1.12', '1.13']);
  assert.equal(SCHEMA_VERSION, '1.1');
  assert.equal(catalog.default_schema_version, '1.1');
  const omitted = {...hub};
  delete omitted.schema_version;
  assert.equal(createRecord(omitted).value.schema_version, '1.1');
  assert.equal(valid(runtime), true);
  assert.equal(valid(module), true);
});

test('the schema and the catalog register the same vocabulary', () => {
  assert.deepEqual(properties.schema_version.enum, versions);
  const same = (listed, registered, what) => { assert.deepEqual([...listed].sort(), [...registered].sort(), what); };
  same(properties.event_name.enum, Object.keys(catalog.events), 'events');
  same(properties.body.enum, Object.values(catalog.events), 'bodies');
  same(properties.resource.properties['service.name'].enum, catalog.services, 'services');
  same(properties.scope.properties.name.enum, catalog.scopes, 'scopes');
  assert.deepEqual(properties.attributes.properties, catalog.attributes);
  assert.equal(new Set(Object.values(catalog.events)).size, Object.keys(catalog.events).length, 'every body is distinct');
});

test('the catalog registers exactly profile 1.0\'s vocabulary plus each later profile\'s additions', () => {
  const latest = profiles()[versions.at(-1)];
  const registered = {services: catalog.services, scopes: catalog.scopes, events: Object.keys(catalog.events), attributes: Object.keys(catalog.attributes),
    span_names: catalog.span_names};
  for (const kind of KINDS) {
    assert.deepEqual([...registered[kind]].sort(), [...latest[kind]].sort(), `${kind}: every name after profile 1.0 is some profile's addition`);
    assert.equal(new Set(latest[kind]).size, latest[kind].length, `${kind}: no name is added twice`);
  }
});

test('each profile\'s additions are registered, and every earlier profile rejects them', () => {
  const added = Object.entries(catalog.additions);
  assert.deepEqual(added.map(([version]) => version), versions.slice(1));
  assert.deepEqual(Object.keys(examples).sort(), added.filter(([version]) => !['1.11', '1.12', '1.13'].includes(version)).flatMap(([, addition]) => addition.attributes ?? []).sort());
  for (const [version, addition] of added) {
    const earlier = versions.slice(0, versions.indexOf(version));
    for (const name of ['1.11', '1.12', '1.13'].includes(version) ? [] : addition.attributes ?? []) {
      assert.ok(catalog.attributes[name], name);
      // The exception fields are admitted only together, under the runtime's scopes, so their example is a module failure.
      const uses = EXCEPTION_ATTRIBUTES.includes(name) ? failed : {...hub, attributes: {...hub.attributes, [name]: examples[name]}};
      assert.equal(valid(at(uses, version)), true, `${name} in ${version}`);
      for (const old of earlier) assert.equal(valid(at(uses, old)), false, `${name} in ${old}`);
    }
    for (const name of addition.services ?? []) {
      assert.ok(catalog.services.includes(name), name);
      for (const old of earlier) assert.equal(valid(at(name === 'music-producer' ? producerCheckpoint : runtime, old)), false, `${name} in ${old}`);
    }
    for (const name of addition.scopes ?? []) {
      assert.ok(catalog.scopes.includes(name), name);
      const uses = name === 'bunny.music-producer' ? producerCheckpoint : name === 'bunny.module' ? module : runtime;
      assert.equal(valid(at(uses, version)), true, `${name} in ${version}`);
      for (const old of earlier) assert.equal(valid(at(uses, old)), false, `${name} in ${old}`);
    }
    for (const name of addition.events ?? []) {
      assert.ok(catalog.events[name], name);
      const uses = Object.entries(catalog.scope_rules).find(([, rule]) => rule.events.includes(name));
      assert.ok(uses, `${name} belongs to a scope`);
      const [scope] = uses;
      const base = scope === 'bunny.module' ? module : runtime;
      const record = name === noisy.event_name ? noisy : nanoleaf.get(name) ?? checkpoints.get(name) ?? {...base, event_name: name, body: catalog.events[name]};
      assert.equal(valid(at(record, version)), true, `${name} in ${version}`);
      for (const old of earlier) assert.equal(valid(at(record, old)), false, `${name} in ${old}`);
    }
  }
});

test('the runtime\'s scopes allow only their own service and events, and a module record names its module', () => {
  const runtimeEvents = catalog.scope_rules['bunny.runtime'].events;
  const moduleEvents = catalog.scope_rules['bunny.module'].events;
  assert.deepEqual(catalog.scope_rules['bunny.module'].required_attributes, ['bunny.module']);
  // The runtime's own events, and from profile 1.7 the shared telemetry-loss summary, which a hub host writes too.
  assert.ok(runtimeEvents.every(name => name.startsWith('runtime.') || name === 'telemetry.dropped'));
  assert.ok(moduleEvents.every(name => !name.startsWith('runtime.')));
  const latest = versions.at(-1);
  for (const name of runtimeEvents) {
    const record = checkpoints.get(name) ?? {...at(runtime, latest), event_name: name, body: catalog.events[name]};
    assert.equal(valid(record), true, name);
    assert.equal(valid({...record, scope: module.scope, attributes: module.attributes}), false, `${name} under bunny.module`);
    if (name !== 'telemetry.dropped') assert.equal(valid({...record, scope: hub.scope}), false, `${name} under ${hub.scope.name}`);
  }
  for (const name of moduleEvents) {
    const record = name === noisy.event_name ? noisy : nanoleaf.get(name) ?? checkpoints.get(name) ?? {...at(module, latest), event_name: name, body: catalog.events[name]};
    assert.equal(valid(record), true, name);
    assert.equal(valid({...record, scope: runtime.scope}), false, `${name} under bunny.runtime`);
  }
  const {['bunny.module']: _name, ...unnamed} = module.attributes;
  assert.equal(valid({...module, attributes: unnamed}), false, 'a module record names its module');
  assert.equal(valid({...module, resource: hub.resource}), false, 'only the runtime hosts modules');
  assert.equal(valid({...runtime, resource: hub.resource}), false, 'only the runtime writes bunny.runtime records');
  assert.equal(valid({...module, event_name: 'lamp.switched', body: 'Lamp switched'}), false, 'an unregistered event');
});

test('a profile 1.2 record projects to 1.1 only without 1.2 vocabulary, and a 1.1 record projects to 1.2', () => {
  assert.equal(projectRecord(runtime, '1.1').ok, false);
  assert.equal(projectRecord(module, '1.0').ok, false);
  assert.equal(projectRecord(at(hub, '1.2'), '1.1').value.schema_version, '1.1');
  const raised = projectRecord(hub, '1.2');
  assert.equal(raised.ok, true);
  assert.equal(raised.value.schema_version, '1.2');
  assert.equal(projectRecord(hub, '1.14').ok, false);
});

test('a profile 1.3 record projects to 1.2 only without 1.3 vocabulary, and a 1.2 record projects to 1.3', () => {
  const decided = {...runtime, schema_version: '1.3', event_name: 'runtime.command.refused', body: catalog.events['runtime.command.refused'],
    severity_text: 'WARN', severity_number: 13,
    attributes: {'bunny.provenance': 'source', 'bunny.routing.key': 'bunny.cmd.lamp.lamp-1', 'bunny.code': 'unavailable', 'bunny.reason': 'unavailable'}};
  assert.equal(valid(decided), true);
  assert.equal(projectRecord(decided, '1.2').ok, false);
  assert.equal(valid(at(decided, '1.2')), false, 'a 1.3 record labeled 1.2');
  const raised = projectRecord(runtime, '1.3');
  assert.equal(raised.ok, true);
  assert.equal(raised.value.schema_version, '1.3');
  assert.equal(projectRecord(at(runtime, '1.3'), '1.2').value.schema_version, '1.2');
});

test('profile 1.3 keeps the request ID\'s profile 1.0 pattern and bounds its own attributes', () => {
  const check = (attributes, version = '1.3') => valid({...module, schema_version: version, attributes: {...module.attributes, ...attributes}});
  assert.equal(check({'bunny.request.id': 'req-1'}), true);
  assert.equal(check({'bunny.request.id': '_leading'}), false, 'a 2.0 requestId with a leading underscore is not a 1.x request ID');
  assert.equal(check({'bunny.routing.key': 'bunny.cmd.lamp.*'}), false, 'a routing key is never a pattern');
  assert.equal(check({'bunny.routing.key': 'http://192.0.2.7/?token=tok_SYNTHETIC123'}), false);
  assert.equal(check({'bunny.routing.key': `bunny.cmd.lamp.${'a'.repeat(600)}`}), false, 'at most 512 characters');
  assert.equal(check({'bunny.outbox.waiting_count': -1}), false);
  assert.equal(check({'bunny.attempt_count': 1.5}), false);
  assert.ok(catalog.span_names.includes('bunny.outcome.publish') && catalog.span_names.includes('bunny.device.call'));
});

test('profile 1.4 names a gateway route by its template and method, never a path\'s values or a URL', () => {
  const refused = {...runtime, schema_version: '1.4', event_name: 'runtime.edge.refused', body: catalog.events['runtime.edge.refused'],
    attributes: {'bunny.provenance': 'source', 'bunny.route': 'other', 'http.route': '/api/monitor/v1/sessions', 'http.request.method': 'GET', 'bunny.code': 'not-found'}};
  const check = attributes => valid({...refused, attributes: {...refused.attributes, ...attributes}});
  assert.equal(valid(refused), true);
  assert.equal(check({'http.route': '/api/controllers/v1/{device}/integration/catalog/*'}), true);
  assert.equal(check({'http.route': '/api/v2/families/session?token=tok_SYNTHETIC123'}), false, 'no query');
  assert.equal(check({'http.route': 'http://127.0.0.1:8788/mcp'}), false, 'no URL');
  assert.equal(check({'http.route': `/${'a'.repeat(300)}`}), false, 'at most 256 characters');
  assert.equal(check({'http.request.method': 'TRACE'}), false);
  assert.equal(projectRecord(refused, '1.3').ok, false, 'the route is profile 1.4 vocabulary');
  const reloaded = {...refused, event_name: 'runtime.edge.reloaded', body: catalog.events['runtime.edge.reloaded'],
    attributes: {'bunny.provenance': 'source', 'bunny.outcome': 'succeeded', 'bunny.grant_count': 2}};
  assert.equal(valid(reloaded), true);
  assert.equal(valid(at(reloaded, '1.3')), false);
});

test('profile 1.5 records a costly save with only the state block\'s size or the save\'s time', () => {
  const costly = {...module, schema_version: '1.5', event_name: 'storage.cost.high', body: catalog.events['storage.cost.high'], severity_text: 'WARN',
    severity_number: 13, attributes: {'bunny.provenance': 'source', 'bunny.module': 'core', 'bunny.operation': 'storage', 'bunny.state.bytes': 8_388_609}};
  const check = (attributes, record = costly) => valid({...record, attributes: {...record.attributes, ...attributes}});
  assert.equal(valid(costly), true);
  assert.equal(check({'bunny.state.bytes': 16_777_216}), true);
  assert.equal(check({'bunny.state.bytes': 1.5}), false, 'a size is whole bytes');
  assert.equal(check({'bunny.state.bytes': -1}), false);
  assert.equal(check({'bunny.state.bytes': '{"sessions":[]}'}), false, 'never the state itself');
  const slow = {...costly, attributes: {'bunny.provenance': 'source', 'bunny.module': 'core', 'bunny.operation': 'storage', 'bunny.save.duration_ms': 150}};
  assert.equal(valid(slow), true);
  assert.equal(check({'bunny.save.duration_ms': 86_400_001}, slow), false, 'at most a day');
  assert.equal(check({'bunny.save.duration_ms': -1}, slow), false);
  const normal = {...slow, event_name: 'storage.cost.normal', body: catalog.events['storage.cost.normal'], severity_text: 'INFO', severity_number: 9};
  assert.equal(valid(normal), true);
  assert.equal(valid({...normal, scope: runtime.scope}), false, 'a module\'s record, never the runtime\'s own');
  for (const record of [costly, slow, normal]) {
    assert.equal(valid(at(record, '1.4')), false, `${record.event_name} labeled 1.4`);
    assert.equal(projectRecord(record, '1.4').ok, false, 'the save\'s cost is profile 1.5 vocabulary');
  }
  assert.equal(projectRecord(at(module, '1.4'), '1.5').value.schema_version, '1.5', 'a 1.4 record projects to 1.5');
});

test('profile 1.6 records assistant execution with identifiers only', () => {
  const started = {...module, schema_version: '1.6', event_name: 'assistant.run.started', body: catalog.events['assistant.run.started'],
    attributes: {'bunny.provenance': 'source', 'bunny.module': 'companions', 'bunny.assistant.task_id': 'task-test', 'bunny.assistant.run_id': 'run-test'}};
  assert.equal(valid(started), true);
  assert.equal(valid(at(started, '1.5')), false, 'labeled 1.5');
  assert.equal(projectRecord(started, '1.5').ok, false, 'assistant identifiers are profile 1.6 vocabulary');
  assert.equal(valid({...started, attributes: {...started.attributes, 'assistant.prompt': 'PRIVATE-SYNTHETIC'}}), false, 'no conversation text');
  assert.equal(valid({...started, scope: runtime.scope}), false, 'a module\'s record');
  assert.equal(projectRecord(at(module, '1.5'), '1.6').value.schema_version, '1.6', 'a 1.5 record projects to 1.6');
});

test('profile 1.7 admits filtered exception text with its counts under the runtime\'s scopes, and nowhere else', () => {
  assert.deepEqual(EXCEPTION_ATTRIBUTES, ['exception.message', 'exception.stacktrace', 'bunny.exception.redacted_count', 'bunny.exception.truncated']);
  const check = (attributes, record = failed) => valid({...record, attributes: {...record.attributes, ...attributes}});
  const without = (record, ...names) => ({...record, attributes: Object.fromEntries(Object.entries(record.attributes).filter(([key]) => !names.includes(key)))});
  assert.equal(valid(failed), true, 'a module failure under bunny.runtime');
  const operation = {...module, schema_version: '1.7', event_name: 'operation.failed', body: catalog.events['operation.failed'], severity_text: 'WARN', severity_number: 13,
    attributes: {'bunny.provenance': 'source', 'bunny.module': 'lamp', 'bunny.operation': 'status', 'bunny.outcome': 'failed', 'error.type': 'Error', ...EXCEPTION}};
  assert.equal(valid(operation), true, 'a module\'s own failure under bunny.module');
  assert.equal(valid(without(failed, 'exception.stacktrace')), true, 'a message alone');
  assert.equal(valid(without(failed, 'exception.message')), true, 'a stack alone');
  assert.equal(valid(without(failed, 'exception.message', 'exception.stacktrace')), false, 'the counts need a text');
  assert.equal(valid(without(failed, 'bunny.exception.redacted_count')), false, 'a text needs its counts');
  assert.equal(valid(without(failed, 'bunny.exception.truncated')), false, 'a text needs its counts');
  assert.equal(check({'exception.message': 'x'.repeat(1024)}), true, 'at most 1,024 characters');
  assert.equal(check({'exception.message': 'x'.repeat(1025)}), false);
  assert.equal(check({'exception.message': ''}), false, 'never empty');
  assert.equal(check({'exception.stacktrace': 'x'.repeat(4096)}), true, 'at most 4,096 characters');
  assert.equal(check({'exception.stacktrace': 'x'.repeat(4097)}), false);
  assert.equal(check({'bunny.exception.redacted_count': -1}), false);
  assert.equal(check({'bunny.exception.redacted_count': 1.5}), false);
  assert.equal(check({'bunny.exception.truncated': 'yes'}), false);
  assert.equal(check({'error.stack': 'Error: raw'}), false, 'the raw field stays refused');
  assert.equal(valid({...hub, schema_version: '1.7', attributes: {...hub.attributes, ...EXCEPTION}}), false, 'never under a hub scope');
  for (const old of versions.slice(0, versions.indexOf('1.7'))) {
    assert.equal(valid(at(failed, old)), false, `labeled ${old}`);
    const projected = projectRecord(failed, old);
    if (old === '1.0' || old === '1.1') {
      assert.equal(projected.ok, false, `a runtime record never projects to ${old}`);
      continue;
    }
    assert.equal(projected.ok, true, `projects to ${old}`);
    assert.equal(projected.value.schema_version, old);
    for (const name of EXCEPTION_ATTRIBUTES) assert.equal(projected.value.attributes[name], undefined, `${name} removed at ${old}`);
    assert.equal(projected.value.attributes['error.type'], 'TypeError', 'the type and the correlation stay');
    assert.equal(projected.value.trace_id, failed.trace_id);
  }
  assert.equal(projectRecord(at(module, '1.6'), '1.7').value.schema_version, '1.7', 'a 1.6 record projects to 1.7');
  // The runtime's telemetry-loss summary joins bunny.runtime at 1.7; a hub host's stays as it was.
  const lost = {...at(runtime, '1.7'), event_name: 'telemetry.dropped', body: catalog.events['telemetry.dropped'], severity_text: 'WARN', severity_number: 13,
    attributes: {'bunny.provenance': 'source', 'bunny.operation': 'telemetry', 'bunny.telemetry.dropped_count': 3, 'bunny.telemetry.failure_count': 1}};
  assert.equal(valid(lost), true);
  assert.equal(valid(at(lost, '1.6')), false, 'labeled 1.6');
  assert.equal(projectRecord(lost, '1.6').ok, false, 'the runtime\'s loss summary is profile 1.7 vocabulary');
  assert.equal(valid({...lost, scope: module.scope, attributes: {...lost.attributes, 'bunny.module': 'lamp'}}), false, 'not a module event');
  assert.equal(valid({...hub, event_name: 'telemetry.dropped', body: catalog.events['telemetry.dropped'], severity_text: 'WARN', severity_number: 13}), true, 'a hub host at 1.1');
});

test('construction keeps only the attributes the record\'s own profile registers', () => {
  const later = {...hub.attributes, 'error.type': 'TypeError', 'bunny.queue.depth': 2};
  const defaulted = {...hub, attributes: later};
  delete defaulted.schema_version;
  const built = createRecord(defaulted);
  assert.equal(built.ok, true, 'a default profile 1.1 record leaves out a profile 1.2 attribute rather than fail');
  assert.equal(built.value.schema_version, '1.1');
  assert.deepEqual(built.value.attributes, {'bunny.provenance': 'source', 'bunny.queue.depth': 2});
  assert.deepEqual(createRecord(at({...hub, attributes: later}, '1.0')).value.attributes, {'bunny.provenance': 'source'});
  assert.deepEqual(createRecord(at({...hub, attributes: later}, '1.2')).value.attributes, later);
});

test('construction keeps an explicit profile 1.2 and discards what the catalog does not register', () => {
  const built = createRecord({...module, attributes: {...module.attributes, 'error.message': 'SECRET token=abc', detail: 'SECRET'}});
  assert.equal(built.ok, true);
  assert.equal(built.value.schema_version, '1.2');
  assert.equal(JSON.stringify(built.value).includes('SECRET'), false);
  assert.equal(validateRecord({...module, attributes: {...module.attributes, 'error.message': 'SECRET'}}).ok, false);
  assert.equal(createRecord({...module, attributes: {...module.attributes, 'bunny.participant': 'https://example.invalid/?token=SECRET'}}).ok, false,
    'a registered attribute never carries a URL or a token');
});

test('a history warning cannot project to profile 1.8, while ordinary records can', () => {
  assert.equal(projectRecord(noisy, '1.8').ok, false);
  assert.equal(projectRecord(at(module, '1.9'), '1.8').ok, true);
});

test('Nanoleaf HTTP timing is closed to profile 1.10 and keeps history compatibility', () => {
  const timing = nanoleaf.get('nanoleaf.http.read.failed');
  assert.equal(valid(timing), true);
  assert.equal(valid(at(noisy, '1.10')), true);
  for (const version of versions.slice(0, versions.indexOf('1.10'))) assert.equal(valid(at(timing, version)), false);
  assert.equal(projectRecord(timing, '1.9').ok, false);
  assert.equal(valid({...timing, attributes: {...timing.attributes, 'bunny.nanoleaf.read.end': 'ETIMEDOUT'}}), false);
  assert.equal(valid({...timing, attributes: {...timing.attributes, 'error.type': 'TypeError'}}), false);
  assert.equal(valid({...timing, attributes: {...timing.attributes, 'bunny.module': 'lamp'}}), false);
  assert.equal(valid({...timing, attributes: {...timing.attributes, 'bunny.nanoleaf.probe.sample_count': 0}}), false);
});

test('failure-run evidence is optional per branch and belongs only to a summary or recovery', () => {
  const recovery = nanoleaf.get('nanoleaf.http.read.recovered');
  assert.equal(valid(recovery), true);
  const timing = nanoleaf.get('nanoleaf.http.read.sampled');
  for (const [name, value] of Object.entries(recovery.attributes).filter(([key]) => key.startsWith('bunny.nanoleaf.failure.'))) {
    assert.equal(valid({...timing, attributes: {...timing.attributes, [name]: value}}), false, name);
  }
  const attributes = Object.fromEntries(Object.entries(recovery.attributes).filter(([key]) => !key.endsWith('_count') || !key.startsWith('bunny.nanoleaf.failure.')));
  assert.equal(valid({...recovery, attributes}), false, 'a failure run names at least one terminal branch');
  assert.equal(valid({...recovery, attributes: {...recovery.attributes, 'bunny.nanoleaf.failure.link_deadline_count': 0}}), false);
});

test('profile 1.11 classifies generic Nanoleaf rejection and explicitly projects to 1.10', () => {
  const prior = nanoleaf.get('nanoleaf.http.read.failed');
  const record = {...at(prior, '1.11'), attributes: {...prior.attributes, 'bunny.nanoleaf.read.end': 'transport-rejection',
    'bunny.nanoleaf.rejection.stage': 'request', 'bunny.nanoleaf.rejection.category': 'connection-reset'}};
  assert.equal(valid(record), true);
  assert.equal(valid(at(record, '1.10')), false);
  assert.equal(projectRecord(record, '1.9').ok, false);
  const {'bunny.nanoleaf.rejection.category': _category, ...incomplete} = record.attributes;
  assert.equal(valid({...record, attributes: incomplete}), false);
  assert.equal(projectRecord(record, '1.10').value.attributes['bunny.nanoleaf.rejection.stage'], undefined);
  assert.equal(projectRecord(record, '1.10').value.attributes['bunny.nanoleaf.read.end'], 'transport-rejection');
  const malformed = {...record, attributes: {...record.attributes, 'bunny.nanoleaf.rejection.stage': 'decode'}};
  assert.equal(valid(malformed), false);
  assert.equal(projectRecord(malformed, '1.10').ok, false);
  assert.equal(valid({...record, attributes: {...record.attributes, 'bunny.nanoleaf.read.end': 'transport-deadline'}}), false);
});

test('maximal supported classification counts fit normalization, JSON, OTLP and queue budgets', async () => {
  const prior = nanoleaf.get('nanoleaf.http.read.summary');
  const additions = catalog.additions['1.11'].attributes;
  const names = additions.filter(name => name.startsWith('bunny.nanoleaf.rejection.count.'));
  assert.equal(names.length, 14);
  const counts = Object.fromEntries(names.map(name => [name, Number.MAX_SAFE_INTEGER]));
  const record = {...at(prior, '1.11'), attributes: {...prior.attributes, ...counts,
    'bunny.nanoleaf.read.end': 'transport-rejection', 'bunny.nanoleaf.rejection.stage': 'request',
    'bunny.nanoleaf.rejection.category': 'network-unreachable'}};
  const built = createRecord(record);
  assert.equal(built.ok, true);
  const line = JSON.stringify(built.value) + '\n';
  assert.ok(Buffer.byteLength(line) < MAX_RECORD_BYTES);
  assert.equal(parseRecord(line).ok, true);
  const lines = [];
  const sink = createPinoEmitter(value => lines.push(value), {minimumSeverity: 5, maxBytes: MAX_RECORD_BYTES, maxRecords: 1});
  assert.equal(sink.emit(built.value), true);
  await sink.close();
  assert.equal(lines.length, 1);
  assert.deepEqual(JSON.parse(lines[0]), built.value);
  const otlp = toOtlp(built.value);
  assert.ok(Buffer.byteLength(JSON.stringify(otlp)) < MAX_RECORD_BYTES);
  assert.equal(otlp.resourceLogs[0].scopeLogs[0].logRecords[0].attributes.filter(item => names.includes(item.key)).length, names.length);
  const older = projectRecord(built.value, '1.10');
  assert.equal(older.ok, true);
  assert.deepEqual(older.value, prior);
  for (const version of versions.slice(0, versions.indexOf('1.11'))) assert.equal(valid(at(record, version)), false);
  assert.equal(valid({...record, attributes: {...record.attributes, [names[0]]: 0}}), false);
});

test('Music checkpoint normalization retains closed evidence and never downgrades a new event', () => {
  for (const [event, checkpoint] of checkpoints) {
    const made = createRecord({...checkpoint, attributes: {...checkpoint.attributes, unregistered_private_feature: 'omitted'}});
    assert.equal(made.ok, true, event);
    assert.equal(Object.hasOwn(made.value.attributes, 'unregistered_private_feature'), false);
    assert.equal(valid(JSON.parse(JSON.stringify(made.value))), true);
    assert.ok(toOtlp(made.value));
    assert.equal(projectRecord(checkpoint, '1.11').ok, false);
  }
  assert.equal(valid({...producerCheckpoint, attributes: {...producerCheckpoint.attributes, 'bunny.music.observation': 'accepted-sample-expired'}}), false);
  assert.equal(valid({...producerCheckpoint, attributes: {...producerCheckpoint.attributes, 'bunny.music.accepted_sequence': 12}}), false);
  const classified = nanoleaf.get('nanoleaf.http.read.failed');
  assert.equal(valid(at(classified, '1.12')), true);
  assert.equal(projectRecord(at(classified, '1.12'), '1.11').ok, true);
});
