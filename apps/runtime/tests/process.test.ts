// The runtime as a service process, run in a child process as the service manager would run it: the shipped entry
// point with its module list and with zero modules, errors that escape to the process, and the event-loop lag check that makes the service
// manager restart the whole runtime when the process itself is stuck.
import assert from 'node:assert/strict';
import {spawn, type ChildProcess} from 'node:child_process';
import {once} from 'node:events';
import {existsSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {access, chmod, mkdir, readFile, stat, symlink, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import type {TestContext} from 'node:test';
import {fileURLToPath} from 'node:url';
import {connectRemote} from '@jimmie-potts/sdk';
import {UsageError, holdRuntimeLease, parseArguments, shippedModules, type LogRecord} from '../src/index.js';
import {SPANS_FILE, readSpanFile} from '../src/span-file.js';
import {writeSimulatedConfiguration} from './fixtures/simulated.js';
import {edgeConfig, entry, health, it, stateDir, waitFor} from './support.js';

const MAIN = fileURLToPath(new URL('../src/main.js', import.meta.url));
const FIXTURE = fileURLToPath(new URL('./fixtures/process.js', import.meta.url));
const SLOW_LOAD = fileURLToPath(new URL('./fixtures/slow-load.js', import.meta.url));

type Exit = {code: number | null; signal: NodeJS.Signals | null};
type Spawned = {child: ChildProcess; records: () => LogRecord[]; stdout: () => string; exited: Promise<Exit>};
type Launched = Spawned & {url: string};

/**
 * Starts a runtime process. It is killed after the test if it is still running. With `ipc`, it has an IPC channel, as a
 * verification supervisor's child does; the service manager and the container start it without one. With `home`, the
 * process gets that home, under which its default state directory lies.
 */
function spawnRuntime(context: TestContext, script: string, args: readonly string[], {ipc = false, home}: {ipc?: boolean; home?: string} = {}): Spawned {
  const child = spawn(process.execPath, [script, ...args], {
    stdio: ipc ? ['ignore', 'pipe', 'pipe', 'ipc'] : ['ignore', 'pipe', 'pipe'], ...(home === undefined ? {} : {env: {...process.env, HOME: home}}),
  });
  const exited = once(child, 'exit').then(([code, signal]) => ({code: code as number | null, signal: signal as NodeJS.Signals | null}));
  context.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); });
  let stderr = '';
  let stdout = '';
  child.stderr?.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk; });
  child.stdout?.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk; });
  const records = (): LogRecord[] => stderr.split('\n').slice(0, -1).filter(line => line.startsWith('{')).map(line => JSON.parse(line) as LogRecord);
  return {child, records, stdout: () => stdout, exited};
}

it('process log polling waits for a complete line and retains every completed record', async context => {
  const runtime = spawnRuntime(context, '--eval', [String.raw`
    const held = setInterval(() => {}, 1000);
    process.on('SIGTERM', () => {
      process.stderr.write(',"attributes":{}}\n{"event_name":"fixture.third","attributes":{}}\n');
      clearInterval(held);
    });
    process.stderr.write('{"event_name":"fixture.first","attributes":{}}\n{"event_name":"fixture.second"');
  `]);
  const stderr = runtime.child.stderr;
  assert.ok(stderr);
  await once(stderr, 'data');
  assert.deepEqual(runtime.records(), [{event_name: 'fixture.first', attributes: {}}]);
  const completed = once(stderr, 'data');
  runtime.child.kill('SIGTERM');
  await completed;
  assert.deepEqual(await runtime.exited, {code: 0, signal: null});
  assert.deepEqual(runtime.records(), [
    {event_name: 'fixture.first', attributes: {}},
    {event_name: 'fixture.second', attributes: {}},
    {event_name: 'fixture.third', attributes: {}},
  ]);
});

/** The longest a runtime gets to come up, or to reach its fixture's kill. */
const START_BOUND_MS = 15_000;
/** The longest a running runtime gets to act on something it already holds, and to stop on SIGTERM. */
const STORED_BOUND_MS = 10_000;
const STOP_BOUND_MS = 5000;
/**
 * The budget of a test that kills a runtime and starts it twice more, above the sum of its phases' bounds: three starts,
 * the wait for the stored messages and two stops. On the slower hosted Linux runners these tests took up to 19.8 s
 * against the old 20 s budget, or ran out of it, while a test with one start and stop took up to 7.9 s (Hub #1455). A
 * phase that hangs still fails at its own bound, by name.
 */
const KILL_AND_RESTART_BUDGET_MS = 70_000;
/**
 * The budget of the lease test, above the sum of its phases' bounds: the first start, the second runtime's refusal, which
 * starts it too, and the first one's stop. Under load the first start took up to 10.9 s and the refusal up to 8.6 s, and
 * the test ran out of the 20 s default in two of ten runs (Hub #1521).
 */
const LEASE_BUDGET_MS = 40_000;
/**
 * The budget of the --record-spans test, above the sum of its phases' bounds: two starts, each with the wait for the
 * driver's command and the stop. Under load a start took up to 11.2 s, the command 0.2 s and the stop 0.3 s, and the test
 * ran out of the 20 s default in two of ten runs (Hub #1521).
 */
const RECORD_SPANS_BUDGET_MS = 65_000;

/** Waits for `condition`, failing with the phase's name and the process's last records when it does not hold in time. */
async function phase(runtime: Spawned, condition: () => boolean, timeoutMs: number, name: string): Promise<void> {
  try {
    await waitFor(condition, timeoutMs, name);
  } catch {
    assert.fail(`timed out after ${timeoutMs} ms waiting for ${name}; the last records: ${runtime.records().slice(-8).map(record => record.event_name).join(', ')}`);
  }
}

/** Starts a runtime process and waits for its ready line. */
async function launch(context: TestContext, script: string, args: readonly string[], name = 'the ready line', spawnOptions: {ipc?: boolean} = {}): Promise<Launched> {
  const spawned = spawnRuntime(context, script, args, spawnOptions);
  const exitedEarly = spawned.exited.then(exit => assert.fail(`exited before ready: ${JSON.stringify(exit)} ${JSON.stringify(spawned.records())}`));
  await Promise.race([phase(spawned, () => spawned.stdout().includes('\n'), START_BOUND_MS, name), exitedEarly]);
  const ready = JSON.parse(spawned.stdout().split('\n')[0] ?? '') as {event: string; url: string};
  assert.equal(ready.event, 'runtime.ready');
  return {...spawned, url: ready.url};
}

