import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {errorBody} from '@jimmie-potts/event-contracts/v2';
import {InProcessBus} from '@jimmie-potts/sdk';
import {manualClock, ModuleHarness} from '@jimmie-potts/sdk/testing';
import {controlKey, freshMs, helper, libraryControl, schema, settingsResult, settingsState, target, workKey, type Action, type State} from '../src/contract.js';
import {createModule} from '../src/index.js';

void test('only the assigned writer can report a result and restart never replays unfinished changes', async t => {
  const stateDir = await mkdtemp(join(tmpdir(), 'bliss-test-'));
  const bus = new InProcessBus(), core = bus.connect('bunny/core'), mac = bus.connect(helper);
  const start = () => new ModuleHarness(createModule(), {stateDir, bus, section: {configurationRevision: 1}});
  let host = start(), state: State | undefined, work = 0;
  t.after(async () => {await host.stop(); await mac.close(); await core.close(); await rm(stateDir, {recursive: true, force: true});});
  const until = async (ok: () => boolean) => {
    for (let i = 0; i < 300 && !ok(); i++) await wait(10);
    assert.ok(ok());
  };
  const settings = {red: 0, green: 0, blue: 0, stars: 0, motor: 5, brightness: 6, breathing: 0};
  let version = '';
  await core.subscribe<State>('bunny.state.blisslights-state.*', message => {
    state = message.data;
    version = message.dataschema;
  });
  await mac.respond<{action: Action}>(workKey, async command => {
    work++;
    if (command.data.requestId === 'new-read') {
      for (const rotation of ['rotating', 'unknown']) {
        await mac.publish('bunny.event.blisslights-result.sky-lite', {kind: 'occurrence', subject: target,
          type: 'org.bunny.blisslights.result.reported', dataschema: settingsResult,
          data: {requestId: command.data.requestId, result: {rotation, settings, resumable: false, observedAtMs: Date.now()}}},
          {parent: command});
      }
      return {status: 'accepted'};
    }
    const sender = command.data.action === 'refresh' ? mac : core;
    await sender.publish('bunny.event.blisslights-result.sky-lite', {kind: 'occurrence', subject: target,
      type: 'org.bunny.blisslights.result.reported', dataschema: schema('blisslights-result'),
      data: {requestId: command.data.requestId, result: {rotation: 'rotating', resumable: false, observedAtMs: Date.now()}}},
      {parent: command});
    return {status: 'accepted'};
  });
  const send = (action: Action, requestId: string) => core.request(controlKey, {type: 'org.bunny.blisslights.control.requested',
    subject: target, dataschema: schema('blisslights-control'), data: {action, expectedGeneration: state?.generation,
      expectedConfigurationRevision: 1}}, {requestId, timeoutMs: 2000});
  await host.start();
  await until(() => state !== undefined);
  assert.equal((await send('refresh', 'read')).status, 'accepted');
  await until(() => state?.available === true);
  assert.equal((await send('pause', 'change')).status, 'accepted');
  await until(() => work === 2 && state?.pending === true);
  await host.stop();
  host = start();
  await host.start();
  await until(() => state?.uncertain === true && !state.pending);
  assert.equal(version, schema('blisslights-state'));
  assert.equal(state?.reading?.rotation, 'rotating');
  assert.equal(state?.reading?.settings, undefined);
  assert.equal((await send('pause', 'again')).status, 'rejected');
  assert.equal((await send('refresh', 'read')).status, 'rejected');
  assert.equal(work, 2);
  assert.equal((await send('refresh', 'new-read')).status, 'accepted');
  await until(() => state?.available === true && !state.uncertain);
  assert.equal(version, settingsState);
  assert.equal(state?.reading?.rotation, 'unknown');
  assert.deepEqual(state?.reading?.settings, settings);
  assert.equal((await send('pause', 'inactive')).status, 'rejected');
  assert.equal((await send('resume', 'inactive-resume')).status, 'rejected');
  await host.stop();
  host = start();
  await host.start();
  await until(() => state?.available === false);
  assert.deepEqual(state?.reading?.settings, settings);
  host.moduleDatabase()?.exec("CREATE TRIGGER refuse BEFORE INSERT ON requests BEGIN SELECT RAISE(FAIL,'database or disk is full'); END");
  const answer = await send('refresh', 'full');
  assert.equal(answer.status, 'rejected');
  assert.equal(work, 3);
  assert.deepEqual(host.failures, []);
});

