// Core payload families (Hub #842): every family against the shared fixtures, and removal, expiry and sync.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {MessageValidator, errorCodes} from '../dist/v2/index.js';
import {coreFamilies, coreValidator, desktopFeedId, registerCoreFamilies, sessionEntityId, sessionTitle, volcanoFeedId, volcanoObservationKey} from '../dist/v2/families.js';
import {consumerCopy, familyOf} from './consumer.mjs';

const fixtures = JSON.parse(readFileSync(new URL('../fixtures/v2/families.json', import.meta.url), 'utf8'));
const validator = () => {
  const v = new MessageValidator();
  registerCoreFamilies(v);
  return v;
};

test('Claude question dialogs have a closed version, an anonymous question and an identified root completion', () => {
  const original = Object.values(fixtures.valid).find(message => message.type === 'org.bunny.lifecycle.observed');
  const identity = {...original.data.identity, provider: 'claude', client: 'code'};
  const unknown = {status: 'unknown'}, turn = {status: 'known', id: 'turn'};
  const asked = {kind: 'question-continuing', dialog: 'question', attention: unknown};
  const answered = {kind: 'attention-resolved', dialog: 'question', attention: {status: 'known', id: 'tool'}};
  const v = coreValidator();
  const valid = (event, changes = {}, version = '2.5') => {
    const data = {identity, event, turn, ordering: unknown, parent: unknown, observedAtMs: 100, ...changes};
    return v.validate({...original, dataschema: `https://bunny.invalid/events/lifecycle/${version}`, subject: sessionEntityId(data.identity), data}).ok;
  };
  assert.equal(valid(asked), true);
  assert.equal(valid(answered), true);
  assert.equal(valid(asked, {turn: unknown}), true);
  assert.equal(valid(asked, {identity: {...identity, provider: 'codex', client: 'cli'}}), false);
  assert.equal(valid(asked, {tool_input: 'excluded'}), false);
  assert.equal(valid({...asked, attention: answered.attention}), false);
  assert.equal(valid({...answered, attention: unknown}), false);
  assert.equal(valid(answered, {turn: unknown}), false);
  assert.equal(valid(answered, {parent: {status: 'known', identity: {...identity, sessionId: 'parent'}}}), false);
  assert.equal(valid({...answered, dialog: 'permission'}), false);
  for (const version of ['2.0', '2.2', '2.3', '2.4']) assert.equal(valid(asked, {}, version), false);
});

test('a Codex continuation binds a root turn to another turn in one generation and admits no other metadata', () => {
  const original = fixtures.valid.lifecycle;
  const identity = {...original.data.identity, provider: 'codex', client: 'local'};
  const unknown = {status: 'unknown'}, turn = {status: 'known', id: 'next'};
  const continuation = {generation: 5, previousTurnId: 'previous'};
  const start = {kind: 'turn-started', continuation};
  const valid = (event, changes = {}, version = '2.6') => {
    const data = {identity, event, turn, parent: unknown, ordering: unknown, observedAtMs: 100, ...changes};
    return coreValidator().validate({...original, dataschema: `https://bunny.invalid/events/lifecycle/${version}`, subject: sessionEntityId(data.identity), data}).ok;
  };
  for (const kind of ['turn-started', 'turn-ended', 'turn-interrupted']) assert.equal(valid({kind, continuation}), true);
  for (const invalid of [{kind: 'turn-started'}, {...start, kind: 'attention-resolved'}, {...start, result: 'succeeded'},
    {...start, continuation: {generation: 5}}, {...start, continuation: {...continuation, previousTurnId: turn.id}},
    {...start, continuation: {...continuation, generation: -1}}, {...start, continuation: {...continuation, prompt: 'excluded'}}]) {
    assert.equal(valid(invalid), false);
  }
  for (const changes of [{identity: {...identity, client: 'desktop'}}, {identity: {...identity, provider: 'claude', client: 'code'}},
    {turn: unknown}, {parent: {status: 'top-level'}}, {parent: {status: 'known', identity: {...identity, sessionId: 'root'}}},
    {ordering: {status: 'known', authority: identity.sourceId, epoch: 'one', sequence: 1}}, {occurredAtMs: 99}, {title: original.data.title}]) {
    assert.equal(valid(start, changes), false);
  }
  for (const version of ['2.0', '2.2', '2.3', '2.4', '2.5']) assert.equal(valid(start, {}, version), false);
});