/** How the process ended, once it has, within `timeoutMs`. */
async function exitOf(runtime: Spawned, timeoutMs: number, name: string): Promise<Exit> {
  await phase(runtime, () => runtime.child.exitCode !== null || runtime.child.signalCode !== null, timeoutMs, name);
  return runtime.exited;
}

const recorded = (runtime: Spawned, event: string): boolean => runtime.records().some(record => record.event_name === event);

/**
 * Each shipped device module, which the shipped runtime refuses while no configuration gives it a section (Hub #919), at
 * the module API version its manifest declares.
 */
const UNCONFIGURED = shippedModules.slice(1).map(factory => ({
  name: factory.name, apiVersion: factory.simulate().manifest.apiVersion, state: 'refused', healthy: false, syncRestarts: 0,
  reason: {code: 'not-found', detail: 'the configuration has no section for this module'},
}));

it('the shipped runtime starts the core, refuses each device module that has no configuration, serves health and stops cleanly on SIGTERM', async context => {
  const runtime = await launch(context, MAIN, ['--port', '0', '--state-dir', await stateDir(context)]);
  const {status, body} = await health(runtime.url);
  assert.equal(status, 200);
  assert.equal(body.status, UNCONFIGURED.length === 0 ? 'ok' : 'degraded');
  assert.deepEqual(body.modules, [{name: 'core', apiVersion: '1.3', state: 'running', healthy: true, syncRestarts: 0, serves: ['session', 'operation', 'inbox-item', 'mode', 'beam-library', 'lighting-layout', 'playback-layout', 'apartment-zones', 'home-layout', 'power-limit', 'art-schedule', 'art-targets', 'automation-rule', 'automation-routine', 'automation-settings', 'automation-interrupt-set', 'art-show-effects', 'music-capture-state', 'music-lighting-state']}, ...UNCONFIGURED]);
  runtime.child.kill('SIGTERM');
  assert.deepEqual(await runtime.exited, {code: 0, signal: null});
  assert.ok(runtime.records().some(record => record.event_name === 'runtime.stopped'));
});

it('the shipped runtime runs every shipped module with --simulate and each factory\'s simulated section', async context => {
  const dir = await stateDir(context);
  const config = await writeSimulatedConfiguration(join(dir, 'config'), shippedModules);
  const runtime = await launch(context, MAIN, ['--port', '0', '--state-dir', join(dir, 'state'), '--simulate', '--config', config]);
  const {body} = await health(runtime.url);
  assert.deepEqual(body.modules.map(module => [module.name, module.state]), shippedModules.map(({name}) => [name, 'running']));
  assert.equal(body.status, 'ok');
  // The device modules all serve the shared device family, each for its own devices (#967): none is refused it.
  assert.deepEqual(body.modules.filter(module => module.serves?.includes('device') === true).map(module => module.name), ['lifx', 'tidbyt', 'pixoo', 'nanoleaf', 'wemo', 'reachy-mini', 'microduck', 'blisslights', 'roborock', 'volcano']);
  runtime.child.kill('SIGTERM');
  assert.deepEqual(await runtime.exited, {code: 0, signal: null});
  assert.deepEqual(runtime.records().filter(record => record.severity_number >= 17).map(record => record.event_name), [], 'no error record');
});

// One test per refusal: each process loads the whole runtime before it reads its arguments. Under load that took 4.9 s
// at the median and up to 8.5 s, so five in one test ran out of the 20 s default in each of ten runs (Hub #1521).
for (const args of [[], ['--port', 'eighty'], ['--port', '70000'], ['--port', '0', '--lag-limit-ms', '0'], ['--port', '0', '--unknown']]) {
  it(`the entry point refuses missing or malformed arguments (${args.length === 0 ? 'none' : args.join(' ')})`, async context => {
    const child = spawn(process.execPath, [MAIN, ...args, '--state-dir', await stateDir(context)], {stdio: ['ignore', 'ignore', 'pipe']});
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk; });
    const [code] = await once(child, 'exit') as [number | null];
    assert.equal(code, 2, args.join(' '));
    assert.match(stderr, /usage: /, args.join(' '));
  });
}

it('errors that escape two modules stop only those modules, and the process keeps serving', async context => {
  const runtime = await launch(context, FIXTURE, ['escaping', '--port', '0', '--state-dir', await stateDir(context)]);
  await waitFor(async () => (await health(runtime.url)).body.modules.filter(module => module.state === 'failed').length === 2, 5000, 'two failures');
  const {body} = await health(runtime.url);
  for (const name of ['thrower', 'rejecter']) {
    assert.deepEqual(entry(body, name).reason, {code: 'internal', detail: 'an error escaped the module'}, name);
  }
  assert.equal(entry(body, 'steady').state, 'running');
  runtime.child.kill('SIGTERM');
  assert.deepEqual(await runtime.exited, {code: 0, signal: null});
});

it('an error that no module raised exits with a failure, for the service manager to restart the runtime', async context => {
  const runtime = await launch(context, FIXTURE, ['runtime-error', '--port', '0', '--state-dir', await stateDir(context)]);
  assert.deepEqual(await runtime.exited, {code: 1, signal: null});
  const fatal = runtime.records().find(record => record.event_name === 'runtime.failed');
  assert.equal(fatal?.severity_text, 'FATAL');
  const {['exception.message']: message, ['exception.stacktrace']: stack, ['bunny.exception.redacted_count']: redacted, ...decision} = fatal.attributes;
  assert.deepEqual(decision, {'error.type': 'RangeError', 'error.code': 'EFIXTURE', 'bunny.provenance': 'source', 'bunny.exception.truncated': false}, 'the type and code');
  // The fault record carries the filtered message and stack (profile 1.7): the URL keeps its host, its token is replaced.
  assert.equal(message, 'a bug outside every module, quoting http://device.invalid/?token=[redacted]');
  assert.match(String(stack), /^RangeError: a bug outside every module, quoting http:\/\/device\.invalid\/\?token=\[redacted\]\n {4}at /);
  assert.equal(redacted, 2);
  assert.equal(JSON.stringify(runtime.records()).includes('token=secret'), false);
});