void test('Apply binds work to the observed effect and trace, remembers layers and fences an incorrect verification', async t => {
  const stateDir = await mkdtemp(join(tmpdir(), 'bliss-edit-'));
  const bus = new InProcessBus(), core = bus.connect('bunny/core'), mac = bus.connect(helper);
  const host = new ModuleHarness(createModule(), {stateDir, bus, section: {configurationRevision: 1}});
  t.after(async () => {await host.stop(); await mac.close(); await core.close(); await rm(stateDir, {recursive: true, force: true});});
  let state: State | undefined;
  const initial = {red: 100, green: 10, blue: 0, stars: 255, brightness: 2, motor: 8, breathing: 0};
  let physical = initial;
  const layer = {red: 0, green: 0, blue: 0, stars: 255, brightness: 2};
  const seen: string[] = [];
  const traces: string[] = [];
  await core.subscribe<State>('bunny.state.blisslights-state.*', message => {state = message.data;});
  let lastOutcome: unknown;
  await core.subscribe('bunny.event.blisslights-control.*', message => {
    lastOutcome = message.data;
    traces.push(message.traceparent.slice(3, 35));
  });
  await mac.respond<{action: string; expected?: object; lighting?: object; observedAtMs?: number}>(workKey, async command => {
    const {requestId, action, expected, lighting, observedAtMs} = command.data;
    seen.push(requestId);
    traces.push(command.traceparent.slice(3, 35));
    if (requestId === 'replacement') return errorBody('invalid-state');
    if (action === 'apply') {
      assert.match(command.dataschema, /blisslights-work\/2\.1$/);
      assert.deepEqual(expected, physical);
      assert.equal(observedAtMs, state?.reading?.observedAtMs);
      if (requestId === 'stars') assert.deepEqual(lighting, layer);
      physical = {...physical, ...lighting};
      if (requestId === 'wrong') physical.motor++;
    }
    await mac.publish('bunny.event.blisslights-result.sky-lite', {kind: 'occurrence', subject: target,
      type: 'org.bunny.blisslights.result.reported', dataschema: settingsResult,
      data: {requestId, result: {rotation: 'rotating', settings: physical, resumable: false, observedAtMs: Date.now()}}}, {parent: command});
    return {status: 'accepted'};
  });
  const send = (requestId: string, lighting?: object, expectedGeneration = state?.generation, version = lighting ? '2.1' : '2.0') =>
    core.request(controlKey, {type: 'org.bunny.blisslights.control.requested', subject: target,
      dataschema: 'https://bunny.invalid/events/blisslights-control/' + version,
      data: {...(lighting ? {action: 'apply', lighting} : {action: 'refresh'}), expectedGeneration,
        expectedConfigurationRevision: 1}}, {requestId, timeoutMs: 2000});
  async function settled(count: number) {
    for (let i = 0; i < 300 && (!state || state.pending || traces.length < count * 2); i++) await wait(10);
    assert.equal(traces.length, count * 2);
    assert.equal(traces.at(-2), traces.at(-1));
    assert.equal(state?.pending, false);
  }
  await host.start();
  await settled(0);
  assert.equal((await send('read')).status, 'accepted');
  await settled(1);
  const prior = state?.generation;
  for (const [index, fields] of [{stars: 0}, {brightness: 0}, {brightness: 4}, {red: -1}, {motor: 0}].entries())
    assert.equal((await send('bad-' + index, {...layer, ...fields})).status, 'rejected');
  assert.equal((await send('old', layer, prior, '2.0')).status, 'rejected');
  assert.equal((await send('stars', layer)).status, 'accepted');
  await settled(2);
  assert.deepEqual(state?.reading?.settings, {...initial, ...layer});
  assert.deepEqual(state?.previous, {red: 100, green: 10, blue: 0, stars: 255});
  assert.equal((await send('stale', {...layer, red: 128}, prior)).status, 'rejected');
  physical = {...physical, stars: 128};
  assert.equal((await send('external')).status, 'accepted');
  await settled(3);
  assert.equal(state?.previous, undefined);
  assert.equal((await send('replacement', layer)).status, 'accepted');
  await settled(4);
  assert.deepEqual(lastOutcome, {requestId: 'replacement', result: 'failed', evidence: 'none',
    error: {code: 'invalid-state', retryable: false}});
  assert.equal(state?.available, false);
  assert.equal(state?.uncertain, false);
  assert.equal((await send('check')).status, 'accepted');
  await settled(5);
  assert.equal((await send('wrong', layer)).status, 'accepted');
  await settled(6);
  assert.equal(state?.uncertain, true);
  assert.equal((await send('blocked', layer)).status, 'rejected');
  assert.deepEqual(seen, ['read', 'stars', 'external', 'replacement', 'check', 'wrong']);
  assert.deepEqual(host.failures, []);
});

