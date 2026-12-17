import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {answer, queryOf} from '../src/activity/query.js';
import {ActivityStore, editOf} from '../src/activity/store.js';
import type {Interval} from '../src/activity/contract.js';

const zone = 'America/New_York';
const period = {fromAtMs: 1000, toAtMs: 11_000};
function item(id: string, start: number, end: number, changes: Partial<Interval> = {}): Interval {
  return {schema: 'activity-interval/1.0', id, continuityId: 'same-run', revision: 0, fromAtMs: start, toAtMs: end, recordedAtMs: end,
    location: {area: 'couch', zoneId: 'sofa'}, posture: 'unknown', association: 'anonymous', basis: 'point', occupancy: 'occupied',
    evidence: {areaZones: [changes.location?.zoneId ?? 'sofa'], ambiguousTargets: false, planId: 'plan', floorId: 'a'.repeat(64), zoneRevision: 1, algorithm: 'zone-v1',
      sources: [{sensorId: 'pro', revision: 1, mappingRevision: 1, calibrationRevision: 1, channel: 'target-1', receivedAtMs: start, firstReceivedAtMs: start, firstRevision: 1}]}, ...changes};
}
void test('only supported time counts, across overlaps, repeated visits and the edges of the query', () => {
  const first = item('first', 500, 5000), second = item('second', 2000, 6000), third = item('third', 9000, 15_000);
  const result = answer(period, [third, second, first], 1, zone, true);
  assert.equal(result.byArea.couch.presenceMs, 7000);
  assert.equal(result.totals.sittingMs, 0);
  assert.equal(result.totals.assumedOwnerSittingMs, 0);
  assert.equal(result.totals.unknownMs, 3000);
  assert.equal(result.byArea.floor.unknownMs, 10_000);
  assert.equal(result.sessions.length, 2);
  assert.deepEqual(result.sessions.map(session => [session.fromAtMs, session.toAtMs]), [[1000, 6000], [9000, 11_000]]);
});
void test('vacancy of one area cannot cancel presence in another or contradict the same area silently', () => {
  const desk = item('desk', 1000, 6000, {location: {area: 'desk', zoneId: 'work'}});
  const couch = item('sofa', 1000, 6000, {occupancy: 'vacant'});
  const both = answer(period, [desk, couch], 1, zone, false);
  assert.equal(both.totals.presenceMs, 5000);
  const conflict = answer(period, [item('other', 1000, 6000), couch], 1, zone, false);
  assert.equal(conflict.totals.unknownMs, 10_000);
  assert.equal(conflict.totals.presenceMs, 0);
});
void test('separate estimates, explicitly supported sitting and assumptions across zones', () => {
  const measured = item('measured', 1000, 5000, {basis: 'correction', posture: 'sitting', association: 'confirmed-owner'});
  const guessed = item('inferred', 4000, 9000, {basis: 'estimate', posture: 'sitting', association: 'assumed-owner'});
  const both = answer(period, [measured, guessed], 1, zone, true);
  assert.deepEqual(both.totals, {presenceMs: 4000, reportedPresenceMs: 0, estimatedPresenceMs: 4000, sittingMs: 4000, estimatedSittingMs: 4000,
    ownerSittingMs: 4000, assumedOwnerSittingMs: 4000, unknownMs: 6000});
});
void test('local dates include DST changes, reject midnight and range mistakes and disallow other destinations', () => {
  for (const [day, hours] of [['2026-03-08', 23], ['2026-11-01', 25]] as const) {
    const value = queryOf({day}, zone).period;
    assert.ok(value);
    assert.equal(value.toAtMs - value.fromAtMs, hours * 3_600_000);
  }
  const range = queryOf({fromDay: '2026-10-31', untilDay: '2026-11-02'}, zone).period;
  assert.ok(range);
  assert.equal(range.toAtMs - range.fromAtMs, 49 * 3_600_000);
  for (const invalid of [{day: '2026-02-29'}, {fromAtMs: '-2', toAtMs: '3'}, {fromAtMs: '8', toAtMs: '8'},
    {day: '2026-02-02', extra: 'invalid'}, {session: 'invalid/session'}]) assert.throws(() => queryOf(invalid, zone), /invalid-request/);
  assert.throws(() => queryOf({day: '2026-11-01', destination: 'model'}, zone), /forbidden/);
});
void test('correction lineage, revision checks and removal survive re-opening without resurrection', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const s = new ActivityStore(db);
  const initial = item('current', 1000, 4500);
  s.save(initial);
  s.save(initial);
  s.save({...initial, toAtMs: 3000});
  assert.equal(s.revision(), 1);
  const correction = editOf({id: 'current', action: 'correct', expectedRevision: 1, replacement:
    {fromAtMs: 1200, toAtMs: 4000, association: 'confirmed-owner', posture: 'sitting', occupancy: 'occupied'}});
  s.edit(correction, 11_000);
  assert.throws(() => s.edit(correction, 12_000), /revision-conflict/);
  const view = new ActivityStore(db).document({view: 'export', session: 'current'}, zone, false);
  assert.equal(view.totals.ownerSittingMs, 2800);
  assert.equal(view.corrections?.[0]?.posture, 'unknown');
  s.edit({id: 'current', action: 'delete', expectedRevision: 2}, 12_000);
  const reopened = new ActivityStore(db);
  reopened.save({...initial, toAtMs: 7000, recordedAtMs: 7000});
  assert.throws(() => reopened.document({session: 'current'}, zone, false), /not-found/);
  assert.deepEqual(reopened.document({view: 'export', fromAtMs: '1000', toAtMs: '9000'}, zone, false).corrections, []);
});
void test('corrupt evidence and closed storage cannot be read as zero minutes', () => {
  const db = new DatabaseSync(':memory:');
  const store = new ActivityStore(db);
  store.save(item('current', 1000, 2000));
  db.exec("UPDATE activity_intervals SET record='{}'");
  const read = () => store.document({fromAtMs: '1000', toAtMs: '4000'}, zone, false);
  assert.throws(read, /unavailable/);
  db.close();
  assert.throws(read);
});

