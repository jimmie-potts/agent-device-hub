import assert from 'node:assert/strict';
import {test} from 'node:test';
import {checkDesktop, desktopCoverage, type DesktopLaunch} from '../src/read-receipts/codex-dock.js';

const bundle = '/Applications/Test with spaces.app';
const application = bundle + '/Contents/MacOS/Test';
const native = bundle + '/Contents/Resources/codex-cli/bin/codex';
const binary = bundle + '/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex';
const target = {application, bundle, native, selection: {CODEX_CLI_PATH: '/reviewed/observer'}};
const app = ' 181 1 S    ' + application;
const observed = ' 182 181 S+ BunnyObserving';
const child = '183 182 S   ' + binary;
const coverage = (...rows: string[]) => desktopCoverage(rows.join('\n'), application, native);

void test('only an initialized direct observer and its running bundled server indicate coverage', () => {
  assert.equal(coverage(app, observed, child, '901 3 S BunnyPublished'), 'observing');
  assert.equal(coverage(app, '182 181 S BunnyPublished', '183 182 S ' + native), 'published');
  for (const rows of [
    [], [app], [app, observed], [app, '183 181 S ' + native], [app, observed, child, '184 181 S ' + binary],
    [app, observed, child, '184 182 S ' + native], [app, observed, child, '101 1 S ' + application],
    [app, observed, child, '184 181 S BunnyDegraded'], [app, '182 181 S BunnyDegraded', child],
    [app, '182 181 S BunnyPublish', child], [app, '182 181 S BunnyObserving --extra', child],
    [app, '182 181 Z+ BunnyObserving', child], [app, observed, '183 182 Z ' + native],
    [app, observed, child + '-other'], [app + '-old', observed, child], ['201 1 S ' + application, observed, child],
  ]) assert.equal(coverage(...rows), 'degraded');
});

void test('the native shim keeps bin/.. in the Mac process name for both the selected and competing servers', () => {
  const actual = bundle + '/Contents/Resources/codex-cli/bin/../CodexCLI.app/Contents/MacOS/codex';
  const shim = '183 182 S ' + actual;
  assert.equal(coverage(app, observed, shim), 'observing');
  assert.equal(coverage(app, '182 181 S BunnyPublished', shim), 'published');
  assert.equal(coverage(app, observed, child, '184 181 S ' + actual), 'degraded');
  assert.equal(coverage(app, observed, shim, '184 181 S ' + binary), 'degraded');
  assert.equal(coverage(app, observed, shim.replace('/bin/..', '/other/..')), 'degraded');
  assert.equal(coverage(app, observed, shim + '-other'), 'degraded');
});

void test('a suspended application, observer or native server cannot report publication', () => {
  const ready = [app, '182 181 S+ BunnyPublished', child];
  for (const state of ['R', 'I', 'S', 'U']) {
    assert.equal(coverage(...ready.map(row => row.replace(' S', ' ' + state))), 'published');
  }
  for (const state of ['T', 'Z', '?']) {
    for (const index of [0, 1, 2]) {
      assert.equal(coverage(...ready.map((row, i) => i === index ? row.replace(' S', ' ' + state) : row)), 'degraded');
    }
  }
});

void test('a second server under an untitled sibling makes only that application ambiguous', () => {
  const sibling = '184 181 S node';
  const server = '185 184 S ' + native;
  assert.equal(coverage(app, observed, child, sibling, server), 'degraded');
  assert.equal(coverage(app, observed, child, '184 181 T node', server), 'degraded');
  assert.equal(coverage(app, observed, child, '184 901 S node', server), 'observing');
  assert.equal(coverage(app, observed, sibling, server), 'degraded');
});

void test('one activation per click waits briefly for initialization and never retries a running singleton', async () => {
  let clock = 0, clicks = 0, scans = 0;
  const host = {
    activate(selected: DesktopLaunch) { assert.deepEqual(selected, target); clicks++; return true; },
    inspect() { scans++; return clock >= 1000 ? 'observing' as const : 'degraded' as const; },
    pause() { clock += 250; return Promise.resolve(); },
    now: () => clock,
  };
  assert.deepEqual(await checkDesktop(target, false, host), {launch: 'not-requested', coverage: 'degraded'});
  assert.deepEqual([clicks, scans, clock], [0, 1, 0]);
  assert.deepEqual(await checkDesktop(target, true, host), {launch: 'accepted', coverage: 'observing'});
  assert.deepEqual([clicks, clock], [1, 1000]);
  assert.deepEqual(await checkDesktop(target, true, host), {launch: 'accepted', coverage: 'observing'});
  assert.deepEqual([clicks, clock], [2, 1000]);
  const bypass = {...host, inspect: () => 'degraded' as const};
  assert.deepEqual(await checkDesktop(target, true, bypass), {launch: 'accepted', coverage: 'degraded'});
  assert.deepEqual([clicks, clock], [3, 7000]);
});

void test('launch failure and unsupported normal starts remain distinguishable without claiming enrollment', async () => {
  const host = {
    activate: () => false, inspect: () => assert.fail('unavailable observer'),
    pause: () => Promise.resolve(), now: () => 0,
  };
  assert.deepEqual(await checkDesktop(target, true, host), {launch: 'unavailable', coverage: 'degraded'});
  assert.deepEqual(await checkDesktop({application, bundle, native}, true, {...host, activate: () => true}),
    {launch: 'accepted', coverage: 'degraded'});
});