void test('breathing targets bind the current generation and trace and require the exact observed result', async t => {
  const stateDir = await mkdtemp(join(tmpdir(), 'bliss-breath-'));
  const bus = new InProcessBus(), core = bus.connect('bunny/core'), mac = bus.connect(helper);
  const host = new ModuleHarness(createModule(), {stateDir, bus, section: {configurationRevision: 1}});
  t.after(async () => {await host.stop(); await mac.close(); await core.close(); await rm(stateDir, {recursive: true, force: true});});
  let state: State | undefined;
  const initial = {red: 1, green: 0, blue: 56, stars: 17, brightness: 2, motor: 8, breathing: 0};
  const sent: string[] = [], traces: string[] = [];
  await core.subscribe<State>('bunny.state.blisslights-state.*', message => {state = message.data;});
  await core.subscribe('bunny.event.blisslights-control.*', message => {traces.push(message.traceparent.slice(3, 35));});
  await mac.respond<{action: string; enabled?: boolean; expected?: object; observedAtMs?: number}>(workKey, async command => {
    const {requestId, action, expected, enabled, observedAtMs} = command.data;
    sent.push(requestId);
    traces.push(command.traceparent.slice(3, 35));
    if (action !== 'refresh') {
      assert.match(command.dataschema, /blisslights-work\/2\.2$/);
      assert.deepEqual(expected, state?.reading?.settings);
      assert.equal(observedAtMs, state?.reading?.observedAtMs);
    }
    const settings = {...initial, breathing: enabled === true ? 1 : 0};
    if (requestId === 'drift') settings.stars++;
    await mac.publish('bunny.event.blisslights-result.sky-lite', {kind: 'occurrence', subject: target,
      type: 'org.bunny.blisslights.result.reported', dataschema: settingsResult,
      data: {requestId, result: {rotation: enabled === true ? 'unknown' : 'rotating', settings, resumable: false, observedAtMs: Date.now()}}}, {parent: command});
    return {status: 'accepted'};
  });
  const send = (requestId: string, enabled?: unknown, expectedGeneration = state?.generation, version = enabled === undefined ? '2.0' : '2.2') =>
    core.request(controlKey, {type: 'org.bunny.blisslights.control.requested', subject: target,
      dataschema: 'https://bunny.invalid/events/blisslights-control/' + version,
      data: {...(enabled === undefined ? {action: 'refresh'} : {action: 'set-breathing', enabled}),
        expectedGeneration, expectedConfigurationRevision: 1}}, {requestId, timeoutMs: 2000});
  async function settled(count: number) {
    for (let i = 0; i < 300 && (!state || state.pending || traces.length < count * 2); i++) await wait(10);
    assert.equal(traces.length, count * 2);
    assert.equal(traces.at(-2), traces.at(-1));
    assert.equal(state?.pending, false);
  }
  await host.start();
  await settled(0);
  assert.equal((await send('read')).status, 'accepted');
  await settled(1);
  const prior = state?.generation;
  for (const data of [{action: 'delay-on', minutes: 1}, {action: 'cancel-on'}, {action: 'set-limit', enabled: true, minutes: 10},
    {action: 'set-power', enabled: false}, {action: 'set-power', enabled: true},
    {action: 'set-motor', motor: 0}, {action: 'set-motor', motor: 256}, {action: 'set-motor', motor: 8}]) {
    const refused = await core.request(controlKey, {type: 'org.bunny.blisslights.control.requested', subject: target,
      dataschema: 'https://bunny.invalid/events/blisslights-control/' + (['delay-on', 'cancel-on', 'set-limit'].includes(data.action) ? '2.5' : '2.3'),
      data: {...data, expectedGeneration: prior, expectedConfigurationRevision: 1}}, {requestId: 'refused', timeoutMs: 2000});
    assert.equal(refused.status, 'rejected');
  }
  assert.deepEqual(sent, ['read']);
  for (const bad of [1, false, 'yes']) assert.equal((await send('bad-' + bad, bad)).status, 'rejected');
  assert.equal((await send('legacy', true, prior, '2.1')).status, 'rejected');
  assert.equal((await send('start', true)).status, 'accepted');
  await settled(2);
  assert.deepEqual(state?.reading?.settings, {...initial, breathing: 1});
  assert.equal((await send('old', false, prior)).status, 'rejected');
  assert.equal((await send('steady', false)).status, 'accepted');
  await settled(3);
  assert.deepEqual(state?.reading?.settings, initial);
  assert.equal((await send('drift', true)).status, 'accepted');
  await settled(4);
  assert.equal(state?.uncertain, true);
  assert.equal((await send('blocked', true)).status, 'rejected');
  assert.deepEqual(sent, ['read', 'start', 'steady', 'drift']);
  assert.deepEqual(host.failures, []);
});