it('an abort listener that throws or rejects stays with its own module, on a handler error, a failed start and the runtime\'s stop', async context => {
  const runtime = await launch(context, FIXTURE, ['abort-listeners', '--port', '0', '--state-dir', await stateDir(context)]);
  const failedAll = async (): Promise<boolean> => (await health(runtime.url)).body.modules.filter(module => module.state === 'failed').length === 4;
  await waitFor(failedAll, 5000, 'the four failures');
  // Each failed module's abort listener has raised its error and the runtime has placed it: after the module's stop, as an
  // error of that module. A listener's error blamed on another flow would have failed that module first.
  const placed = (): string[] => runtime.records().filter(record => record.event_name === 'runtime.module.error-after-stop').map(record => String(record.attributes['bunny.module'])).sort();
  await phase(runtime, () => placed().length >= 4, 5000, 'the four abort listeners\' errors');
  assert.deepEqual(placed(), ['handler-rejects', 'handler-throws', 'start-rejects', 'start-throws'], 'each listener\'s error stays with its own module');
  const {body} = await health(runtime.url);
  for (const name of ['handler-throws', 'handler-rejects']) assert.deepEqual(entry(body, name).reason, {code: 'internal', detail: 'a handler threw'}, name);
  for (const name of ['start-throws', 'start-rejects']) assert.deepEqual(entry(body, name).reason, {code: 'internal', detail: 'start failed'}, name);
  for (const name of ['publisher', 'stop-throws', 'stop-rejects', 'steady']) assert.equal(entry(body, name).state, 'running', `${name} is not blamed`);
  runtime.child.kill('SIGTERM');
  assert.deepEqual(await runtime.exited, {code: 0, signal: null}, 'abort listeners that fail during the runtime\'s stop do not fail the process');
  assert.equal(recorded(runtime, 'runtime.failed'), false);
});

it('a signal during startup stops the runtime cleanly once the module starts settle', async context => {
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    const runtime = spawnRuntime(context, FIXTURE, ['slow-start', '--port', '0', '--state-dir', await stateDir(context)]);
    await waitFor(() => recorded(runtime, 'runtime.started'), 5000, 'the health server');
    runtime.child.kill(signal);
    assert.deepEqual(await runtime.exited, {code: 0, signal: null}, signal);
    assert.ok(recorded(runtime, 'fixture.stopped'), `${signal}: the slow module was stopped`);
    assert.equal(runtime.stdout(), '', `${signal}: no ready line`);
  }
});

it('a pause of the whole process longer than the lag limit does not restart the runtime', async context => {
  // A 1000 ms limit checks every 250 ms; a 3 s pause, like a VM paused while its host sleeps, outlasts it threefold.
  const runtime = await launch(context, FIXTURE, ['quiet', '--port', '0', '--state-dir', await stateDir(context), '--lag-limit-ms', '1000']);
  runtime.child.kill('SIGSTOP');
  await new Promise(resolve => { setTimeout(resolve, 3000); });
  runtime.child.kill('SIGCONT');
  await new Promise(resolve => { setTimeout(resolve, 1500); });
  assert.equal((await health(runtime.url)).status, 200);
  assert.equal(runtime.child.signalCode, null, 'a stopped and continued process is not stuck');
  runtime.child.kill('SIGTERM');
  assert.deepEqual(await runtime.exited, {code: 0, signal: null});
  assert.equal(recorded(runtime, 'runtime.stuck'), false);
});

it('a stuck event loop is detected, and the process is killed for the service manager to restart', async context => {
  const runtime = await launch(context, FIXTURE, ['stuck', '--port', '0', '--state-dir', await stateDir(context), '--lag-limit-ms', '300']);
  assert.equal((await health(runtime.url)).status, 200, 'health answers before the loop sticks');
  const began = performance.now();
  assert.deepEqual(await runtime.exited, {code: null, signal: 'SIGKILL'});
  assert.ok(performance.now() - began < 5000, 'killed soon after the limit');
  const stuck = runtime.records().find(record => record.event_name === 'runtime.stuck');
  assert.equal(stuck?.severity_text, 'FATAL');
  assert.equal(stuck.attributes['bunny.lag.limit_ms'], 300);
});

it('a busy spell shorter than the lag limit does not restart the runtime', async context => {
  const runtime = await launch(context, FIXTURE, ['busy', '--port', '0', '--state-dir', await stateDir(context), '--lag-limit-ms', '1000']);
  await new Promise(resolve => { setTimeout(resolve, 1500); });
  assert.equal((await health(runtime.url)).status, 200);
  assert.equal(runtime.child.exitCode, null);
  runtime.child.kill('SIGTERM');
  assert.deepEqual(await runtime.exited, {code: 0, signal: null});
  assert.equal(runtime.records().some(record => record.event_name === 'runtime.stuck'), false);
});

it('a burst of 600 module messages at the default lag limit reaches history while the runtime stays up', async context => {
  const runtime = await launch(context, FIXTURE, ['burst', '--port', '0', '--state-dir', await stateDir(context)]);
  const taken = (): number => runtime.records().filter(record => record.event_name === 'message.received' && record.attributes['bunny.module'] === 'core' &&
    record.attributes['bunny.participant'] === 'bunny/modules/burster' && record.attributes['bunny.outcome'] === 'accepted').length;
  const died = runtime.exited.then(exit => assert.fail(`the runtime exited during the burst: ${JSON.stringify(exit)}`));
  await Promise.race([waitFor(() => taken() === 600, 60_000, 'all 600 in history'), died]);
  assert.equal(recorded(runtime, 'runtime.stuck'), false);
  assert.equal((await health(runtime.url)).status, 200, 'and it still serves');
  runtime.child.kill('SIGTERM');
  assert.deepEqual(await runtime.exited, {code: 0, signal: null});
});

