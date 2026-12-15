import assert from 'node:assert/strict';
import {syncBuiltinESMExports} from 'node:module';
import {test, type TestContext} from 'node:test';
import {setImmediate} from 'node:timers/promises';
import {bluetooth, type Radio} from '../src/mac/bluetooth.js';

const enrolled = {id: 'sky', field: '01020304', name: 'example', password: 'demo'};

function scan(t: TestContext, deadline = 20_000, onStop?: () => void, onStart?: () => void) {
  t.mock.timers.enable({apis: ['Date', 'setTimeout'], now: 0});
  // Include the adapter's named import from node:timers/promises.
  syncBuiltinESMExports();
  t.after(() => {t.mock.timers.reset(); syncBuiltinESMExports();});
  const calls: string[] = [];
  let report: Parameters<Radio['on']>[1] | undefined;
  const radio: Radio = {
    waitForPoweredOnAsync: () => Promise.resolve(),
    on(_, listener) {report = listener;},
    removeListener(_, listener) {assert.equal(listener, report); report = undefined;},
    startScanningAsync() {calls.push('start'); onStart?.(); return Promise.resolve();},
    stopScanningAsync() {
      assert.equal(report, undefined);
      calls.push('stop');
      onStop?.();
      return Promise.resolve();
    },
  };
  const boundary = new Error('Reached synthetic connection');
  const adapter = bluetooth(radio, enrolled, () => assert.fail('watchdog fired'));
  const result = adapter.connect(deadline).catch((error: unknown) => error);
  return {
    calls, result, boundary,
    async advance(ms: number) {
      await setImmediate();
      t.mock.timers.tick(ms);
      await setImmediate();
    },
    advertise(id = enrolled.id, state = 'disconnected', connectable = true) {
      report?.({
        id, state, connectable,
        advertisement: {manufacturerData: Buffer.from('1102110201020304', 'hex')},
        connectAsync() {calls.push('connect'); return Promise.reject(boundary);},
        disconnectAsync: () => assert.fail('never connected'),
        discoverSomeServicesAndCharacteristicsAsync: () => assert.fail('unexpected service discovery'),
      });
    },
  };
}

void test('a late Sky Lite advertisement reaches one connection in the original scan', async t => {
  const run = scan(t);
  await run.advance(2500);
  await run.advance(800);
  run.advertise();
  await run.advance(1700);
  assert.deepEqual(run.calls, ['start', 'stop', 'connect']);
  assert.equal(await run.result, run.boundary);
});

void test('early reports keep the original discovery time and duplicates connect only once', async t => {
  const run = scan(t);
  await run.advance(100);
  run.advertise();
  run.advertise();
  await run.advance(2399);
  assert.deepEqual(run.calls, ['start']);
  await run.advance(1);
  assert.deepEqual(run.calls, ['start', 'stop', 'connect']);
  assert.equal(await run.result, run.boundary);
});

void test('no report ends the single scan after ten seconds without connecting', async t => {
  const run = scan(t);
  for (let i = 0; i < 3; i++) await run.advance(2500);
  await run.advance(2499);
  assert.deepEqual(run.calls, ['start']);
  await run.advance(1);
  assert.deepEqual(run.calls, ['start', 'stop']);
  assert.match(String(await run.result), /No unique enrolled projector/);
});

void test('a conflict late in the same scan prevents connection', async t => {
  const run = scan(t);
  await run.advance(2500);
  run.advertise();
  await run.advance(2400);
  run.advertise('other');
  await run.advance(100);
  assert.deepEqual(run.calls, ['start', 'stop']);
  assert.match(String(await run.result), /No unique enrolled projector/);
});

for (const [state, connectable] of [['connected', true], ['disconnected', false]] as const) {
  void test('a busy or nonconnectable report ends discovery without retry: ' + state, async t => {
    const run = scan(t);
    await run.advance(100);
    run.advertise(enrolled.id, state, connectable);
    await run.advance(2400);
    assert.deepEqual(run.calls, ['start', 'stop']);
    assert.match(String(await run.result), /Unavailable/);
  });
}

void test('an expired command cannot connect after the scan has stopped', async t => {
  const run = scan(t, 20_000, () => t.mock.timers.setTime(20_001));
  await run.advance(100);
  run.advertise();
  await run.advance(2400);
  assert.deepEqual(run.calls, ['start', 'stop']);
  assert.match(String(await run.result), /Unavailable/);
});

void test('an empty scan leaves time for the session instead of running into the watchdog', async t => {
  const run = scan(t, 12_000);
  await run.advance(2500);
  assert.deepEqual(run.calls, ['start', 'stop']);
  assert.match(String(await run.result), /Unavailable/);
});

void test('a report during slow scan startup cannot bypass the first full window', async t => {
  const run = scan(t, 12_000, undefined, () => {
    t.mock.timers.setTime(2000);
    run.advertise();
  });
  await run.advance(0);
  assert.deepEqual(run.calls, ['start', 'stop']);
  assert.match(String(await run.result), /Unavailable/);
});