void test('shipped simulator keeps standby and the exact effect across restart until explicit wake', async t => {
  const {registration} = await import('../src/index.js');
  const stateDir = await mkdtemp(join(tmpdir(), 'bliss-shipped-'));
  const bus = new InProcessBus(), core = bus.connect('bunny/core');
  const start = () => new ModuleHarness(registration.simulate(), {stateDir, bus, section: {configurationRevision: 1}});
  let host = start(), state: State | undefined;
  t.after(async () => {await host.stop(); await core.close(); await rm(stateDir, {recursive: true, force: true});});
  await core.subscribe<State>('bunny.state.blisslights-state.*', message => {state = message.data;});
  async function settled(previous?: number) {
    for (let i = 0; i < 300 && (!state || state.pending || state.revision === previous); i++) await wait(10);
    assert.ok(state && !state.pending);
    assert.notEqual(state.revision, previous);
    return state;
  }
  async function send(requestId: string, data: {action: string; motor?: number; enabled?: boolean}) {
    const previous = state?.revision;
    const dataschema = data.action === 'refresh' ? schema('blisslights-control') : 'https://bunny.invalid/events/blisslights-control/2.3';
    const answer = await core.request(controlKey, {type: 'org.bunny.blisslights.control.requested', subject: target,
      dataschema, data: {...data, expectedGeneration: state?.generation, expectedConfigurationRevision: 1}}, {requestId, timeoutMs: 2000});
    assert.equal(answer.status, 'accepted');
    const current = await settled(previous);
    assert.equal(current.available, true);
    return current.reading;
  }
  await host.start();
  await settled();
  await send('read', {action: 'refresh'});
  const edited = await send('level', {action: 'set-motor', motor: 81});
  assert.equal(edited?.settings?.motor, 81);
  assert.equal((await send('off', {action: 'set-power', enabled: false}))?.powered, false);
  await host.stop();
  state = undefined;
  host = start();
  await host.start();
  assert.equal((await settled()).available, false);
  const after = await send('observe', {action: 'refresh'});
  assert.equal(after?.powered, false);
  assert.deepEqual(after?.settings, edited?.settings);
  const awake = await send('wake', {action: 'set-power', enabled: true});
  assert.equal(awake?.powered, true);
  assert.deepEqual(awake?.settings, edited?.settings);
});