it('the entry point imports only the launcher, so its signal handlers come before the rest of the runtime loads', async () => {
  const source = await readFile(MAIN, 'utf8');
  const imports = [...source.matchAll(/^import\s.*?from\s+'([^']+)';/gm)].map(match => match[1]);
  assert.deepEqual(imports, ['./launch.js']);
});

// One test per process: from the signal to the exit, a process that waits took up to 10.5 s under load, so three in one
// test ran out of the 20 s default in six of ten runs (Hub #1521).
for (const [mode, signal] of [['wait', 'SIGTERM'], ['wait', 'SIGINT'], ['block', 'SIGTERM']] as const) {
  it(`a signal while the runtime still loads stops it with exit 0, before it creates any state (${mode} ${signal})`, async context => {
    const dir = join(await stateDir(context), 'state');
    const runtime = spawnRuntime(context, SLOW_LOAD, [mode, '--port', '0', '--state-dir', dir]);
    await waitFor(() => recorded(runtime, 'fixture.loading'), 5000, 'the load to begin');
    runtime.child.kill(signal);
    assert.deepEqual(await runtime.exited, {code: 0, signal: null}, `${mode} ${signal}`);
    await assert.rejects(access(dir), `${mode} ${signal}: no state was created`);
    assert.equal(runtime.stdout(), '', `${mode} ${signal}: no ready line`);
  });
}

for (const [name, code] of [
  ['relative', 'state-dir-relative'],
  ['mount', 'state-dir-mount'],
  ['checkout', 'state-dir-checkout'],
  ['link', 'state-dir-link'],
  ['dangling', 'state-dir-link'],
  ['file', 'state-dir-not-directory'],
  ['shared', 'state-dir-not-private'],
] as const) {
  it(`a refused state directory (${name}) names its reason in runtime.failed`, async context => {
    // The checkout and file refusals quote their path. The SDK redacts a run of 40 or more path characters that holds
    // letters and digits and no dot, as an opaque token; macOS temporary paths (/private/var/folders/<id>/T/...) form
    // one, Linux's /tmp does not. A dot in the root's name ends every such run, so the zero-redaction check below sees
    // only the refusal's own text on any host.
    const root = await stateDir(context, 'bunny-runtime.');
    const checkout = join(root, 'checkout');
    await mkdir(join(checkout, '.git'), {recursive: true});
    await mkdir(join(root, 'real'), {mode: 0o700});
    await symlink(join(root, 'real'), join(root, 'link'));
    await symlink(join(root, 'nowhere'), join(root, 'dangling'));
    await writeFile(join(root, 'file'), '');
    await mkdir(join(root, 'shared'), {mode: 0o750});
    // Keep this invalid fixture non-private even when the runner uses umask 077.
    await chmod(join(root, 'shared'), 0o750);
    const paths = {
      relative: 'relative/state', mount: `/mnt/bunny-runtime-test-${process.pid}/state`,
      checkout: join(checkout, 'state'), link: join(root, 'link', 'state'),
      dangling: join(root, 'dangling'), file: join(root, 'file'), shared: join(root, 'shared'),
    };
    const dir = paths[name];
    const runtime = spawnRuntime(context, MAIN, ['--port', '0', '--state-dir', dir]);
    assert.deepEqual(await runtime.exited, {code: 1, signal: null}, dir);
    const fatal = runtime.records().find(record => record.event_name === 'runtime.failed');
    const {['exception.message']: message, ['exception.stacktrace']: stack, ['bunny.exception.redacted_count']: redacted, ...decision} = fatal?.attributes ?? {};
    assert.deepEqual(decision, {'error.type': 'RuntimeError', 'error.code': code, 'bunny.provenance': 'source', 'bunny.exception.truncated': false}, dir);
    assert.ok(typeof message === 'string' && message.startsWith('the state directory'), `${dir}: the refusal's own fixed text`);
    assert.ok(typeof stack === 'string' && stack.startsWith('RuntimeError: '), dir);
    assert.equal(redacted, 0, dir);
  });
}

it('a health port already in use names its reason in the runtime.failed record', async context => {
  const blocker = createServer();
  await new Promise<void>(resolve => { blocker.listen({host: '127.0.0.1', port: 0}, resolve); });
  context.after(() => { blocker.close(); });
  const {port} = blocker.address() as AddressInfo;
  const runtime = spawnRuntime(context, MAIN, ['--port', String(port), '--state-dir', join(await stateDir(context), 'state')]);
  assert.deepEqual(await runtime.exited, {code: 1, signal: null});
  assert.equal(runtime.records().find(record => record.event_name === 'runtime.failed')?.attributes['error.code'], 'EADDRINUSE');
});

