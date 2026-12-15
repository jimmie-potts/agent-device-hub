import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {InProcessBus} from '@jimmie-potts/sdk';
import {ModuleHarness} from '@jimmie-potts/sdk/testing';
import {controlKey, helper, schema, settingsResult, settingsState, target, workKey, type Action, type State} from '../src/contract.js';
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
