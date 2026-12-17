import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {existsSync} from 'node:fs';
import {test} from 'node:test';
import {checkDesktop, desktopCoverage, isDesktopExecutionHelper, type DesktopLaunch} from '../src/read-receipts/codex-dock.js';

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

void test('only a positively recognized direct execution helper may accompany the observed server', () => {
  const helper = '184 181 S ' + binary;
  const check = (probe: () => boolean, ...rows: string[]) =>
    desktopCoverage(rows.join('\n'), application, native, probe);
  const never = (): never => assert.fail('unexpected process lookup');
  const known = () => true;
  assert.equal(check(known, app, observed, child, helper), 'observing');
  assert.equal(check(known, app, '182 181 S BunnyPublished', helper, child), 'published');
  assert.equal(check(() => false, app, observed, child, helper), 'degraded');
  assert.equal(check(never, app, observed, child), 'observing');
  assert.equal(check(never, app, observed, helper), 'degraded');
  assert.equal(check(never, app, observed, child, helper, '185 181 S ' + native), 'degraded');
  assert.equal(check(never, app, observed, child, '184 181 S node', '185 184 S ' + binary), 'degraded');
  assert.equal(check(never, app, observed, child, '184 182 S ' + binary), 'degraded');
  assert.equal(check(never, app, observed, child, '184 181 Z ' + binary), 'degraded');
  assert.equal(check(never, app, observed, child, '184 181 T ' + binary), 'degraded');
});

void test('the Mac role filter returns only a unique execution helper under the exact parent', {skip: process.platform !== 'darwin'}, async () => {
  const executable = binary.replace('Test with spaces', 'Test [1]+ with spaces');
  const parent = String(process.pid);
  const flags = ['--concurrent-requests', '4', '--remote', 'example://local', '--environment-id', 'test-environment-123'];
  // A shell waiting on stdin gives pgrep a disposable process with controlled
  // arguments. No app launch, real environment ID or server is needed.
  const run = async (args: string[], verify: (pid: string) => void | Promise<void>) => {
    const child = spawn('/bin/sh', ['-c', 'fixture=yes;cat;:', ...args], {argv0: executable, timeout: 10000});
    const exit = once(child, 'exit');
    try {
      await once(child, 'spawn');
      await verify(String(child.pid));
    } finally {
      child.stdin.end();
      await exit;
    }
  };
  const valid = ['exec-server', ...flags];
  await run(valid, async pid => {
    assert.equal(isDesktopExecutionHelper(parent, pid, executable), existsSync('/Library/Developer/CommandLineTools/usr/bin/python3'));
    assert.equal(isDesktopExecutionHelper(parent, parent, executable), false);
    assert.equal(isDesktopExecutionHelper(pid, pid, executable), false);
    assert.equal(isDesktopExecutionHelper(parent, pid, executable.replace('[1]+', '1')), false);
    await run(valid, () => assert.equal(isDesktopExecutionHelper(parent, pid, executable), false));
  });
  for (const args of [[valid.join(' ')], ['app-server', ...flags], ['app-server', ...valid], [...valid, 'extra'], [...valid.slice(0, -1), 'app-server']]) {
    await run(args, pid => assert.equal(isDesktopExecutionHelper(parent, pid, executable), false));
  }
});