for (const scenario of ['lamp-crash', 'lamp-crash-delayed']) it(`an outcome committed before a kill between commit and publish is taken exactly once after the restart, then forgotten once acknowledged, and the command is never sent again (${scenario})`, async context => {
  // Hub #882: the lamp's outbox holds the outcome across the kill; the core keeps the outcome in its own history.
  const dir = await stateDir(context);
  const args = ['--port', '0', '--state-dir', dir];
  const of = (runtime: Spawned, module: string, event: string): LogRecord[] =>
    runtime.records().filter(record => record.attributes['bunny.module'] === module && record.event_name === event);
  const taken = (runtime: Spawned): LogRecord[] => of(runtime, 'core', 'message.received')
    .filter(record => record.attributes['bunny.message.kind'] === 'outcome' && record.attributes['bunny.outcome'] === 'accepted');

  const crashed = spawnRuntime(context, FIXTURE, [scenario, ...args]);
  assert.deepEqual(await exitOf(crashed, START_BOUND_MS, 'the kill after the lamp\'s commit'), {code: null, signal: 'SIGKILL'});
  assert.equal(of(crashed, 'lamp', 'command.executing').length, 1, 'the lamp had the command once');
  assert.equal(of(crashed, 'core', 'message.received').length, 0, 'nothing was published before the kill');

  const restarted = await launch(context, FIXTURE, ['lamp-restart', ...args], 'the ready line after the kill');
  assert.equal(of(restarted, 'lamp', 'outbox.republished')[0]?.attributes['bunny.outbox.republished_count'], 3, 'the state, the occurrence and the outcome');
  await phase(restarted, () => of(restarted, 'lamp', 'outbox.acknowledged').length > 0, STORED_BOUND_MS, 'the core\'s acknowledgment');
  restarted.child.kill('SIGTERM');
  assert.deepEqual(await exitOf(restarted, STOP_BOUND_MS, 'the restarted runtime to stop'), {code: 0, signal: null});
  const [outcome] = taken(restarted);
  assert.equal(taken(restarted).length, 1);
  assert.equal(outcome?.attributes['bunny.request.id'], 'req-crash');
  assert.equal(of(restarted, 'lamp', 'outbox.acknowledged')[0]?.attributes['bunny.message.id'], outcome?.attributes['bunny.message.id']);
  assert.equal(of(restarted, 'lamp', 'command.executing').length, 0, 'no command was sent again');

  // Acknowledged, the outcome is forgotten: the next start sends nothing again, and the core takes nothing more.
  const again = await launch(context, FIXTURE, ['lamp-restart', ...args], 'the ready line of the last start');
  again.child.kill('SIGTERM');
  assert.deepEqual(await exitOf(again, STOP_BOUND_MS, 'the last start to stop'), {code: 0, signal: null});
  assert.equal(of(again, 'lamp', 'outbox.republished')[0]?.attributes['bunny.outbox.republished_count'], 0);
  assert.equal(of(again, 'core', 'message.received').length, 0, 'exactly once across all three runs');
  assert.equal(of(again, 'lamp', 'command.executing').length, 0);
}, KILL_AND_RESTART_BUDGET_MS);

for (const signal of ['SIGTERM', 'SIGINT']) it(`the lamp driver stays silent after startup cancellation ${signal}`, async context => {
  const runtime = spawnRuntime(context, FIXTURE, [`lamp-cancel-${signal}`, '--port', '0', '--state-dir', await stateDir(context)]);
  const closed = once(runtime.child, 'close');
  assert.deepEqual(await exitOf(runtime, START_BOUND_MS, `startup cancellation ${signal}`), {code: 0, signal: null});
  await closed;
  assert.equal(runtime.stdout(), '', 'cancellation during startup emits no ready line');
  assert.ok(recorded(runtime, 'runtime.started'));
  assert.ok(recorded(runtime, 'runtime.stopped'));
  for (const name of ['runtime.command.admitted', 'command.executing', 'command.completed']) {
    assert.equal(recorded(runtime, name), false, `startup cancellation causes no ${name}`);
  }
  assert.equal(runtime.records().some(record => record.event_name.endsWith('.failed')), false, 'the waiting callback causes no post-stop failure');
});

it('a kill between the core\'s commit and its publish loses and duplicates nothing: the restart sends each stored message once', async context => {
  // Hub #831: the core's outbox holds the session's state and occurrence across the kill.
  const dir = await stateDir(context);
  const args = ['--port', '0', '--state-dir', dir];
  const of = (runtime: Spawned, module: string, event: string): LogRecord[] =>
    runtime.records().filter(record => record.attributes['bunny.module'] === module && record.event_name === event);
  const heard = (runtime: Spawned, outcome: string): string[] => of(runtime, 'listener', 'message.received')
    .filter(record => record.attributes['bunny.outcome'] === outcome).map(record => String(record.attributes['bunny.message.id']));

  const crashed = spawnRuntime(context, FIXTURE, ['core-crash', ...args]);
  assert.deepEqual(await exitOf(crashed, START_BOUND_MS, 'the kill after the core\'s commit'), {code: null, signal: 'SIGKILL'});
  assert.deepEqual(heard(crashed, 'accepted'), [], 'nothing was published before the kill');
  const database = new DatabaseSync(join(dir, 'modules', 'core.sqlite'), {readOnly: true});
  const stored = database.prepare('SELECT id, kind FROM bunny_outbox ORDER BY seq').all().map(row => ({...row}) as {id: string; kind: string});
  const committed = (database.prepare('SELECT revision FROM core_sessions').get() as {revision: number} | undefined)?.revision;
  database.close();
  assert.deepEqual(stored.map(row => row.kind), ['state', 'occurrence'], 'the session and its attention-raised, committed and unpublished');
  assert.ok((committed ?? 0) > 0);

  const restarted = await launch(context, FIXTURE, ['core-restart', ...args], 'the ready line after the kill');
  await phase(restarted, () => heard(restarted, 'accepted').length >= 2, STORED_BOUND_MS, 'the stored messages');
  restarted.child.kill('SIGTERM');
  assert.deepEqual(await exitOf(restarted, STOP_BOUND_MS, 'the restarted runtime to stop'), {code: 0, signal: null});
  const ids = heard(restarted, 'accepted');
  for (const {id} of stored) assert.equal(ids.filter(heardId => heardId === id).length, 1, `${id} went out once, with its stored id`);
  assert.deepEqual(heard(restarted, 'duplicate'), [], 'nothing twice');

  // Published, they are gone from the outbox: the next start sends none of them again.
  const again = await launch(context, FIXTURE, ['core-restart', ...args], 'the ready line of the last start');
  again.child.kill('SIGTERM');
  assert.deepEqual(await exitOf(again, STOP_BOUND_MS, 'the last start to stop'), {code: 0, signal: null});
  assert.equal(heard(again, 'accepted').filter(id => stored.some(row => row.id === id)).length, 0);
}, KILL_AND_RESTART_BUDGET_MS);