void test('an owner estimate requires positive one-human support and is withdrawn on conflicting evidence', () => {
  const supported = item('one', 1000, 6000, {posture: 'sitting', basis: 'reference', association: 'one-human'});
  const guest = item('visitor', 2000, 3000, {association: 'other', basis: 'reference'});
  const pet = item('unidentified', 1000, 6000);
  const totals = (rows: Interval[], enabled = true) => answer(period, rows, 1, zone, enabled).totals;
  assert.equal(totals([supported]).assumedOwnerSittingMs, 5000);
  assert.equal(totals([supported]).ownerSittingMs, 0);
  assert.equal(totals([supported], false).assumedOwnerSittingMs, 0);
  assert.equal(totals([supported, guest]).assumedOwnerSittingMs, 0);
  assert.equal(totals([pet]).assumedOwnerSittingMs, 0);
});

void test('a session follows support changes, excludes gaps and considers other occupants outside the selection', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const store = new ActivityStore(db);
  const first = item('first', 1000, 3000);
  const next = item('next', 3000, 4000);
  const later = item('later', 7000, 8000);
  for (const row of [first, next, later]) store.save(row);
  store.edit({action: 'correct', id: 'next', expectedRevision: 2, replacement: {fromAtMs: 3000, toAtMs: 4000,
    occupancy: 'occupied', association: 'one-human', posture: 'sitting'}}, 9000);
  const read = () => store.document({session: 'first', view: 'inspect'}, zone, true);
  assert.deepEqual(read().intervals.map(row => row.id), ['first', 'next']);
  assert.equal(read().corrections?.length, 1);
  assert.equal(read().totals.assumedOwnerSittingMs, 1000);
  store.save(item('elsewhere', 3100, 3900, {location: {area: 'floor', zoneId: 'mat'}}));
  assert.equal(read().totals.assumedOwnerSittingMs, 0);
  assert.equal(read().byArea.floor.presenceMs, 0);
  assert.equal(read().totals.presenceMs, 3000);
  assert.equal(store.document({session: 'next'}, zone, true).sessions[0]?.id, 'first');
});
void test('a selected area cannot establish vacancy of the entire apartment', () => {
  const measured = item('vacant', 1000, 6000, {occupancy: 'vacant', basis: 'stock-zone'});
  const result = answer(period, [measured], 1, zone, false);
  assert.equal(result.byArea.couch.unknownMs, 5000);
  assert.equal(result.totals.unknownMs, 10_000);
});
void test('sessions preserve disagreement, midnight clipping and independent calibration epochs', () => {
  const midnight = Date.parse('2026-11-01T04:00:00Z');
  const row = item('spanning', midnight - 2000, midnight + 2000);
  for (const day of ['2026-10-31', '2026-11-01']) {
    const bounds = queryOf({day}, zone).period;
    assert.ok(bounds);
    assert.equal(answer(bounds, [row], 1, zone, false).totals.presenceMs, 2000);
  }
  const current = item('current', 1000, 4000);
  const other = item('other', 4000, 5000);
  const source = other.evidence.sources[0]; assert.ok(source);
  source.calibrationRevision = 2;
  const conflict = item('conflict', 2000, 3000, {occupancy: 'vacant'});
  const result = answer(period, [current, other, conflict], 1, zone, false);
  assert.equal(result.sessions.length, 2);
  assert.equal(result.sessions[0]?.totals.presenceMs, 2000);
});