test('shared local Codex lifecycle is admitted without Desktop metadata privileges',()=>{
  const message=structuredClone(Object.values(fixtures.valid).find(m=>m.type==='org.bunny.lifecycle.observed'));
  message.data.identity.client='local';message.data.identity.provider='codex';
  message.data.event={kind:'turn-started'};delete message.data.title;delete message.data.project;delete message.data.hostSessionId;
  message.subject=sessionEntityId(message.data.identity);
  const v=validator();assert.equal(v.validate(message).ok,true);
  message.data.event={kind:'metadata-observed',archived:true};assert.equal(v.validate(message).ok,false);
  message.data.event={kind:'read-observed',state:'read'};assert.equal(v.validate(message).ok,false);
  message.data.event={kind:'turn-started'};message.data.identity.provider='claude';
  message.subject=sessionEntityId(message.data.identity);assert.equal(v.validate(message).ok,false);
});
// Sets each JSON pointer on a copy of a valid message; null removes the member.
function patched(base, set) {
  const value = structuredClone(fixtures.valid[base]);
  for (const [pointer, change] of Object.entries(set)) {
    const path = pointer.slice(1).split('/');
    const last = path.pop();
    const parent = path.reduce((node, part) => node[part], value);
    if (change === null) delete parent[last];
    else parent[last] = change;
  }
  return value;
}

test('every valid fixture passes, and every core family and the kinds they use have one', () => {
  const v = validator();
  const families = new Set(), kinds = new Set();
  for (const [name, message] of Object.entries(fixtures.valid)) {
    const result = v.validate(message, {nowMs: Date.parse(message.time)});
    assert.equal(result.ok, true, `${name}: ${JSON.stringify(result.error)}`);
    families.add(familyOf(message));
    kinds.add(message.kind);
  }
  assert.deepEqual(coreFamilies.map(({family}) => family).filter(family => !families.has(family)), []);
  assert.deepEqual([...kinds].sort(), ['command', 'occurrence', 'outcome', 'removal', 'reply', 'state', 'sync-completed', 'sync-request']);
  const removals = fixtures.scenarios.flatMap(scenario => scenario.steps).map(step => fixtures.valid[step]).filter(message => message.kind === 'removal');
  assert.deepEqual([...new Set(removals.map(message => message.data.reason))].sort(), ['deleted', 'expired', 'retired'], 'the scenarios cover every removal reason');
});

test('every invalid fixture fails where it says', () => {
  const v = validator();
  for (const {name, base, set, expect, detail} of fixtures.invalid) {
    const message = patched(base, set);
    const result = v.validate(message, {nowMs: Date.parse(message.time)});
    assert.equal(result.ok, false, name);
    assert.deepEqual([result.error.code, result.error.detail], [expect, detail], name);
    assert.equal(result.error.retryable, errorCodes[expect].retryable);
  }
});