it('a core that fails ends the runtime with a failure exit, so the service manager restarts it whole', async context => {
  // A store the core cannot read: the core's start fails, and with it the runtime.
  const dir = await stateDir(context);
  await mkdir(join(dir, 'modules'), {mode: 0o700});
  const file = join(dir, 'modules', 'core.sqlite');
  const database = new DatabaseSync(file);
  database.exec('CREATE TABLE core_sessions (id TEXT PRIMARY KEY, revision INTEGER NOT NULL, generation INTEGER NOT NULL, session TEXT NOT NULL) STRICT; INSERT INTO core_sessions VALUES (\'session\', 1, 1, \'not a session\')');
  database.close();
  await chmod(file, 0o600);
  const runtime = spawnRuntime(context, MAIN, ['--port', '0', '--state-dir', dir]);
  assert.deepEqual(await runtime.exited, {code: 1, signal: null});
  const failed = runtime.records().find(record => record.event_name === 'runtime.module.failed');
  assert.deepEqual([failed?.attributes['bunny.module'], failed?.attributes['bunny.phase']], ['core', 'start']);
  const fatal = runtime.records().find(record => record.event_name === 'runtime.failed');
  assert.deepEqual([fatal?.attributes['error.type'], fatal?.attributes['error.code'], fatal?.severity_text], ['RuntimeError', 'core-failed', 'FATAL']);
  assert.equal(runtime.stdout(), '', 'no ready line');
});

it('a second runtime on the same state directory cannot take the core\'s lease: its core fails, and it exits, while the first serves on', async context => {
  const dir = await stateDir(context);
  const first = await launch(context, MAIN, ['--port', '0', '--state-dir', dir]);
  const second = spawnRuntime(context, MAIN, ['--port', '0', '--state-dir', dir]);
  assert.deepEqual(await exitOf(second, START_BOUND_MS, 'the second runtime\'s refusal'), {code: 1, signal: null}, 'refused: the first keeps the core\'s database to itself (Hub #972)');
  assert.equal(second.records().find(record => record.event_name === 'runtime.failed')?.attributes['error.code'], 'core-failed');
  const report = await health(first.url);
  assert.equal(entry(report.body, 'core').state, 'running');
  first.child.kill('SIGTERM');
  assert.deepEqual(await exitOf(first, STOP_BOUND_MS, 'the first runtime to stop'), {code: 0, signal: null});
}, LEASE_BUDGET_MS);

it('an offline tool that holds the runtime\'s lease stops a runtime from starting: its core fails at the lease, and it exits', async context => {
  const dir = await stateDir(context);
  // The tool's lease, as the Pixoo or Nanoleaf migration holds it while it runs (Hub #931).
  const lease = await holdRuntimeLease(dir);
  context.after(() => lease.release());
  const runtime = spawnRuntime(context, MAIN, ['--port', '0', '--state-dir', dir]);
  assert.deepEqual(await exitOf(runtime, START_BOUND_MS, 'the refusal at the lease'), {code: 1, signal: null}, 'the core waited for the lease and failed');
  assert.equal(runtime.records().find(record => record.event_name === 'runtime.failed')?.attributes['error.code'], 'core-failed');
  assert.equal(runtime.stdout(), '', 'no ready line');
}, LEASE_BUDGET_MS);

it('the shipped entry point runs with --simulate and --edge, and a remote part with a run grant reaches the edge', async context => {
  const reader = {source: 'bunny/parts/reader', token: `tok_SYNTHETIC835_${randomBytes(16).toString('hex')}`, scopes: ['read'] as const};
  const {config} = await edgeConfig(context, [reader]);
  const runtime = await launch(context, MAIN, ['--port', '0', '--state-dir', await stateDir(context), '--config', config, '--simulate', '--edge']);
  const remote = await connectRemote({url: runtime.url, source: reader.source, token: reader.token});
  await remote.close();
  const started = runtime.records().find(record => record.event_name === 'runtime.started');
  assert.deepEqual([started?.attributes['bunny.simulate'], started?.attributes['bunny.edge']], [true, true]);
  runtime.child.kill('SIGTERM');
  assert.deepEqual(await runtime.exited, {code: 0, signal: null});
  assert.equal(runtime.records().some(record => JSON.stringify(record).includes('tok_SYNTHETIC835')), false, 'no token reaches a log record');
});

it('a SIGHUP while the runtime still starts is kept, and the credentials reload once the gateway serves', async context => {
  const reader = {source: 'bunny/parts/reader', token: `tok_SYNTHETIC835_${randomBytes(16).toString('hex')}`, scopes: ['read'] as const};
  const {config} = await edgeConfig(context, [reader]);
  const runtime = spawnRuntime(context, FIXTURE, ['slow-start', '--port', '0', '--state-dir', await stateDir(context), '--config', config, '--edge']);
  await waitFor(() => recorded(runtime, 'runtime.started'), 5000, 'the health server');
  runtime.child.kill('SIGHUP');
  await waitFor(() => runtime.stdout().includes('\n'), 15_000, 'the ready line');
  await waitFor(() => recorded(runtime, 'runtime.edge.reloaded'), 5000, 'the reload');
  const records = runtime.records();
  const reloads = records.filter(record => record.event_name === 'runtime.edge.reloaded');
  assert.deepEqual(reloads.map(record => record.attributes['bunny.outcome']), ['succeeded']);
  const served = records.findIndex(record => record.event_name === 'runtime.edge.serving');
  assert.ok(served >= 0 && served < records.findIndex(record => record.event_name === 'runtime.edge.reloaded'), 'the reload came once the gateway served');
  runtime.child.kill('SIGTERM');
  assert.deepEqual(await runtime.exited, {code: 0, signal: null});
});

it('--edge refuses a configuration without its edge section and a credential that acts as the core or a module, naming the reason in runtime.failed', async context => {
  const token = (): string => randomBytes(32).toString('base64url');
  const cases: readonly (readonly [readonly string[] | undefined, string])[] = [
    [undefined, 'edge-config-missing'], [['bunny/parts/reader', 'bunny/core'], 'edge-credential-source'], [['bunny/modules/lamp'], 'edge-credential-source'],
  ];
  for (const [sources, code] of cases) {
    const config = sources === undefined ? [] : ['--config', (await edgeConfig(context, sources.map(source => ({source, token: token()})))).config];
    const runtime = spawnRuntime(context, MAIN, ['--port', '0', '--state-dir', await stateDir(context), ...config, '--edge']);
    assert.deepEqual(await runtime.exited, {code: 1, signal: null}, code);
    assert.equal(runtime.records().find(record => record.event_name === 'runtime.failed')?.attributes['error.code'], code, code);
    assert.equal(runtime.stdout(), '', 'no ready line');
  }
});