void test('the internal interval contract preserves separate labels and estimates and rejects forged or stale inputs', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const store = new ActivityStore(db);
  store.save(item('observed', 1000, 2000));
  const estimate = item('prediction', 1000, 5000, {basis: 'estimate', posture: 'sitting'});
  store.save(estimate);
  assert.throws(() => store.save(estimate), /duplicate-conflict/);
  assert.throws(() => store.save({...estimate, id: 'forged', association: 'confirmed-owner'}), /invalid-message/);
  assert.throws(() => store.save(item('unverified', 1000, 5000, {posture: 'sitting'})), /invalid-message/);
  const reference = item('reference', 2000, 3000, {basis: 'reference', posture: 'sitting', association: 'confirmed-owner'});
  store.save(reference);
  store.save(item('reply', 3000, 4000, {basis: 'conversation', posture: 'standing'}));
  const result = store.document({view: 'export', fromAtMs: '1000', toAtMs: '6000'}, zone, false);
  assert.equal(result.intervals.length, 4);
  assert.equal(result.totals.presenceMs, 3000);
  assert.equal(result.totals.reportedPresenceMs, 1000);
  assert.equal(result.totals.estimatedPresenceMs, 1000);
  assert.equal(result.totals.estimatedSittingMs, 2000);
  assert.equal(result.totals.ownerSittingMs, 1000);
  assert.equal(result.totals.unknownMs, 2000);
  store.edit({id: 'reference', expectedRevision: 3, action: 'delete'}, 6000);
  assert.throws(() => store.save(reference), /revision-conflict/);
});

void test('shortening a query cannot hide competing people within a one-human label', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const store = new ActivityStore(db);
  store.save(item('one', 1000, 6000, {posture: 'sitting', basis: 'reference', association: 'one-human'}));
  store.save(item('guest', 4000, 5000, {association: 'other', basis: 'reference'}));
  const narrow = store.document({fromAtMs: '1000', toAtMs: '2000'}, zone, true);
  assert.equal(narrow.totals.assumedOwnerSittingMs, 0);
  assert.deepEqual(narrow.intervals.map(row => row.id), ['one']);
  const ambiguous = item('two-slots', 1000, 6000, {posture: 'sitting', basis: 'reference', association: 'one-human'});
  const first = ambiguous.evidence.sources[0]; assert.ok(first);
  ambiguous.evidence.sources.push({...first, channel: 'target-2'});
  assert.equal(answer(period, [ambiguous], 1, zone, true).totals.assumedOwnerSittingMs, 0);
});
void test('a later checkpoint with older source evidence cannot extend history or replace the evidence', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const store = new ActivityStore(db);
  const initial = item('one', 1000, 2500), source = initial.evidence.sources[0]; assert.ok(source);
  source.revision = 8;
  store.save(initial);
  const stale = item('one', 1000, 4000);
  store.save(stale);
  const result = store.document({session: 'one'}, zone, false);
  assert.equal(result.totals.presenceMs, 1500);
  assert.equal(result.revision, 1);
});

