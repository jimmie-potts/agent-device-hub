import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {it, type TestContext} from 'node:test';
import {createCoreModule, startRuntime} from '../src/index.js';
import {prepareHistoryIndexes, PreparationCapacity} from '../src/core/history-migration.js';
import {takeLock} from '../src/core/lock.js';
import {HistoryPreparationRequired} from '../src/core/history-indexes.js';
import {History} from '../src/core/history.js';
import {openModuleDatabase} from '../src/state.js';
import {fixture, stateDir} from './support.js';

async function prior(context: TestContext): Promise<string> {
  const root = await stateDir(context);
  const db = openModuleDatabase(root, 'core');
  try {
    const history = new History(db);
    db.prepare(`INSERT INTO core_history(at_ms, revision, kind, source, type, subject, record, origin, origin_seq)
      VALUES (123, 1, 'operation', 'bunny/core', 'example', 'demo', '{}', ?, 1)`).run(history.origin);
    db.exec('DROP INDEX core_history_time');
  } finally {db.close();}
  return root;
}

void it('ordinary startup refuses unprepared history without building the missing index', async context => {
  const root = await prior(context);
  const core = createCoreModule();
  const runtime = await startRuntime({modules: [core], stateDir: root, port: 0, log: () => {}, onCoreFailure: () => {}});
  try {
    assert.equal(runtime.health().modules[0]?.state, 'refused');
    const page = await core.history.page({});
    assert.ok('error' in page && page.error.code === 'unavailable');
  } finally {await runtime.stop();}
  const db = openModuleDatabase(root, 'core');
  try {
    assert.equal(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='core_history_time'").get(), undefined);
    assert.equal(db.prepare('SELECT origin_seq FROM core_history').get()?.origin_seq, 1);
  } finally {db.close();}
});

void it('contention, a pending restore and insufficient memory leave work for an explicit stopped attempt', async context => {
  const root = await prior(context);
  const lease = await takeLock(join(root, 'modules', 'core.sqlite'), AbortSignal.abort());
  try {await assert.rejects(prepareHistoryIndexes(root), {name: 'AbortError'});} finally {lease.release();}
  const {writeFile, unlink} = await import('node:fs/promises');
  const pending = join(root, '.restore-pending');
  await writeFile(pending, 'pending', {mode: 0o600});
  await assert.rejects(prepareHistoryIndexes(root), HistoryPreparationRequired);
  await unlink(pending);
  const memory = context.mock.method(process, 'availableMemory', () => 1);
  try {await assert.rejects(prepareHistoryIndexes(root), PreparationCapacity);} finally {memory.mock.restore();}
  const cli = fileURLToPath(new URL('../../bin/prepare-history.mjs', import.meta.url));
  const limited = spawnSync(process.execPath, ['--import=data:text/javascript,process.availableMemory%3D()%3D%3E1', cli, root], {encoding: 'utf8'});
  assert.equal(limited.status, 1);
  assert.match(limited.stderr, /Check free disk after backup/);
  for (const built of [1, 0]) {
    const attempt = spawnSync(process.execPath, [cli, root], {encoding: 'utf8'});
    assert.equal(attempt.status, 0, attempt.stderr);
    assert.equal((JSON.parse(attempt.stdout) as {built: number}).built, built);
  }
  const runtime = await startRuntime({modules: [createCoreModule()], stateDir: root, port: 0, log: () => {}});
  try {assert.equal(runtime.health().modules[0]?.state, 'running');} finally {await runtime.stop();}
});

void it('an index with a matching name and wrong expression is neither trusted nor replaced', async context => {
  const root = await prior(context);
  const db = openModuleDatabase(root, 'core');
  try {db.exec('CREATE INDEX core_history_time ON core_history(subject)');} finally {db.close();}
  await assert.rejects(prepareHistoryIndexes(root), HistoryPreparationRequired);
  const check = openModuleDatabase(root, 'core');
  try {assert.equal(check.prepare('PRAGMA index_info(core_history_time)').get()?.name, 'subject');} finally {check.close();}
});

for (const phase of ['during', 'committed', 'failed verification']) {
  void it(`an interrupted preparation (${phase}) rechecks the WAL and does only missing work`, async context => {
    const root = await prior(context);
    const db = openModuleDatabase(root, 'core');
    try {db.exec('DROP INDEX core_history_filter; DROP TRIGGER core_history_index_signals; DROP TABLE core_history_signal_receipts');} finally {db.close();}
    const child = `
      import {DatabaseSync} from 'node:sqlite';
      const [url, root, phase] = process.argv.slice(1);
      const {prepareHistoryIndexes} = await import(url);
      const {default: assert} = await import('node:assert/strict');
      const exec = DatabaseSync.prototype.exec;
      let indexing = false;
      DatabaseSync.prototype.exec = function(sql) {
        exec.call(this, sql);
        if (sql.startsWith('CREATE TABLE core_history_signal_receipts')) indexing = true;
        if (!indexing) return;
        if (phase === 'failed verification') {
          if (sql === 'COMMIT') exec.call(this, 'DROP INDEX core_history_time');
        } else if (phase === 'during' || sql === 'COMMIT') process.kill(process.pid, 'SIGKILL');
      };
      if (phase === 'failed verification') await assert.rejects(prepareHistoryIndexes(root), /prepare-history/);
      else await prepareHistoryIndexes(root);`;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', child, '--',
      new URL('../src/core/history-migration.js', import.meta.url).href, root, phase], {encoding: 'utf8'});
    if (phase === 'failed verification') assert.equal(result.status, 0, result.stderr);
    else assert.equal(result.signal, 'SIGKILL', result.stderr);
    assert.equal((await prepareHistoryIndexes(root)).built, phase === 'during' ? 3 : phase === 'committed' ? 0 : 1);
    const checked = openModuleDatabase(root, 'core');
    try {
      assert.equal(checked.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok');
      assert.equal(checked.prepare('SELECT origin_seq FROM core_history').get()?.origin_seq, 1);
    } finally {checked.close();}
  });
}