test('each family has one kind and one type, and its schema is built from the shared blocks', () => {
  const v = validator();
  const types = new Map();
  const refs = schema => [...JSON.stringify(schema).matchAll(/"\$ref":"(https:[^"#]+)/g)].map(match => match[1]);
  const profile = uri => uri.endsWith('/blocks/2.0') || uri.endsWith('/kinds/2.0');
  const usesBlocks = schema => refs(schema).some(uri => uri.endsWith('/blocks/2.0') ||
    usesBlocks(coreFamilies.find(family => family.dataschema === uri)?.schema ?? {}));
  for (const {family, kind, type, dataschema, schema} of coreFamilies) {
    assert.equal(schema.$id, dataschema, family);
    assert.ok(dataschema === `https://bunny.invalid/events/${family}/2.0` || (['apartment-zones', 'apartment-zones-set', 'inbox-item', 'playback', 'mode', 'session', 'moment-play', 'home-layout', 'lighting-layout', 'art-auto', 'art-dispatch', 'art-stage', 'art-request', 'art-show',
      'music-capture-endpoint', 'music-capture-work', 'music-capture-features', 'music-capture-control', 'music-capture-state',
      'coding-dispatch', 'coding-endpoint', 'coding-progress', 'coding-run', 'coding-state', 'coding-work', 'companion-speech-endpoint', 'companion-speech-state', 'assistant-dispatch', 'assistant-state', 'assistant-control'].includes(family) && dataschema === `https://bunny.invalid/events/${family}/2.1`)
      || (['moment-play', 'art-auto', 'art-dispatch', 'music-capture-control', 'music-capture-state', 'home-layout', 'assistant-dispatch'].includes(family) && dataschema === `https://bunny.invalid/events/${family}/2.2`)
      // Coding-worker slots per companion (Hub #2028).
      || (['coding-endpoint', 'coding-state'].includes(family) && dataschema === `https://bunny.invalid/events/${family}/2.2`)
      // Subscription harness adapters (Hub #2111).
      || (['coding-progress', 'coding-work'].includes(family) && dataschema === `https://bunny.invalid/events/${family}/2.2`)
      || (['coding-endpoint', 'coding-state'].includes(family) && dataschema === `https://bunny.invalid/events/${family}/2.3`)
      || (['coding-endpoint', 'coding-state'].includes(family) && dataschema === `https://bunny.invalid/events/${family}/2.4`)
      || (family === 'coding-progress' && dataschema === 'https://bunny.invalid/events/coding-progress/2.3')
      || (family === 'coding-run' && dataschema === 'https://bunny.invalid/events/coding-run/2.2')
      || (['assistant-control', 'coding-run', 'coding-work'].includes(family) && dataschema === `https://bunny.invalid/events/${family}/2.3`)
      || (family === 'coding-dispatch' && dataschema === 'https://bunny.invalid/events/coding-dispatch/2.2')
      || (family === 'coding-progress' && dataschema === 'https://bunny.invalid/events/coding-progress/2.4')
      || (family === 'coding-work' && dataschema === 'https://bunny.invalid/events/coding-work/2.4')
      || (family === 'coding-progress' && dataschema === 'https://bunny.invalid/events/coding-progress/2.5')
      || (family === 'coding-work' && dataschema === 'https://bunny.invalid/events/coding-work/2.5')
      || (family === 'coding-progress' && dataschema === 'https://bunny.invalid/events/coding-progress/2.6')
      || (['coding-endpoint', 'coding-state'].includes(family) && dataschema === `https://bunny.invalid/events/${family}/2.5`)
      || (family === 'coding-work' && dataschema === 'https://bunny.invalid/events/coding-work/2.6')
      // The conversation message queue (Hub #2030).
      || (['assistant-control', 'assistant-state'].includes(family) && dataschema === `https://bunny.invalid/events/${family}/2.2`)
      // Returned steers past the queue's limit (Hub #2031).
      || (family === 'assistant-state' && ['2.3', '2.4'].some(version => dataschema === `https://bunny.invalid/events/assistant-state/${version}`))
      || (['assistant-dispatch', 'moment-play'].includes(family) && dataschema === `https://bunny.invalid/events/${family}/2.3`)
      || (family === 'assistant-dispatch' && dataschema === 'https://bunny.invalid/events/assistant-dispatch/2.4')
      // The session family's new major (Hub #1865), registered beside 2.0 and 2.1.
      || (family === 'session' && dataschema === 'https://bunny.invalid/events/session/3.0')
      // The native assistant source's versions (Hub #505).
      || (family === 'session' && dataschema === 'https://bunny.invalid/events/session/3.1')
      || (family === 'lifecycle' && dataschema === 'https://bunny.invalid/events/lifecycle/2.2')
      // The native source's title metadata (Hub #2025).
      || (family === 'lifecycle' && dataschema === 'https://bunny.invalid/events/lifecycle/2.3')
      // A native session's companions (Hub #2054).
      || (family === 'session' && dataschema === 'https://bunny.invalid/events/session/3.2')
      || (family === 'lifecycle' && dataschema === 'https://bunny.invalid/events/lifecycle/2.4')
      // Claude Code question dialogs (Hub #823).
      || (family === 'lifecycle' && dataschema === 'https://bunny.invalid/events/lifecycle/2.5')
      // Codex goal continuations (Hub #2312).
      || (family === 'lifecycle' && dataschema === 'https://bunny.invalid/events/lifecycle/2.6')
      || (family === 'lifecycle' && dataschema === 'https://bunny.invalid/events/lifecycle/2.7')
      || (['attention-raised', 'attention-cleared', 'turn-ended'].includes(family) && dataschema === `https://bunny.invalid/events/${family}/2.1`));
    assert.ok(usesBlocks(schema), `${family} uses the blocks`);
    for (const uri of refs(schema)) assert.ok(profile(uri) || coreFamilies.some(other => other.dataschema === uri), `${family}: ${uri}`);
    assert.ok(['state', 'occurrence', 'command'].includes(kind), family);
    assert.ok(!types.has(type) || types.get(type) === family, `${type} belongs to one family across versions`);
    types.set(type, family);
  }
  assert.throws(() => registerCoreFamilies(v), /already registered/);
});

test('the shared core validator is one sealed validator that decides every fixture as a validator of its own does (Hub #1503)', () => {
  const shared = coreValidator();
  assert.equal(coreValidator(), shared, 'compiled once per process');
  const own = validator();
  for (const [name, message] of Object.entries(fixtures.valid)) {
    assert.deepEqual(shared.validate(message, {nowMs: Date.parse(message.time)}), own.validate(message, {nowMs: Date.parse(message.time)}), name);
  }
  for (const {name, base, set} of fixtures.invalid) {
    const message = patched(base, set);
    assert.deepEqual(shared.validate(message, {nowMs: Date.parse(message.time)}), own.validate(message, {nowMs: Date.parse(message.time)}), name);
  }
  assert.throws(() => shared.register('https://bunny.invalid/events/example-extra/2.0', {type: 'object'}), /sealed validator/);
  assert.throws(() => registerCoreFamilies(shared), /sealed validator/);
  assert.equal(shared.validate(fixtures.valid[Object.keys(fixtures.valid)[0]]).ok, true, 'a refused registration changes nothing');
});

test('session labels admit 80 Unicode scalars and clear, and refuse invalid scalars, controls and recognizable credentials', () => {
  const v = validator();
  for (const label of ['🐰'.repeat(80), null]) {
    const message = structuredClone(fixtures.valid['session-label-set']);
    message.data.label = label;
    assert.equal(v.validate(message).ok, true);
  }
  for (const label of ['🐰'.repeat(81), '\ud800', '\udc00', 'line\nline', 'password=synthetic-secret', 'sk-' + 'x'.repeat(20)]) {
    const message = structuredClone(fixtures.valid['session-label-set']);
    message.data.label = label;
    assert.equal(v.validate(message).ok, false, JSON.stringify(label));
  }
});

test('the session ID is the SHA-256 of the identity, whatever its key order', () => {
  const {identity, id} = fixtures.valid.session.data;
  assert.equal(sessionEntityId(identity), id);
  assert.equal(sessionEntityId(Object.fromEntries(Object.entries(identity).reverse())), id);
  assert.notEqual(sessionEntityId({...identity, sourceId: 'codex-cli'}), id);
  assert.match(id, /^[0-9a-f]{64}$/);
});

test('a Desktop snapshot names its feed by the feed ID and admits its sets up to their bounds (Hub #567)', () => {
  const v = validator();
  const base = fixtures.valid['desktop-metadata'];
  assert.equal(desktopFeedId(base.data.feed), base.subject);
  assert.equal(desktopFeedId(Object.fromEntries(Object.entries(base.data.feed).reverse())), base.subject);
  assert.notEqual(desktopFeedId({...base.data.feed, hostId: 'pc-sim'}), base.subject);
  assert.notEqual(desktopFeedId(base.data.feed), sessionEntityId({...base.data.feed, sessionId: 'thread-a'}));
  const ids = count => Array.from({length: count}, (_, index) => `thread-${index}`);
  const title = id => ({id, title: {value: 'Synthetic title', source: 'provider'}});
  const snapshot = data => ({...structuredClone(base), data: {...structuredClone(base.data), ...data}});
  assert.equal(v.validate(snapshot({unread: ids(4096), archived: ids(2048), titles: ids(512).map(title)})).ok, true);
  assert.equal(v.validate(snapshot({archived: ids(2049)})).ok, false, 'the archived bound');
  assert.equal(v.validate(snapshot({titles: ids(513).map(title)})).ok, false, 'the title bound');
  for (const stamp of ['', 'x'.repeat(65), 'has space', 'slash/stamp']) assert.equal(v.validate(snapshot({stamp})).ok, false, stamp);
  assert.equal(v.validate(snapshot({unread: ['not an id']})).ok, false, 'an unread ID is an identifier');
});

test('a Volcano snapshot names its feed by the feed ID and carries only a connected link\'s reading (Hub #615)', () => {
  const v = validator();
  const base = fixtures.valid['volcano-observation'];
  assert.equal(volcanoFeedId(base.data.feed), base.subject);
  assert.equal(volcanoFeedId(Object.fromEntries(Object.entries(base.data.feed).reverse())), base.subject);
  assert.equal(volcanoObservationKey(base.data.feed), `bunny.event.volcano-observation.${base.subject}`);
  assert.notEqual(volcanoFeedId({...base.data.feed, hostId: 'host-b'}), base.subject);
  const snapshot = data => ({...structuredClone(base), data: {...structuredClone(base.data), ...data}});
  for (const link of ['disconnected', 'unavailable', 'identity-mismatch']) assert.equal(v.validate(snapshot({link, reading: null})).ok, true, link);
  assert.equal(v.validate(snapshot({reading: null})).ok, true, 'a connected link may have read nothing yet');
  const reading = {...base.data.reading, currentDeciC: null, targetDeciC: null, heatingHours: null, heatingMinutes: null};
  assert.equal(v.validate(snapshot({reading})).ok, true, 'an unread register is null');
  for (const bad of [{status1: 65536}, {status2: -1}, {currentDeciC: 1.5}, {heatingMinutes: -1}, {serial: 'synthetic'}, {address: 'synthetic'}, {firmware: 'synthetic'}]) {
    assert.equal(v.validate(snapshot({reading: {...base.data.reading, ...bad}})).ok, false, JSON.stringify(bad));
  }
  for (const sequence of [-1, 1.5, '1']) assert.equal(v.validate(snapshot({sequence})).ok, false, String(sequence));
});

test('the title keeps its precedence: the winning label, then the title, then the consumer fallback', () => {
  const {session, 'session-child': child, 'session-claude': claude} = fixtures.valid;
  assert.equal(sessionTitle(session.data), 'Port Nanoleaf', 'a user label precedes the provider title');
  assert.equal(sessionTitle(child.data), 'Review the schema', 'an agent label precedes a missing title');
  assert.equal(sessionTitle(claude.data), 'Plan the cutover');
  assert.equal(sessionTitle({}), undefined, 'no label or title leaves the neutral fallback to the consumer');
});

test('removal, expiry and sync leave the consumer holding exactly the owner entities', () => {
  const v = validator();
  for (const {name, steps, expect} of fixtures.scenarios) {
    const copy = consumerCopy();
    for (const step of steps) {
      assert.equal(v.validate(fixtures.valid[step]).ok, true, `${name}: ${step}`);
      copy.apply(structuredClone(fixtures.valid[step]));
    }
    const expected = new Map(expect.map(step => [`${familyOf(fixtures.valid[step])}/${fixtures.valid[step].data.id}`, fixtures.valid[step].data]));
    assert.deepEqual(copy.held, expected, name);
  }
});

test('a sync request and its sync.completed carry the requested families, joined by commas, as their subject (Hub #883)', () => {
  const messages = JSON.parse(readFileSync(new URL('../fixtures/v2/messages.json', import.meta.url), 'utf8'));
  for (const set of [messages, fixtures]) {
    const valid = Object.values(set.valid);
    const families = new Map(valid.filter(message => message.kind === 'sync-request').map(message => [message.data.requestId, message.data.families]));
    const sync = valid.filter(message => message.kind === 'sync-request' || message.kind === 'sync-completed');
    assert.ok(sync.length > 0);
    for (const message of sync) assert.equal(message.subject, families.get(message.data.requestId)?.join(','), message.id);
  }
});

test('Desktop metadata observations use the lifecycle family without invented lifecycle evidence',()=>{
 const base=Object.values(fixtures.valid).find(m=>m.type==='org.bunny.lifecycle.observed');
 const message={...structuredClone(base),data:{identity:{provider:'codex',client:'desktop',hostId:'host',sourceId:'desktop',sessionId:'one'},turn:{status:'unknown'},parent:{status:'top-level'},ordering:{status:'unknown'},observedAtMs:1000,event:{kind:'metadata-observed',archived:true}}};
 message.subject=sessionEntityId(message.data.identity);
 const v=validator();assert.equal(v.validate(message).ok,true);
 message.data.event={kind:'metadata-observed'};assert.equal(v.validate(message).ok,false);
 message.data.title={value:'Desktop title',source:'provider'};assert.equal(v.validate(message).ok,true);
 message.data.identity.client='cli';assert.equal(v.validate(message).ok,false);
 message.data.identity.client='desktop';message.data.label={value:'Owner',origin:'user'};assert.equal(v.validate(message).ok,false);
});

test('inbox conflict is additive, preserves opposite evidence, and handling input is closed', () => {
  const v = validator();
  const conflict = structuredClone(fixtures.valid['inbox-item-conflict']);
  assert.equal(v.validate(conflict).ok, true);
  conflict.data.item.outcomes[1].result = 'succeeded';
  assert.equal(v.validate(conflict).ok, false, 'two successes are no conflict');
  delete conflict.data.item.outcomes;
  assert.equal(v.validate(conflict).ok, false, 'conflict requires both outcomes');
  conflict.data.item.result = 'succeeded';
  assert.equal(v.validate(conflict).ok, true, 'late success remains an open item');
  const handle = structuredClone(fixtures.valid['inbox-handle']);
  handle.data.actor = 'forged';
  assert.equal(v.validate(handle).ok, false, 'handling actor comes from authentication');
});

 test('power-limit state is closed and keeps nullable elapsed time separate from a deadline',()=>{
  const v=validator(),base=structuredClone(fixtures.valid['power-limit']);
  for(const patch of [{deadlineMs:1000},{enabled:true},{durationMs:0},{extra:1},{status:'armed',enabled:true}]){
    const message=structuredClone(base);Object.assign(message.data,patch);assert.equal(v.validate(message).ok,false,JSON.stringify(patch));
  }
  Object.assign(base.data,{enabled:true,status:'armed',startedAtMs:1000,deadlineMs:14401000});assert.equal(v.validate(base).ok,true);
 });

test('activity sync exposes a revision alone, including on reconnect', () => {
  const v = validator(), base = fixtures.valid['activity-label-state'];
  assert.ok(base);
  assert.equal(v.validate(base).ok, true);
  assert.equal(v.validate({...base, subject: 'assistant'}).ok, false);
  for (const key of ['intervals', 'association', 'activity', 'zoneId', 'evidence']) {
    assert.equal(v.validate({...base, data: {...base.data, [key]: 'synthetic-private'}}).ok, false);
  }
});

test('preference sync exposes only its identity and revision, never private library fields', () => {
  const v = validator(), base = fixtures.valid['preference-state'];
  assert.equal(v.validate(base).ok, true);
  for (const field of ['title', 'text', 'entries', 'history']) {
    const message = structuredClone(base); message.data[field] = 'SYNTHETIC_PRIVATE_PREFERENCE';
    assert.equal(v.validate(message).ok, false, `${field} is private content`);
  }
  const wrongSubject = {...base, subject: 'assistant'};
  assert.equal(v.validate(wrongSubject).ok, false);
});

test('core automation definitions admit only their owner, entity and declared fields', () => {
  const v = validator();
  for (const family of ['automation-rule', 'automation-routine', 'automation-settings', 'automation-interrupt-set']) {
    const message = fixtures.valid[family];
    for (const altered of [
      {...message, subject: 'another-entity'},
      {...message, source: 'bunny/modules/synthetic'},
      {...message, data: {...message.data, next: {atMs: 1}}},
    ]) assert.equal(v.validate(altered).ok, false, family);
  }
  const message = structuredClone(fixtures.valid['automation-routine']);
  message.data.actions[0].data.expectedGeneration = {epoch: 'synthetic', sequence: 1};
  assert.equal(v.validate(message).ok, false, 'a stored routine action has no runtime guard');
});

test('a fresh Codex resume uses the local feed and a matching start instant', () => {
  const original = fixtures.valid.lifecycle;
  const identity = {...original.data.identity, provider: 'codex', client: 'local'};
  const unknown = {status: 'unknown'}, turn = {status: 'known', id: 'next'};
  const resume = {startedAtMs: 100};
  const start = {kind: 'turn-started', resume};
  const valid = (event, changes = {}, version = '2.7') => {
    const data = {identity, event, turn, parent: unknown, ordering: unknown, observedAtMs: 100, ...changes};
    return coreValidator().validate({...original, dataschema: 'https://bunny.invalid/events/lifecycle/' + version, subject: sessionEntityId(data.identity), data}).ok;
  };
  assert.equal(valid(start), true);
  for (const kind of ['turn-ended', 'turn-interrupted']) assert.equal(valid({kind, resume}, {observedAtMs: 110}), true);
  for (const invalid of [{kind: 'turn-started'}, {...start, kind: 'attention-resolved'}, {...start, result: 'succeeded'},
    {...start, resume: {startedAtMs: 99}}, {...start, resume: {...resume, prompt: 'excluded'}}]) assert.equal(valid(invalid), false);
  assert.equal(valid({kind: 'turn-ended', resume}, {observedAtMs: 99}), false);
  for (const changes of [{identity: {...identity, client: 'desktop'}}, {identity: {...identity, provider: 'claude', client: 'code'}},
    {turn: unknown}, {parent: {status: 'top-level'}}, {parent: {status: 'known', identity: {...identity, sessionId: 'root'}}},
    {ordering: {status: 'known', authority: identity.sourceId, epoch: 'one', sequence: 1}}, {occurredAtMs: 99}, {title: original.data.title}]) {
    assert.equal(valid(start, changes), false);
  }
  for (const version of ['2.0', '2.2', '2.3', '2.4', '2.5', '2.6']) assert.equal(valid(start, {}, version), false);
});
