import assert from 'node:assert/strict';
import {test} from 'node:test';
import {errorBody} from '@jimmie-potts/event-contracts/v2';
import {PRESENCE_SOURCE, SIGNAL_SCHEMA, SIGNAL_TYPE} from '@jimmie-potts/event-contracts/v2/presence-data';
import {activitySignals} from '../src/core/activity-signals.js';
import {DatabaseSync} from 'node:sqlite';
import {History, historyFilter, type HistoryRow} from '../src/core/history.js';
import {openModuleDatabase} from '../src/state.js';
import {maxSignalBatches} from '../src/core/signal-receipts.js';
import {HistoryPreparationRequired} from '../src/core/history-indexes.js';
import {prepareHistoryIndexes, historyBudget} from '../src/core/history-migration.js';
import {stateDir} from './support.js';

const time = 1800000000000;
const windows = [{fromAtMs: time, toAtMs: time + 2000}];
const {signal} = new AbortController();
function row(seq: number): HistoryRow {
  const subject = 'east', messageId = 'observation-' + String(seq), atMs = time + seq;
  const record = {specversion: '1.0', bunnyprofile: '2.0', id: messageId, source: PRESENCE_SOURCE, type: SIGNAL_TYPE,
    time: new Date(atMs).toISOString(), kind: 'occurrence', datacontenttype: 'application/json', dataschema: SIGNAL_SCHEMA,
    subject, traceparent: '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01',
    data: {sensorId: subject, runId: '00000000-0000-0000-0000-000000000000', connection: 1, sequence: seq,
      mappingRevision: 1, calibrationRevision: {status: 'known', value: 3}, event: 'readings', configured: ['occupancy', 'static'],
      receivedAtMs: time - 1, dropped: 0, readings: [time - 1, atMs].map(receivedAtMs => ({channel: 'static', value: true,
        receivedAtMs, unit: 'binary', possiblyCached: false, status: 'reported'}))}};
  return {source: PRESENCE_SOURCE, seq, atMs, messageId, type: SIGNAL_TYPE, kind: 'occurrence', requestId: null, revision: seq, subject, record};
}

void test('the comparison reads only permitted signal receipts across bounded ascending history pages', async () => {
  let calls = 0;
  const read = activitySignals(filter => {
    calls++;
    assert.equal(filter.beforeSeq, calls === 1 ? undefined : 2);
    assert.equal(filter.kind, 'occurrence');
    assert.equal(filter.source, PRESENCE_SOURCE);
    assert.deepEqual(filter.signalWindows, windows);
    assert.equal(filter.toAtMs, undefined);
    assert.equal(filter.fromAtMs, undefined);
    return Promise.resolve({rows: calls === 1 ? Array.from({length: 500}, (_, i) => row(i + 2)) : [row(1)]});
  });
  const results = await read(windows, signal);
  assert.ok(!('error' in results));
  assert.equal(calls, 2);
  assert.equal(results.length, 501);
  assert.equal(results[0]?.sequence, 1);
  assert.equal(results[500]?.sequence, 501);
  assert.ok(results.every(batch => batch.readings.length === 1 && batch.readings[0]?.receivedAtMs === time + batch.sequence));
});

void test('malformed bindings, unqualified access and interrupted history leave no partial scores', async () => {
  for (const change of [{source: 'bunny/core'}, {messageId: 'wrong'}, {subject: 'wrong'}, {record: {private: 'never-expose'}}]) {
    const read = activitySignals(() => Promise.resolve({rows: [row(1), {...row(2), ...change}]}));
    assert.deepEqual(await read(windows, signal), errorBody('invalid-message'));
  }
  const refusal = activitySignals(() => errorBody('forbidden', {detail: 'private refusal'}));
  assert.deepEqual(await refusal(windows, signal), errorBody('forbidden'));
  const controller = new AbortController();
  const interrupt = activitySignals(() => {controller.abort(); return Promise.resolve({rows: [row(2)]});});
  assert.deepEqual(await interrupt(windows, controller.signal), errorBody('unavailable'));
});

void test('one delayed history write contributes only matching scalar receipts to adjacent windows', async () => {
  const retained = row(1999);
  retained.atMs = time + 2001;
  const read = activitySignals(filter => Promise.resolve({rows: retained.atMs >= (filter.fromAtMs ?? 0) &&
    retained.atMs <= (filter.toAtMs ?? Number.MAX_SAFE_INTEGER) ? [retained] : []}));
  for (const selected of [windows, [...windows, {fromAtMs: time + 2000, toAtMs: time + 3000}]]) {
    const batches = await read(selected, signal);
    assert.ok(!('error' in batches));
    assert.deepEqual(batches.flatMap(batch => batch.readings.map(item => item.receivedAtMs)), [time + 1999]);
  }
});

