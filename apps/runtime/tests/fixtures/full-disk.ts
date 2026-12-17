// The core on a real full disk (Hub #972), run by full-disk.test.ts inside a user and mount namespace whose small tmpfs
// is mounted at the given directory, so SQLite meets ENOSPC as on a full disk. It starts a runtime with the core on one
// state directory and stops it cleanly, fills the disk, then starts the core again on that directory and for the first
// time on another, sends each an observation, frees the disk and sends each another. It prints one JSON line per step:
// the core's state in health, how the core took each observation, and how it answered a sync.
// For a prior store, also cover an accepted action, a retained capture marker
// and a newly configured synthetic display across explicit stopped preparation and a second capacity loss.
//   node full-disk.js <tmpfs mount> [current|prior]
import assert from 'node:assert/strict';
import {prepareHistoryIndexes, PreparationCapacity} from '../../src/core/history-migration.js';
import {takeExistingLock} from '../../src/core/lock.js';
import {closeSync, writeFileSync, mkdirSync, openSync, rmSync, writeSync} from 'node:fs';
import {join} from 'node:path';
import {openModuleDatabase} from '../../src/state.js';
import type {BunnyModule, Sdk} from '@jimmie-potts/sdk';
import {setGadget} from './gadget.js';
import {CONFIG_SCHEMA, createCoreModule, startRuntime, type CoreHandle, type LogRecord, type Runtime} from '../../src/index.js';
import {IDENTITY, observation, turnStarted} from './agents.js';

const mount = process.argv[2] ?? '';
if (mount === '') throw new Error('usage: full-disk.js <tmpfs mount>');
const print = (line: object): void => { process.stdout.write(`${JSON.stringify(line)}\n`); };
const wait = (ms: number): Promise<void> => new Promise(resolve => { setTimeout(resolve, ms); });

const prior = process.argv[3] === 'prior';
const configFile = join(mount, 'synthetic.json');
let commands = 0;
const gadget: BunnyModule = {manifest: {name: 'gadget', apiVersion: '1.3'}, start: async ({sdk}) => {
  await sdk.respond('bunny.cmd.gadget-set.*', () => {commands++; return {status: 'accepted'};});
}, stop() {}};
const display: BunnyModule = {manifest: {name: 'pixoo', apiVersion: '1.3',
  configure: section => ({config: section, devices: ['desk-display']})}, start: async ({sdk}) => {
  await sdk.serveSync(['device'], () => ({revision: 0, states: []}));
}, stop() {}};
type Hosted = {runtime: Runtime; core: ReturnType<typeof createCoreModule>; pending: () => string | undefined; hook: Sdk; records: LogRecord[]};
async function host(stateDir: string, withDisplay = false): Promise<Hosted> {
  const records: LogRecord[] = [];
  const lent: {sdk?: Sdk} = {};
  const hook = {manifest: {name: 'hook', apiVersion: '1.0'}, start: (context: {sdk: Sdk}) => { lent.sdk = context.sdk; }, stop: () => {}};
  let handle: CoreHandle | undefined;
  const core = createCoreModule({parts: [{start: given => {handle = given; return Promise.resolve();}}]});
  const runtime = await startRuntime({modules: [core, hook, ...(prior && stateDir === kept ? [gadget] : []), ...(withDisplay ? [display] : [])],
    ...(withDisplay ? {configFile} : {}), port: 0, stateDir, log: record => { records.push(record); }});
  if (lent.sdk === undefined) throw new Error('the hook did not start');
  return {runtime, hook: lent.sdk, core, pending: () => handle?.operation('prior-pending')?.status, records};
}
const coreState = (hosted: Hosted): string | undefined => hosted.runtime.health().modules.find(module => module.name === 'core')?.state;
/** How the core answers a sync now: `synced`, or the refusal's code. */
async function synced(hosted: Hosted): Promise<string> {
  const result = await hosted.hook.sync(['session'], () => {}, {timeoutMs: 2000});
  if (result.status !== 'synced') return result.error.error.code;
  await result.copy.close();
  return 'synced';
}
/** How the core took each observation so far, in order: `accepted`, or `rejected/<code>`. */
const taken = (hosted: Hosted): string[] => hosted.records
  .filter(record => record.attributes['bunny.module'] === 'core' && record.event_name === 'message.received')
  .map(record => [record.attributes['bunny.outcome'], record.attributes['bunny.code']].filter(part => part !== undefined).map(String).join('/'));
let sessions = 0;
/**
 * Sends one new session's observation and waits up to 5 s for the core to take it or refuse it; a failed core never does.
 * Its work runs, so a restart's start transaction has a session to mark unconfirmed and needs room to commit (#1865).
 */
