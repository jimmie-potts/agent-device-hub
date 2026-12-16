import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath} from 'node:url';
import {it, type TestContext} from 'node:test';
import {createCoreModule, startRuntime} from '../src/index.js';
import {prepareHistoryIndexes, PreparationCapacity} from '../src/core/history-migration.js';
import {takeLock} from '../src/core/lock.js';
import {HistoryPreparationRequired} from '../src/core/history-indexes.js';
import {History} from '../src/core/history.js';
import {openModuleDatabase} from '../src/state.js';
import {stateDir} from './support.js';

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

for (const phase of ['during', 'committed']) {
  void it(`a killed preparation (${phase}) rechecks the WAL and does only missing work`, async context => {
    const root = await prior(context);
    const db = openModuleDatabase(root, 'core');
    try {db.exec('DROP INDEX core_history_filter');} finally {db.close();}
    const child = `
      import {DatabaseSync} from 'node:sqlite';
      const [url, root, phase] = process.argv.slice(1);
      const {prepareHistoryIndexes} = await import(url);
      const exec = DatabaseSync.prototype.exec;
      let indexing = false;
      DatabaseSync.prototype.exec = function(sql) {
        exec.call(this, sql);
        if (sql.startsWith('CREATE INDEX core_history_')) indexing = true;
        if (indexing && (phase === 'during' || sql === 'COMMIT')) process.kill(process.pid, 'SIGKILL');
      };
      await prepareHistoryIndexes(root);`;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', child, '--',
      new URL('../src/core/history-migration.js', import.meta.url).href, root, phase], {encoding: 'utf8'});
    assert.equal(result.signal, 'SIGKILL', result.stderr);
    assert.equal((await prepareHistoryIndexes(root)).built, phase === 'during' ? 2 : 0);
    const checked = openModuleDatabase(root, 'core');
    try {
      assert.equal(checked.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok');
      assert.equal(checked.prepare('SELECT origin_seq FROM core_history').get()?.origin_seq, 1);
    } finally {checked.close();}
  });
}

void it('losing an index after commit fails verification and releases the lease', async context => {
  const root = await prior(context);
  const exec = DatabaseSync.prototype.exec;
  const effect = context.mock.method(DatabaseSync.prototype, 'exec', function(this: DatabaseSync, sql: string) {
    exec.call(this, sql);
    if (sql === 'COMMIT') exec.call(this, 'DROP INDEX core_history_time');
  });
  try {await assert.rejects(prepareHistoryIndexes(root), HistoryPreparationRequired);} finally {effect.mock.restore();}
  assert.equal((await prepareHistoryIndexes(root)).built, 1);
});