for (const [name, code] of [
  ['relative', 'config-relative'],
  ['missing', 'config-missing'],
  ['shared', 'config-not-private'],
  ['broken', 'config-invalid'],
  ['linked', 'config-link'],
] as const) {
  it(`an untrusted configuration file (${name}) names its reason in runtime.failed`, async context => {
    const root = await stateDir(context);
    const valid = JSON.stringify({schema: 'runtime-config/1.0', modules: {}});
    const write = async (name: string, text: string, mode = 0o600): Promise<string> => {
      await writeFile(join(root, name), text, {mode});
      await chmod(join(root, name), mode);
      return join(root, name);
    };
    const good = await write('config.json', valid);
    const paths = {
      relative: 'relative/config.json', missing: join(root, 'missing.json'),
      shared: await write('shared.json', valid, 0o644), broken: await write('broken.json', '{'),
      linked: join(root, 'linked.json'),
    };
    await symlink(good, paths.linked);
    const file = paths[name];
    const runtime = spawnRuntime(context, MAIN, ['--port', '0', '--state-dir', await stateDir(context), '--config', file]);
    assert.deepEqual(await runtime.exited, {code: 1, signal: null}, file);
    const {['exception.message']: message, ['exception.stacktrace']: stack, ['bunny.exception.redacted_count']: redacted, ...decision} =
      runtime.records().find(record => record.event_name === 'runtime.failed')?.attributes ?? {};
    assert.deepEqual(decision, {'error.type': 'RuntimeError', 'error.code': code, 'bunny.provenance': 'source', 'bunny.exception.truncated': false}, file);
    assert.ok(typeof message === 'string' && message.startsWith('the configuration file') && typeof stack === 'string' && redacted === 0, `${file}: the refusal's own fixed text`);
    assert.equal(runtime.stdout(), '', `${file}: no ready line`);
  });
}

it('--config reads a private configuration file, serves health and stops cleanly', async context => {
  const root = await stateDir(context);
  const good = join(root, 'config.json');
  await writeFile(good, JSON.stringify({schema: 'runtime-config/1.0', modules: {}}), {mode: 0o600});
  await chmod(good, 0o600);
  const runtime = await launch(context, MAIN, ['--port', '0', '--state-dir', await stateDir(context), '--config', good]);
  // The file names no module, so the core and optional text companion run; configured device modules are refused for want of their sections.
  assert.deepEqual((await health(runtime.url)).body.modules.slice(1), UNCONFIGURED);
  assert.equal(entry((await health(runtime.url)).body, 'core').state, 'running');
  runtime.child.kill('SIGTERM');
  assert.deepEqual(await runtime.exited, {code: 0, signal: null});
});

it('an error that escapes every module carrying a secret a module read leaves that secret out of runtime.failed', async context => {
  // The reviewer's case: an error code copied from a credential, thrown by a listener on an emitter outside every module.
  const secret = 'tok_SYNTHETIC919';
  const dir = await stateDir(context);
  await writeFile(join(dir, 'token'), `${secret}\n`, {mode: 0o600});
  await chmod(join(dir, 'token'), 0o600);
  await writeFile(join(dir, 'config.json'), JSON.stringify({schema: 'runtime-config/1.0', modules: {leaker: {secrets: {token: join(dir, 'token')}}}}), {mode: 0o600});
  await chmod(join(dir, 'config.json'), 0o600);
  const runtime = spawnRuntime(context, FIXTURE, ['secret-escape', '--port', '0', '--state-dir', await stateDir(context), '--config', join(dir, 'config.json')]);
  assert.deepEqual(await runtime.exited, {code: 1, signal: null}, 'an error outside every module is the runtime\'s own failure');
  const fatal = runtime.records().find(record => record.event_name === 'runtime.failed');
  const {['exception.message']: message, ['exception.stacktrace']: stack, ['bunny.exception.redacted_count']: redacted, ...decision} = fatal?.attributes ?? {};
  assert.deepEqual(decision, {'error.type': 'Error', 'bunny.provenance': 'source', 'bunny.exception.truncated': false}, 'the record is written, without the code that holds the secret');
  assert.equal(message, 'the device refused [redacted]', 'the secret the module read is replaced in the message');
  assert.match(String(stack), /^Error: the device refused \[redacted\]\n/);
  assert.equal(redacted, 2);
  assert.equal(runtime.records().some(record => JSON.stringify(record).includes(secret)), false, 'no record holds the secret');
  assert.equal(runtime.stdout().includes(secret), false);
});

it('--record-spans keeps the runtime\'s spans in a private file of the state directory, and without it there is none', async context => {
  for (const record of [true, false]) {
    const dir = await stateDir(context);
    const runtime = await launch(context, FIXTURE, ['lamp-driven', '--port', '0', '--state-dir', dir, ...(record ? ['--record-spans'] : [])]);
    await waitFor(() => runtime.records().some(entry => entry.event_name === 'command.completed' && entry.attributes['bunny.request.id'] === 'req-crash'), 10_000, 'the driver\'s command');
    runtime.child.kill('SIGTERM');
    assert.deepEqual(await exitOf(runtime, STOP_BOUND_MS, 'the runtime to stop'), {code: 0, signal: null});
    if (record) {
      assert.equal((await stat(join(dir, SPANS_FILE))).mode & 0o777, 0o600);
      const names = readSpanFile(dir).lines.map(line => (JSON.parse(line) as {resourceSpans: {scopeSpans: {spans: {name: string}[]}[]}[]}).resourceSpans[0]?.scopeSpans[0]?.spans[0]?.name);
      assert.ok(['bunny.command.request', 'bunny.command.execute', 'bunny.device.call'].every(name => names.includes(name)), `the spans are in the file: ${names.join(',')}`);
    } else {
      await assert.rejects(stat(join(dir, SPANS_FILE)), 'the installed default writes no span file');
    }
  }
}, RECORD_SPANS_BUDGET_MS);