void test('named effects persist without a writer, reject stale replacements and never replay', async t => {
  const stateDir = await mkdtemp(join(tmpdir(), 'sky-library-'));
  const bus = new InProcessBus(), core = bus.connect('bunny/core'), mac = bus.connect(helper);
  const start = () => new ModuleHarness(createModule(), {stateDir, bus, section: {configurationRevision: 1}});
  let host = start(), work = 0;
  let state: State;
  t.after(async () => {await host.stop(); await mac.close(); await core.close(); await rm(stateDir, {recursive: true, force: true});});
  await mac.respond(workKey, () => {work++; return Promise.resolve(errorBody('unavailable'));});
  await core.subscribe<State>('bunny.state.blisslights-state.*', message => {state = message.data;});
  const outcomes: string[] = [];
  await core.subscribe<{requestId: string}>('bunny.event.blisslights-control.*', m => {outcomes.push(m.data.requestId);});
  async function until(ok: () => boolean) {
    for (let i = 0; i < 300 && !ok(); i++) await wait(10);
    assert.ok(ok());
  }
  await host.start();
  await until(() => Boolean(state));
  const lighting = {red: 10, green: 5, blue: 0, stars: 128, brightness: 2};
  const effect = {name: 'Copper', lighting};
  const create = {action: 'save-effect', ...effect};
  const send = (requestId: string, change: object, expectedGeneration = state.generation) =>
    core.request(controlKey, {type: 'org.bunny.blisslights.control.requested', subject: target,
      dataschema: libraryControl,
      data: {expectedGeneration, expectedConfigurationRevision: 1, ...change}}, {requestId, timeoutMs: 2000});
  const generation = () => state.generation;
  const before = generation();
  for (const bad of [{...create, name: ' '}, {...create, name: 'TWILIGHT'}, {...create, lighting: {...lighting, brightness: 0}},
    {...create, lighting: {...lighting, motor: 27}}, {...create, lighting: {...lighting, blue: 256}},
    {...create, expectedConfigurationRevision: 2}]) {
    assert.equal((await send('bad', bad)).status, 'rejected');
  }
  assert.equal((await send('save', create)).status, 'accepted');
  await until(() => outcomes.includes('save'));
  const effects = () => state.effects;
  assert.deepEqual(effects(), [effect]);
  const replace = {...create, action: 'replace-effect', lighting: {...lighting, red: 30}};
  assert.equal((await send('stale', replace, before)).status, 'rejected');
  assert.equal((await send('same', {...create, name: 'copper'})).status, 'rejected');
  assert.equal((await send('update', replace)).status, 'accepted');
  await until(() => outcomes.includes('update'));
  const epoch = generation().epoch;
  await host.stop();
  host = start();
  await host.start();
  await until(() => generation().epoch !== epoch);
  assert.deepEqual(effects(), [{name: effect.name, lighting: replace.lighting}]);
  assert.equal((await send('save', {...create, name: 'Another'})).status, 'rejected');
  assert.equal((await send('remove', {action: 'delete-effect', name: effect.name})).status, 'accepted');
  await until(() => outcomes.includes('remove'));
  assert.deepEqual(effects() ?? [], []);
  host.moduleDatabase()?.exec("CREATE TRIGGER refuse BEFORE INSERT ON lighting_library BEGIN SELECT RAISE(FAIL,'database or disk is full'); END");
  assert.equal((await send('full', create)).status, 'rejected');
  assert.equal(host.moduleDatabase()?.prepare("SELECT id FROM requests WHERE id='full'").get(), undefined);
  assert.deepEqual(effects() ?? [], []);
  assert.equal(work, 0);
});

void test('an effect save preserves observation expiry and stays in its simulator library', async t => {
  const clock = manualClock(Date.now());
  const stateDir = await mkdtemp(join(tmpdir(), 'sky-expiry-'));
  const bus = new InProcessBus({now: () => clock.now()}), core = bus.connect('bunny/core');
  const start = (simulated: boolean) => new ModuleHarness(createModule(simulated ? 'shipped' : undefined),
    {stateDir, bus, section: {configurationRevision: 1}, clock, scheduler: clock.scheduler});
  let host = start(true), state: State | undefined;
  t.after(async () => {await host.stop(); await core.close(); await rm(stateDir, {recursive: true, force: true});});
  await core.subscribe<State>('bunny.state.blisslights-state.*', message => {state = message.data;});
  async function observe(check: (s: State) => boolean) {
    for (let i = 0; i < 300 && (!state || !check(state)); i++) await wait(10);
    assert.ok(state && check(state));
    return state;
  }
  const send = (requestId: string, dataschema: string, data: object) =>
    core.request(controlKey, {type: 'org.bunny.blisslights.control.requested', subject: target, dataschema,
      data: {...data, expectedGeneration: state?.generation, expectedConfigurationRevision: 1}}, {requestId, timeoutMs: 2000});
  await host.start();
  await observe(s => s.simulated);
  assert.equal((await send('refresh', schema('blisslights-control'), {action: 'refresh'})).status, 'accepted');
  const first = await observe(s => s.available);
  const look = {name: 'Dusk', lighting: {red: 5, green: 0, blue: 25, stars: 1, brightness: 1}};
  assert.equal((await send('save', libraryControl, {action: 'save-effect', ...look})).status, 'accepted');
  const saved = await observe(s => s.effects?.length === 1);
  assert.equal(saved.observationRevision, first.observationRevision);
  assert.deepEqual(saved.reading, first.reading);
  const db = host.moduleDatabase();
  assert.ok(db);
  db.exec("CREATE TRIGGER transient BEFORE INSERT ON lighting_library BEGIN SELECT RAISE(FAIL,'database or disk is full'); END");
  assert.equal((await send('full', libraryControl, {action: 'delete-effect', name: look.name})).status, 'rejected');
  db.exec('DROP TRIGGER transient');
  assert.equal(db.prepare("SELECT id FROM requests WHERE id='full'").get(), undefined);
  clock.advance(freshMs);
  const stale = await observe(s => !s.available);
  assert.deepEqual(stale.effects, [look]);
  assert.equal((await send('recover', schema('blisslights-control'), {action: 'refresh'})).status, 'accepted');
  await observe(s => s.available);
  await host.stop();
  host = start(false);
  await host.start();
  assert.equal((await observe(s => !s.simulated)).effects, undefined);
  await host.stop();
  host = start(true);
  await host.start();
  assert.deepEqual((await observe(s => s.simulated)).effects, [look]);
});