void test('a narrow comparison skips older and newer occurrences, including delayed out-of-order batches', async t => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const history = new History(db);
  const insert = db.prepare(`INSERT INTO core_history(at_ms,revision,kind,source,message_id,type,subject,record,origin,origin_seq)
    VALUES(?,1,'occurrence',?,?,?,?,?,?,?)`);
  const append = (seq: number, input: HistoryRow) => insert.run(time + day, input.source, input.messageId,
    input.type, input.subject, JSON.stringify(input.record), history.origin, seq);
  const day = 86400000;
  db.exec('BEGIN');
  for (let i = 1; i <= 2000; i++) {
    const other = row(5000 + i);
    const receivedAtMs = time + (i % 2 === 0 ? day : -day);
    const data = other.record.data as {readings: {receivedAtMs: number}[]};
    for (const item of data.readings) item.receivedAtMs = receivedAtMs;
    append(i, other);
  }
  append(2001, row(123));
  db.exec('COMMIT');
  let readRows = 0;
  const read = activitySignals(filter => {
    const page = history.page(filter);
    readRows += page.rows.length;
    return Promise.resolve(page);
  });
  const result = await read(windows, signal);
  assert.ok(!('error' in result));
  assert.deepEqual(result.map(batch => batch.sequence), [123]);
  assert.equal(readRows, 1);
});

void test('the receipt index limits distinct batches before loading any payload', async t => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const history = new History(db);
  // Every batch has one receipt in each of the two windows.
  const ranges = [{fromAtMs: time - 1, toAtMs: time}, {fromAtMs: time, toAtMs: time + maxSignalBatches + 2}];
  const append = db.prepare(`INSERT INTO core_history(at_ms,revision,kind,source,message_id,type,subject,record,origin,origin_seq)
    VALUES(?,1,'occurrence',?,?,?,?,?,?,?)`);
  db.exec('BEGIN');
  for (let seq = 1; seq <= maxSignalBatches + 1; seq++) {
    const input = row(seq);
    append.run(time, input.source, input.messageId, input.type, input.subject, JSON.stringify(input.record), history.origin, seq);
    if (seq === maxSignalBatches) {
      const page = history.page({signalWindows: ranges, limit: 1});
      assert.deepEqual(page.rows.map(record => record.seq), [maxSignalBatches]);
    }
  }
  db.exec('COMMIT');
  let loaded = 0;
  const read = activitySignals(filter => {
    const page = history.page(filter);
    loaded += page.rows.length;
    return Promise.resolve(page);
  });
  assert.deepEqual(await read(ranges, signal), errorBody('capacity'));
  assert.equal(loaded, 0);
});

void test('stopped preparation and live inserts index the same receipts without changing facts', async t => {
  const root = await stateDir(t);
  let db = openModuleDatabase(root, 'core');
  t.after(() => {if (db.isOpen) db.close();});
  const history = new History(db);
  db.exec('DROP TRIGGER core_history_index_signals; DROP TABLE core_history_signal_receipts');
  const insert = (seq: number) => {
    const input = row(seq);
    const data = input.record.data as {readings: {receivedAtMs: number}[]};
    const first = data.readings[0]; assert.ok(first);
    data.readings.push({...first});
    db.prepare(`INSERT INTO core_history(at_ms,revision,kind,source,message_id,type,subject,record,origin,origin_seq)
      VALUES(?,1,'occurrence',?,?,?,?,?,?,?)`)
      .run(time + 10000, input.source, input.messageId, input.type, input.subject, JSON.stringify(input.record), history.origin, seq);
  };
  insert(1);
  const fact = history.after(history.origin, 0);
  assert.throws(() => new History(db), HistoryPreparationRequired);
  db.close();
  const prepared = await prepareHistoryIndexes(root);
  assert.equal(prepared.built, 1);
  assert.deepEqual(prepared.budget, historyBudget(1, 1));
  assert.equal((await prepareHistoryIndexes(root)).built, 0);
  db = openModuleDatabase(root, 'core');
  const reopened = new History(db);
  assert.deepEqual(reopened.after(history.origin, 0), fact);
  const keys = () => db.prepare('SELECT received_ms,seq FROM core_history_signal_receipts ORDER BY received_ms,seq')
    .all().map(item => [item.received_ms, item.seq]);
  assert.deepEqual(keys(), [[time - 1, 1], [time + 1, 1]]);
  db.exec('BEGIN');
  insert(2);
  assert.equal(keys().length, 4);
  db.exec('ROLLBACK');
  assert.equal(keys().length, 2);
  insert(2);
  assert.deepEqual(keys(), [[time - 1, 1], [time - 1, 2], [time + 1, 1], [time + 2, 2]]);
  assert.equal(historyFilter({signalWindows: windows}), undefined);
  const read = activitySignals(filter => Promise.resolve(reopened.page(filter)));
  const result = await read([{fromAtMs: time - 1, toAtMs: time}, ...windows], signal);
  assert.ok(!('error' in result));
  assert.deepEqual(result.map(batch => batch.sequence), [1, 2]);
  db.exec('DROP TRIGGER core_history_index_signals');
  assert.throws(() => new History(db), HistoryPreparationRequired);
  db.close();
  await assert.rejects(prepareHistoryIndexes(root), HistoryPreparationRequired);
});