async function observe(hosted: Hosted): Promise<void> {
  sessions += 1;
  const before = taken(hosted).length;
  const {key, draft} = observation(turnStarted, Date.now(), {identity: {...IDENTITY, sessionId: `session-full-${String(sessions)}`}});
  await hosted.hook.publish(key, draft);
  for (let waited = 0; taken(hosted).length === before && waited < 5000; waited += 20) await wait(20);
}
function fill(): void {
  const descriptor = openSync(join(mount, 'filler'), 'w');
  const chunk = Buffer.alloc(4096, 1);
  try {
    for (;;) writeSync(descriptor, chunk);
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOSPC')) throw error;
  } finally {
    closeSync(descriptor);
  }
}

const kept = join(mount, 'kept');
const fresh = join(mount, 'fresh');
const first = await host(kept);
await observe(first);
print({step: 'empty-disk', core: coreState(first), taken: taken(first), sync: await synced(first)});
if (prior) {
  writeFileSync(configFile, JSON.stringify({schema: CONFIG_SCHEMA, modules: {pixoo: {}}}), {mode: 0o600});
  const requestId = 'prior-pending';
  assert.deepEqual(await first.core.actions.dispatch({...setGadget(50), requestedBy: 'bunny/parts/operator', requestId}),
    {status: 'accepted', requestId});
}
await first.runtime.stop();
const addedIndexes = ['filter', 'time', 'subject', 'session', 'data_session'].map(suffix => 'core_history_' + suffix);
if (prior) {
  const db = openModuleDatabase(kept, 'core');
  // Simulate a deadline during the outage and an endpoint left by the prior run.
  // No real device, endpoint or capture service participates.
  const deadline = Date.now() + 500;
  db.prepare("UPDATE core_operations SET deadline_at_ms = ?, record = json_set(record, '$.deadlineAtMs', ?) WHERE request_id = 'prior-pending'")
    .run(deadline, deadline);
  db.exec("UPDATE music_capture SET record = json_set(record, '$.endpointId', 'synthetic-input', '$.availability', 'available')");
  for (const name of addedIndexes) db.exec(`DROP INDEX ${name}`);
  db.close();
}
mkdirSync(fresh, {mode: 0o700});
fill();
if (prior) {
  await assert.rejects(prepareHistoryIndexes(kept), PreparationCapacity);
  rmSync(join(mount, 'filler'));
  const refused = await host(kept, true);
  try {
    assert.equal(coreState(refused), 'refused');
    assert.equal(await synced(refused), 'unavailable');
    const page = await refused.core.history.page({});
    assert.ok('error' in page && page.error.code === 'unavailable');
    assert.equal(commands, 1);
  } finally {await refused.runtime.stop();}
  const result = await prepareHistoryIndexes(kept);
  assert.equal(result.built, 5);
  print({step: 'maintenance', built: result.built, commands});
  fill();
}
const restarted = await host(kept, prior);
if (prior) {
  await assert.rejects(takeExistingLock(join(kept, 'modules', 'core.sqlite')), {name: 'AbortError'});
  const inbox = restarted.core.manifest.tools?.find(tool => tool.name === 'inbox');
  assert.ok(inbox);
  const result = await inbox.read({});
  assert.ok('error' in result);
  assert.deepEqual(result.error, {code: 'unavailable', retryable: true, detail: 'the core inbox is unavailable'});
}
await observe(restarted);
print({step: 'restart-full-disk', core: coreState(restarted), taken: taken(restarted), sync: await synced(restarted)});
const started = await host(fresh);
await observe(started);
print({step: 'first-start-full-disk', core: coreState(started), taken: taken(started), sync: await synced(started)});
rmSync(join(mount, 'filler'));
// Past the core's first backoff of 1 s, the next observation opens its owner again.
await wait(1200);
for (const hosted of [restarted, started]) await observe(hosted);
const after = async (hosted: Hosted): Promise<object> => ({core: coreState(hosted), taken: taken(hosted), sync: await synced(hosted)});
print({step: 'room-again', restarted: await after(restarted), started: await after(started)});
if (prior) {
  for (let tries = 0; tries < 250 && restarted.pending() !== 'uncertain'; tries++) await wait(20);
  assert.equal(restarted.pending(), 'uncertain');
  assert.equal(commands, 1);
  const targets = await restarted.hook.sync<{id: string; revision: number; targets: unknown[]}>(
    ['art-targets'], () => {}, {owner: 'bunny/core', timeoutMs: 2000});
  assert.equal(targets.status, 'synced');
  if (targets.status === 'synced') {
    assert.deepEqual(targets.copy.states()[0]?.data.targets, [{target: 'desk-display', kind: 'pixoo'}]);
    await targets.copy.close();
  }
  print({step: 'recovered', action: restarted.pending(), commands, targets: 1});
}
await restarted.runtime.stop();
await started.runtime.stop();
if (prior) {
  const db = openModuleDatabase(kept, 'core');
  assert.equal(db.prepare("SELECT json_extract(record, '$.endpointId') AS endpoint FROM music_capture").get()?.endpoint, null);
  const indexes = db.prepare('PRAGMA index_list(core_history)').all().map(row => row.name);
  db.close();
  for (const name of addedIndexes) assert.ok(indexes.includes(name), name);
}
