import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import type {ApartmentZonesRecord} from '@jimmie-potts/event-contracts/v2/families';
import {ActivityStore} from '../src/activity/store.js';
import {labelInput, selectionOf} from '../src/activity/labels.js';
import type {ActivityConfig, LabelInput} from '../src/activity/contract.js';

const map: ApartmentZonesRecord = {id: 'apartment', planId: 'plan', floorId: 'b'.repeat(64), revision: 4,
  zones: [{id: 'counter', roomId: 'studio', name: 'Counter', start: [0, 0], end: [1, 1]}]};
const config: ActivityConfig = {singleOccupant: false, areas: [{area: 'kitchen', zoneId: 'counter', reports: []}]};
const label: LabelInput = {action: 'label', id: 'example', expectedRevision: 0, selection: selectionOf(map), zoneId: 'counter',
  association: 'anonymous', posture: 'standing', activity: 'cooking', fromAtMs: 1000, toAtMs: 5000, purpose: 'evaluation', uncertaintyMs: 0};
const period = {fromAtMs: 0, toAtMs: 10000};
const query = {fromAtMs: '0', toAtMs: '10000', view: 'export'};

void test('an independent kitchen observation never joins calibration or authorizes a suggestion', t => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const store = new ActivityStore(db);
  store.label(labelInput(label), 7000, config, map);
  const examples = store.examples('evaluation', period);
  assert.equal(store.examplesCurrent(examples.revision), true);
  const first = examples.records[0]; assert.ok(first);
  assert.equal(first.label.activity, 'cooking');
  assert.equal(first.label.author, 'operator');
  assert.equal(first.location.area, 'kitchen');
  assert.deepEqual(store.examples('calibration', period).records, []);
  assert.throws(() => store.label({...label, expectedRevision: first.revision, purpose: 'calibration'}, 8000, config, map), /invalid-request/);
  assert.throws(() => store.edit({id: label.id, expectedRevision: first.revision, action: 'correct',
    replacement: {fromAtMs: 1000, toAtMs: 4000, association: 'one-human', posture: 'sitting', occupancy: 'occupied'}}, 8000), /invalid-request/);
  store.label({...label, expectedRevision: first.revision, activity: 'cleaning', uncertaintyMs: 500}, 8100, config, map);
  const revised = new ActivityStore(db).examples('evaluation', period);
  assert.equal(store.examplesCurrent(examples.revision), false);
  const current = revised.records[0]; assert.ok(current);
  assert.equal(current.label.activity, 'cleaning');
  const history = store.document(query, 'UTC', false);
  assert.equal(history.totals.presenceMs, 0, 'an approximate reference supplies no exact duration');
  assert.equal(history.corrections?.[0]?.label?.activity, 'cooking');
  store.edit({id: current.id, action: 'delete', expectedRevision: current.revision}, 9000);
  assert.equal(store.examplesCurrent(revised.revision), false);
  assert.deepEqual(store.examples('evaluation', period).records, []);
  assert.deepEqual(store.document(query, 'UTC', false).corrections, []);
});

void test('a stale map, forged source, invalid window and arbitrary subject cannot introduce a training example', t => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const store = new ActivityStore(db);
  for (const patch of [{source: 'prediction'}, {author: 'user'}, {purpose: 'suggestion'}, {association: 'assumed-owner'},
    {activity: 'monitoring'}, {fromAtMs: 5000}, {uncertaintyMs: -1}, {selection: {...label.selection, any: true}}]) {
    assert.throws(() => labelInput({...label, ...patch}), /invalid-request/);
  }
  assert.throws(() => store.label(label, 4999, config, map), /invalid-request/);
  assert.throws(() => store.label(label, 6000, config, {...map, revision: 5}), /revision-conflict/);
  assert.throws(() => store.label({...label, zoneId: 'desk'}, 6000, config, map), /revision-conflict/);
  assert.equal(store.revision(), 0);
});

void test('held-out sensor time cannot be copied into tuning through another observation or an edit', t => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const store = new ActivityStore(db);
  store.label(label, 9000, config, map);
  const adjacent = {...label, id: 'adjacent', purpose: 'calibration' as const, fromAtMs: 5000, toAtMs: 7500};
  store.label(adjacent, 9000, config, map);
  const recorded = store.examples('calibration', period).records[0]; assert.ok(recorded);
  for (const patch of [{id: 'copy', fromAtMs: 2000}, {id: 'fuzzy', uncertaintyMs: 500},
    {expectedRevision: recorded.revision, fromAtMs: 4500}]) {
    assert.throws(() => store.label({...adjacent, ...patch}, 9000, config, map), /revision-conflict/);
  }
  assert.equal(store.examples('calibration', period).records.length, 1);
});

void test('coverage distinguishes contradictory, vacant, occupied and unobserved time without counting a reference', t => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const store = new ActivityStore(db);
  const save = (id: string, fromAtMs: number, toAtMs: number, occupancy: 'occupied' | 'vacant') => store.save({
    id, continuityId: id, schema: 'activity-interval/1.0', revision: 0, recordedAtMs: toAtMs, fromAtMs, toAtMs,
    location: {area: 'kitchen', zoneId: 'counter'}, basis: 'stock-zone', occupancy, posture: 'unknown', association: 'anonymous',
    evidence: {...label.selection, algorithm: 'observed', areaZones: ['counter'], ambiguousTargets: false, sources: [{
      sensorId: id, channel: 'zone-counter', calibrationRevision: 4, mappingRevision: 7,
      firstRevision: 1, revision: 2, firstReceivedAtMs: fromAtMs, receivedAtMs: toAtMs}]}});
  save('first', 0, 4000, 'occupied'); save('same', 2000, 4000, 'occupied'); save('second', 3000, 6000, 'vacant');
  store.label(label, 9000, config, map);
  const row = store.examples('evaluation', period).records[0]; assert.ok(row);
  assert.equal(row.evidence.sources.length, 3);
  assert.equal(row.evidence.sources[0]?.calibrationRevision, 4);
  assert.deepEqual(store.labels({zoneId: 'counter', fromAtMs: '0', toAtMs: '10000'}, 11000, 'UTC', config, map),
    {schema: 'activity-coverage/1.0', ...period, zoneId: 'counter', selection: label.selection, reportedMs: 3000,
      vacantMs: 2000, conflictingMs: 1000, missingMs: 4000});
});

void test('the editor preserves recorded milliseconds and refuses new ambiguous or nonexistent wall times', async t => {
  const {instant, localInput, duration} = await import('../src/frontend/activity-model.js');
  const original = process.env.TZ;
  t.after(() => {if (original === undefined) delete process.env.TZ; else process.env.TZ = original;});
  process.env.TZ = 'America/New_York';
  assert.equal(instant('2026-03-08T02:30'), undefined);
  assert.equal(instant('2026-11-01T01:30'), undefined);
  const later = Date.parse('2026-11-01T01:30:00.125-05:00');
  assert.equal(instant(localInput(later), later), later);
  assert.equal(instant('2026-06-01T10:05'), Date.parse('2026-06-01T14:05:00Z'));
  assert.equal(duration(5400500), '1h 30m 0s');
});
