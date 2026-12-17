import assert from 'node:assert/strict';
import {test} from 'node:test';
import {errorBody} from '@jimmie-potts/event-contracts/v2';
import {PRESENCE_SOURCE, SIGNAL_SCHEMA, SIGNAL_TYPE} from '@jimmie-potts/event-contracts/v2/presence-data';
import {activitySignals} from '../src/core/activity-signals.js';
import type {HistoryRow} from '../src/core/history.js';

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