void it('an unbound runtime never starts peers or opens SQLite while a stopped owner holds the lease', async context => {
  const root = await prior(context);
  const lock = await takeLock(join(root, 'modules', 'core.sqlite'), AbortSignal.abort());
  let opened = false, peerStarted = false;
  const peer = fixture('peer', () => {peerStarted = true;});
  const core = createCoreModule();
  const module = {...core, start: (ctx: Parameters<typeof core.start>[0]) => core.start({...ctx, database: () => {
    opened = true;
    return ctx.database();
  }})};
  try {
    const runtime = await startRuntime({modules: [module, peer], stateDir: root, port: 0, log: () => {}, onCoreFailure: () => {}});
    try {
      assert.notEqual(runtime.health().modules[0]?.state, 'running');
      assert.equal(opened, false);
      assert.equal(peerStarted, false);
    } finally {await runtime.stop();}
  } finally {lock.release();}
});

void it('the standalone host holds the same lease through peer startup and teardown', async t => {
  const root = await stateDir(t);
  const file = join(root, 'modules', 'core.sqlite');
  const probes: string[] = [];
  const probe = async (phase: string): Promise<void> => {
    const other = await takeLock(file, AbortSignal.abort()).catch((error: unknown) => {
      if (error instanceof DOMException && error.name === 'AbortError') probes.push(phase);
      else throw error;
    });
    other?.release();
  };
  const peer = fixture('peer', () => probe('start'));
  peer.stop = () => probe('stop');
  const runtime = await startRuntime({modules: [peer, createCoreModule()], stateDir: root, port: 0, log: () => {}});
  try {assert.equal(runtime.health().modules.every(module => module.state === 'running'), true);}
  finally {await runtime.stop();}
  assert.deepEqual(probes, ['start', 'stop']);
  (await takeLock(file, AbortSignal.abort())).release();
});

void it('conflicting receipt table, trigger and index names cannot hide a second schema object', async context => {
  for (const conflict of [
    'CREATE TRIGGER core_history_signal_receipts BEFORE INSERT ON core_history_signal_receipts BEGIN SELECT RAISE(IGNORE); END',
    'CREATE TABLE core_history_index_signals (id INTEGER)',
    'CREATE UNIQUE INDEX synthetic_unique ON core_history_signal_receipts(seq)',
    'CREATE UNIQUE INDEX synthetic_unique ON core_history_signal_receipts(received_ms)',
    'CREATE TRIGGER CORE_HISTORY_TIME BEFORE INSERT ON core_history BEGIN SELECT RAISE(IGNORE); END',
    'CREATE TRIGGER suppress_receipt BEFORE INSERT ON core_history_signal_receipts BEGIN SELECT RAISE(IGNORE); END',
  ]) {
    const root = await stateDir(context);
    const db = openModuleDatabase(root, 'core');
    try {
      new History(db);
      db.exec(conflict);
      assert.throws(() => new History(db), HistoryPreparationRequired, conflict);
    } finally {db.close();}
    await assert.rejects(prepareHistoryIndexes(root), HistoryPreparationRequired);
  }
});