void test('a vacancy covers only its own zone until all selected zones in that area agree', () => {
  const one = item('one', 1000, 5000, {occupancy: 'vacant', basis: 'stock-zone'});
  const two = item('two', 2000, 6000, {occupancy: 'vacant', basis: 'stock-zone', location: {area: 'couch', zoneId: 'second'}});
  for (const row of [one, two]) row.evidence.areaZones = ['sofa', 'second'];
  assert.equal(answer(period, [one], 1, zone, false).byArea.couch.unknownMs, 10_000);
  assert.equal(answer(period, [one, two], 1, zone, false).byArea.couch.unknownMs, 7000);
  const rest = (['desk', 'floor'] as const).map(area =>
    item(area, 1000, 6000, {occupancy: 'vacant', basis: 'stock-zone', location: {area, zoneId: area}}));
  assert.equal(answer(period, [one, ...rest], 1, zone, false).totals.unknownMs, 10_000);
  assert.equal(answer(period, [one, two, ...rest], 1, zone, false).totals.unknownMs, 7000);
});
void test('a narrow export clips visits and previous revisions without changing the original edit record', t => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const store = new ActivityStore(db);
  store.save(item('visit', 1000, 6000));
  store.edit({id: 'visit', expectedRevision: 1, action: 'correct', replacement: {fromAtMs: 1500, toAtMs: 5500,
    occupancy: 'occupied', posture: 'standing', association: 'anonymous'}}, 6500);
  const clipped = store.document({fromAtMs: '3000', toAtMs: '4000', view: 'export'}, zone, false);
  assert.deepEqual([...clipped.intervals, ...clipped.corrections ?? []].map(row => [row.fromAtMs, row.toAtMs]), [[3000, 4000], [3000, 4000]]);
  const original = store.document({session: 'visit', view: 'inspect'}, zone, false);
  assert.equal(original.intervals[0]?.fromAtMs, 1500);
  assert.equal(original.corrections?.[0]?.fromAtMs, 1000);
});
void test('different slots cannot jointly support a single occupant even over separate rows', () => {
  const label = item('one', 1000, 5000, {posture: 'sitting', basis: 'reference', association: 'one-human'});
  const another = item('other', 2000, 4000, {continuityId: 'another'});
  const target = another.evidence.sources[0]; assert.ok(target); target.channel = 'target-2';
  assert.equal(answer(period, [label, another], 1, zone, true).totals.assumedOwnerSittingMs, 0);
  label.evidence.ambiguousTargets = true;
  assert.equal(answer(period, [label], 1, zone, true).totals.assumedOwnerSittingMs, 0);
});
void test('a selected session sees conflicting posture without counting the unrelated visit', t => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const store = new ActivityStore(db);
  store.save(item('first', 1000, 5000, {basis: 'reference', posture: 'sitting'}));
  store.save(item('other', 2000, 4000, {basis: 'reference', posture: 'standing', continuityId: 'different'}));
  const range = store.document({fromAtMs: '1000', toAtMs: '6000'}, zone, false);
  const focused = store.document({session: 'first'}, zone, false);
  assert.equal(range.totals.sittingMs, 2000);
  assert.equal(range.sessions[0]?.totals.sittingMs, 2000);
  assert.equal(focused.totals.sittingMs, 2000);
  assert.equal(focused.totals.presenceMs, 4000);
  assert.deepEqual(focused.intervals.map(row => row.id), ['first']);
});

void test('a later kitchen selection or approximate label cannot change earlier three-area vacancy', () => {
  const earlier = (['couch', 'desk', 'floor'] as const).map(area => item(area, 1000, 2000,
    {location: {area, zoneId: area}, occupancy: 'vacant'}));
  const kitchen = item('meal', 2000, 3000, {location: {area: 'kitchen', zoneId: 'counter'}});
  const all = {fromAtMs: 1000, toAtMs: 3000};
  const unknown = (rows: Interval[]) => answer(all, rows, 1, zone, false).totals.unknownMs;
  assert.equal(unknown([...earlier, kitchen]), 0);
  const approximate = {...kitchen, basis: 'reference' as const, label: {author: 'operator' as const, source: 'manual' as const,
    activity: 'visiting' as const, purpose: 'evaluation' as const, uncertaintyMs: 250,
    coverage: {reportedMs: 0, vacantMs: 0, conflictingMs: 0, missingMs: 1000}, spans: [{kind: 'missingMs' as const, fromAtMs: 2000, toAtMs: 3000}]}};
  assert.equal(unknown([...earlier, approximate]), 1000);
  const later = earlier.map(row => ({...row, fromAtMs: 2000, toAtMs: 3000, evidence: {...row.evidence, kitchenSelected: true as const}}));
  assert.equal(unknown([...earlier, ...later]), 1000);
  assert.equal(unknown([...earlier, ...later, {...kitchen, occupancy: 'vacant'}]), 0);
});

void test('filtered sessions and days consult raw contradictions without including them in totals', t => {
  for (const elsewhere of [true, false]) {
    const db = new DatabaseSync(':memory:');
    t.after(() => db.close());
    const store = new ActivityStore(db), midnight = 86400000;
    store.save(item('label', midnight - 1000, midnight + 1000, {basis: 'reference', posture: 'sitting', association: 'one-human'}));
    const conflict = item('raw', midnight - 800, midnight - 200, {continuityId: 'second',
      location: elsewhere ? {area: 'floor', zoneId: 'mat'} : {area: 'couch', zoneId: 'sofa'}});
    conflict.evidence.ambiguousTargets = !elsewhere;
    store.save(conflict);
    for (const query of [{day: '1970-01-02'}, {session: 'label'}]) {
      const result = store.document({...query, mode: 'filtered'}, 'UTC', true);
      assert.equal(result.totals.assumedOwnerSittingMs, 0);
      assert.deepEqual(result.intervals.map(row => row.id), ['label']);
      assert.equal(result.byArea.floor.presenceMs, 0);
    }
  }
});