it('--record-spans is a flag with no value, and the usage line names it', () => {
  assert.equal(parseArguments(['--port', '0']).recordSpans, false);
  assert.equal(parseArguments(['--port', '0', '--record-spans']).recordSpans, true);
  assert.throws(() => parseArguments(['--port', '0', '--record-spans', 'yes']), /unexpected argument|positional/i);
});

// Hub #1709: a test clock is a programmatic input from the verification run's child only. No argument names one, the
// installed entry points pass none, and the process refuses one outside a simulated test run under a supervisor.
const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
/** Where the `test-clock` fixture scenario's clock stands (tests/fixtures/process.ts). */
const TEST_CLOCK_START = '2001-02-03T04:05:06.000Z';

it('no argument selects a clock: parseArguments refuses each with a usage error, and the shipped entry point exits 2', async context => {
  for (const args of [['--clock'], ['--clock', 'virtual'], ['--clock=virtual'], ['--test-clock'], ['--virtual-clock'], ['--scheduler', 'manual'], ['--monotonic', '0']]) {
    assert.throws(() => parseArguments(['--port', '0', ...args]), UsageError, args.join(' '));
  }
  const runtime = spawnRuntime(context, MAIN, ['--port', '0', '--state-dir', await stateDir(context), '--clock', 'virtual']);
  assert.deepEqual(await exitOf(runtime, START_BOUND_MS, 'the usage exit'), {code: 2, signal: null});
  assert.equal(runtime.stdout(), '');
  assert.deepEqual(runtime.records(), []);
});

it('the installed entry points construct and pass no clock, scheduler or monotonic clock', async () => {
  // The service manager runs src/main.js, which runs runMain through launch.ts with the factories of modules.ts, whose
  // core takes no options; the container runs deploy/container/entrypoint.mjs. None of them may name a clock: a test
  // clock reaches the runtime only from the verification child (verify/child.ts).
  for (const file of ['apps/runtime/src/main.ts', 'apps/runtime/src/launch.ts', 'apps/runtime/src/modules.ts', 'deploy/container/entrypoint.mjs']) {
    const source = await readFile(join(ROOT, file), 'utf8');
    assert.doesNotMatch(source, /clock|scheduler|monotonic/i, `${file} names a clock`);
  }
});

/** The `test-clock` fixture's arguments for a simulated test run with an edge, less the one condition `leave` names. */
async function testClockArguments(context: TestContext, leave?: '--simulate' | '--edge' | 'test' | '--state-dir'): Promise<string[]> {
  const {config} = await edgeConfig(context, []);
  return [
    '--port', '0', ...(leave === '--state-dir' ? [] : ['--state-dir', await stateDir(context)]), '--config', config,
    '--environment', leave === 'test' ? 'production' : 'test', ...(leave === '--simulate' ? [] : ['--simulate']), ...(leave === '--edge' ? [] : ['--edge']),
  ];
}

for (const [name, leave, ipc, text] of [
  ['the production environment', 'test', true, 'a test clock needs --environment test'],
  ['no --simulate', '--simulate', true, 'a test clock needs --simulate'],
  ['no --edge', '--edge', true, 'a test clock needs --edge'],
  ['no IPC channel', undefined, false, 'a test clock needs an IPC channel'],
  // Hub #1710: an IPC channel alone does not prove the verification supervisor, so the default state directory is refused.
  ['the default state directory', '--state-dir', true, 'a test clock needs a --state-dir of its own'],
] as const) {
  it(`a test clock with ${name} exits 1 with one runtime.failed record, before any module starts or any port is bound`, async context => {
    // The process's home is a private directory, so its default state directory is never the one of this host's user.
    const home = await stateDir(context);
    const runtime = spawnRuntime(context, FIXTURE, ['test-clock', ...await testClockArguments(context, leave)], {ipc, home});
    assert.deepEqual(await exitOf(runtime, START_BOUND_MS, 'the refusal'), {code: 1, signal: null});
    // The only record is the refusal: no runtime.started, which comes once the listener is bound, and no module record.
    assert.deepEqual(runtime.records().map(record => record.event_name), ['runtime.failed']);
    const {['exception.message']: message, ['exception.stacktrace']: stack, ['bunny.exception.redacted_count']: redacted, ...decision} =
      runtime.records()[0]?.attributes ?? {};
    assert.deepEqual(decision, {'error.type': 'RuntimeError', 'error.code': 'invalid-state', 'bunny.provenance': 'source', 'bunny.exception.truncated': false});
    assert.equal(message, text, 'the missing condition\'s own fixed text');
    assert.ok(typeof stack === 'string' && stack.startsWith('RuntimeError: '));
    assert.equal(redacted, 0);
    assert.equal(runtime.stdout(), '', 'no ready line');
    assert.equal(existsSync(join(home, '.local')), false, 'nothing is created under the default state directory');
  });
}

it('a test clock in a simulated test run with an edge and an IPC channel reaches the runtime, whose records follow it', async context => {
  const runtime = await launch(context, FIXTURE, ['test-clock', ...await testClockArguments(context)], 'the ready line', {ipc: true});
  const started = runtime.records().find(record => record.event_name === 'runtime.started');
  assert.equal(started?.timestamp, TEST_CLOCK_START, 'the runtime\'s records take the test clock\'s time');
  runtime.child.kill('SIGTERM');
  assert.deepEqual(await exitOf(runtime, STOP_BOUND_MS, 'the runtime to stop'), {code: 0, signal: null});
  assert.equal(recorded(runtime, 'fixture.timer'), false, 'the module timer is on the test clock, which never moved');
});

it('with no clock given, a module timer fires in real time on the runtime\'s default scheduler', async context => {
  // The one real-clock check of this wiring: a 20 ms timer, awaited as a condition with the start bound as its limit.
  const runtime = await launch(context, FIXTURE, ['timer', '--port', '0', '--state-dir', await stateDir(context)]);
  await phase(runtime, () => recorded(runtime, 'fixture.timer'), START_BOUND_MS, 'the module timer');
  runtime.child.kill('SIGTERM');
  assert.deepEqual(await exitOf(runtime, STOP_BOUND_MS, 'the runtime to stop'), {code: 0, signal: null});
});