void test('tracked simulated timers expire readings, survive restart and preserve the saved lighting', async t => {
  const clock = manualClock(Date.now());
  const stateDir = await mkdtemp(join(tmpdir(), 'sky-timer-'));
  const bus = new InProcessBus({now: () => clock.now()}), core = bus.connect('bunny/core');
  const start = () => new ModuleHarness(createModule('shipped'), {stateDir, bus, section: {configurationRevision: 1},
    clock, scheduler: clock.scheduler});
  let host = start(), state: State | undefined;
  t.after(async () => {await host.stop(); await core.close(); await rm(stateDir, {recursive: true, force: true});});
  await core.subscribe<State>('bunny.state.blisslights-state.*', message => {state = message.data;});
  async function settled(previous = -1) {
    for (let i = 0; i < 300 && (!state || state.pending || state.revision <= previous); i++) await wait(10);
    assert.ok(state && !state.pending && state.revision > previous);
    return state;
  }
  const send = (requestId: string, data: {action: string; enabled?: boolean; minutes?: number}, generation = state?.generation) =>
    core.request(controlKey, {type: 'org.bunny.blisslights.control.requested', subject: target,
      dataschema: schema('blisslights-control').replace('2.0', data.action === 'refresh' ? '2.0' : '2.5'),
      data: {...data, expectedGeneration: generation, expectedConfigurationRevision: 1}}, {requestId, timeoutMs: 2000});
  async function apply(id: string, data: Parameters<typeof send>[1] = {action: 'refresh'}) {
    const previous = state?.revision;
    assert.equal((await send(id, data)).status, 'accepted');
    const current = await settled(previous);
    assert.ok(current.available && current.reading);
    return current.reading;
  }
  await host.start();
  await settled();
  const initial = await apply('read');
  const old = state?.generation;
  const armed = await apply('arm', {action: 'set-limit', enabled: true, minutes: 1});
  assert.equal(armed.timers?.startedAtMs, clock.now());
  assert.equal(armed.timers?.minutes, 1);
  assert.equal((await send('stale', {action: 'set-limit', enabled: false, minutes: 10}, old)).status, 'rejected');
  assert.equal((await send('invalid', {action: 'delay-on', minutes: 1})).status, 'rejected');
  const revision = state?.revision;
  clock.advance(60_000);
  assert.equal((await settled(revision)).available, false);
  assert.equal((await send('late', {action: 'delay-on', minutes: 1})).status, 'rejected');
  assert.equal((await apply('off')).powered, false);
  await apply('wake', {action: 'delay-on', minutes: 1});
  const wake = clock.now() + 60_000;
  await host.stop();
  clock.advance(61_000);
  state = undefined;
  host = start();
  await host.start();
  await settled();
  const on = await apply('observe');
  assert.equal(on.powered, true);
  assert.equal(on.timers?.startedAtMs, wake);
  assert.equal(on.timers?.wakeAtMs, null);
  assert.deepEqual(on.settings, initial.settings);
  const observed = (await settled()).revision;
  clock.advance(59_000);
  assert.equal((await settled(observed)).available, false);
  assert.equal((await apply('ended')).powered, false);
});
