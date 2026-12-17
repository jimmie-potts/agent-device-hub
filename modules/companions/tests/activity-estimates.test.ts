import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import type {ApartmentZonesRecord} from '@jimmie-potts/event-contracts/v2/families';
import type {PresenceObservation} from '@jimmie-potts/event-contracts/v2/presence-data';
import type {SignalBatch, SignalReading} from '@jimmie-potts/event-contracts/v2/presence-data';
import {ZoneEstimates} from '../src/activity/estimates.js';
import {ActivityStore} from '../src/activity/store.js';
import {observations} from '../src/activity/observations.js';
import type {ActivityConfig, Interval} from '../src/activity/contract.js';

const plan: ApartmentZonesRecord = {id: 'apartment', planId: 'model', floorId: 'a'.repeat(64), revision: 22,
  zones: [{id: 'sofa', roomId: 'studio', name: 'Couch', preferredSensorId: 'west', start: [0, 0], end: [2, 2]}]};
const config: ActivityConfig = {areas: [{area: 'couch', zoneId: 'sofa', reports: []}], singleOccupant: true};
const known = <T>(value: T) => ({status: 'known' as const, value});
const read = {mode: 'filtered', day: '1970-01-01'};
function setup(areas = config) {
  const db = new DatabaseSync(':memory:');
  const store = new ActivityStore(db), saved: Interval[] = [];
  const estimates = new ZoneEstimates(row => {saved.push(row); store.save(row);});
  let sequence = 0;
  const frame = (at: number, xs = [.6], calibration = 3, map = plan) => {
    const receivedAtMs = known(at);
    sequence++;
    const sensors = xs.map((x, index): PresenceObservation => {
      const sensorId = index === 0 ? 'east' : 'west';
      const sample = (channel: string, value: number | boolean): SignalReading =>
        ({channel, receivedAtMs: at, possiblyCached: false, status: 'reported', value, unit: typeof value === 'number' ? 'mm' : 'binary'});
      const readings = [sample('held', false), sample('occupancy', true), sample('target-1-active', true),
        sample('target-1-x', x * 1000), sample('target-1-y', 500)];
      const batch: SignalBatch = {sensorId, runId: '10000000-0000-0000-0000-00000000000' + String(index),
        connection: 1, sequence: sequence + 1, mappingRevision: 1, calibrationRevision: known(calibration),
        configured: readings.map(item => item.channel), event: 'readings', receivedAtMs: at, dropped: 0, readings};
      if (sequence === 1) estimates.receive({...batch, event: 'connected', sequence: 1, readings: []}, at);
      estimates.receive(batch, at);
      return {id: sensorId, sensorId, roomId: 'studio', revision: sequence, mappingRevision: 1, connection: 'connected', reason: 'none',
        occupancy: {value: 'occupied', receivedAtMs}, held: {value: known(false), receivedAtMs}, zones: [],
        targets: [{slot: 1, active: {value: known(true), receivedAtMs}, rawMm: {x: known(x * 1000), y: known(500),
          xReceivedAtMs: receivedAtMs, yReceivedAtMs: receivedAtMs}, calibrationRevision: known(calibration), apartmentMeters: known({x, z: .5})}]};
    });
    estimates.update(map, sensors, observations(areas, map, sensors, at, 0, new Map()).at(at), at);
  };
  return {store, estimates, frame, saved, db};
}

void test('two Pros, repeated receipts and silence give one inspectable estimate and no sitting claim', () => {
  const {frame, estimates, db, store} = setup();
  for (const at of [1000, 2000, 2000, 3000, 4000, 5000, 6000, 7000]) frame(at, [.6, .7]);
  estimates.end('expiry', 20000);
  const day = store.document(read, 'UTC', true);
  assert.equal(day.intervals.length, 1);
  assert.equal(day.totals.estimatedPresenceMs, 6000);
  assert.equal(day.totals.presenceMs, 0);
  assert.equal(day.totals.estimatedSittingMs, 0);
  assert.equal(day.totals.assumedOwnerSittingMs, 0);
  const [row] = day.intervals;
  assert.ok(row);
  assert.equal(row.evidence.filter?.primary, 'west');
  assert.equal(row.evidence.filter?.reason, 'expiry');
  assert.equal(row.evidence.filter?.links.length, 2);
  assert.equal(row.evidence.sources[0]?.firstReceivedAtMs, 1000);
  assert.equal(row.evidence.sources[0]?.receivedAtMs, 7000);
  assert.equal(store.document({day: read.day}, 'UTC', true).intervals.length, 0);
  assert.equal(store.document({session: row.id}, 'UTC', true).totals.estimatedPresenceMs, 6000);
  store.edit({action: 'correct', id: row.id, expectedRevision: row.revision,
    replacement: {fromAtMs: 1300, toAtMs: 5300, occupancy: 'occupied', posture: 'standing', association: 'other'}}, 20000);
  const revised = store.document({...read, view: 'export'}, 'UTC', true);
  assert.equal(revised.totals.estimatedPresenceMs, 0);
  assert.equal(revised.totals.presenceMs, 4000);
  assert.equal(revised.corrections?.[0]?.evidence.algorithm, 'zone-filter-v1');
  const corrected = revised.intervals[0]; assert.ok(corrected);
  store.edit({action: 'delete', id: row.id, expectedRevision: corrected.revision}, 20001);
  assert.equal(store.document(read, 'UTC', true).intervals.length, 0);
  db.close();
});

void test('loss, changed calibration, a contradictory pair and clock reversal never invent seconds', () => {
  const {frame, estimates, store, db} = setup();
  for (const at of [1000, 2000, 3000]) frame(at, [.5, 1.8]);
  for (const at of [4000, 5000, 6000]) frame(at, [.5, .6]);
  estimates.end('loss', 6500);
  for (const at of [7000, 8000, 9000]) frame(at);
  for (const at of [10000, 11000, 12000, 13000]) frame(at, [.5], 4);
  estimates.end('clock', 10500);
  const day = store.document(read, 'UTC', true);
  assert.deepEqual(day.sessions.map(row => [row.fromAtMs, row.toAtMs]), [[4000, 6000], [7000, 9000]]);
  assert.equal(day.totals.estimatedPresenceMs, 4000);
  db.close();
});

void test('qualified visual posture is bounded, anonymous time needs no camera, changed candidates are refused', () => {
  const {frame, estimates, db, store} = setup();
  for (const at of [1000, 2000, 3000]) frame(at);
  const candidate = estimates.candidate('sofa');
  assert.ok(candidate !== undefined);
  const cue = {candidate, camera: 'pc' as const, sampledAtMs: 3100, receivedAtMs: 3200, expiresAtMs: 4800, hint: 'sitting' as const};
  assert.equal(estimates.posture('sofa', {activity: () => ({...cue, candidate: 'other'})}, 3200), false);
  assert.equal(estimates.posture('sofa', {activity: () => cue}, 3200), true);
  frame(4000);
  frame(5000);
  estimates.end('departure', 6000);
  const day = store.document(read, 'UTC', true);
  assert.equal(day.totals.estimatedPresenceMs, 4000);
  assert.equal(day.totals.estimatedSittingMs, 900);
  assert.equal(day.totals.assumedOwnerSittingMs, 900);
  assert.equal(store.document(read, 'UTC', false).totals.assumedOwnerSittingMs, 0);
  assert.equal(day.totals.ownerSittingMs, 0);
  assert.equal(estimates.posture('sofa', {activity: () => cue}, 5200), false);
  db.close();
});

void test('a stale or changed cue cannot confer a posture or assume a person from an unattended track', () => {
  for (const failure of ['changed', 'expired', 'different-time', 'withdrawn']) {
    const {estimates, store, frame, db} = setup();
    for (const at of [1000, 2000, 3000]) frame(at);
    const candidate = estimates.candidate('sofa'); assert.ok(candidate !== undefined);
    const cue = {candidate, camera: 'reachy' as const, sampledAtMs: 3100, receivedAtMs: 3200, expiresAtMs: 4800, hint: 'sitting'};
    let current: typeof cue | undefined = cue;
    assert.equal(estimates.posture('sofa', {activity: () => current}, 3200), true);
    if (failure === 'changed') cue.hint = 'standing';
    if (failure === 'withdrawn') current = undefined;
    if (failure === 'different-time') cue.sampledAtMs = 1000;
    frame(failure === 'expired' ? 4900 : 4000);
    estimates.end('departure', 5100);
    const day = store.document(read, 'UTC', true);
    assert.equal(day.intervals.length, 1, failure);
    assert.equal(day.totals.assumedOwnerSittingMs, 0, failure);
    db.close();
  }
});

void test('a filtered checkpoint edit never revives pre-edit readings or joins the next visit', () => {
  const {estimates, store, db, frame} = setup();
  for (let at = 1000; at <= 6000; at += 1000) frame(at);
  const [record] = store.document(read, 'UTC', false).intervals;
  assert.ok(record);
  store.edit({action: 'delete', id: record.id, expectedRevision: record.revision}, 6100);
  estimates.edited(record.id, 6100);
  for (const at of [6100, 7100, 8100]) frame(at);
  estimates.end('expiry', 11000);
  assert.equal(store.document(read, 'UTC', false).intervals.length, 0);
  db.close();
});

void test('deleting or correcting a visit retires its derived posture and a late write cannot restore it', () => {
  for (const remove of [false, true]) {
    const {frame, estimates, db, store, saved} = setup();
    for (const at of [1000, 2000, 3000]) frame(at);
    const candidate = estimates.candidate('sofa'); assert.ok(candidate !== undefined);
    const cue = {candidate, camera: 'pc' as const, sampledAtMs: 3100, receivedAtMs: 3200, expiresAtMs: 4800, hint: 'sitting'};
    assert.ok(estimates.posture('sofa', {activity: () => cue}, 3200));
    frame(4000);
    const view = store.document(read, 'UTC', true);
    const visit = view.intervals.find(row => row.id === candidate);
    assert.ok(visit);
    assert.equal(view.totals.estimatedSittingMs, 900);
    const target = {id: candidate, expectedRevision: visit.revision};
    store.edit(remove ? {...target, action: 'delete'} : {...target, action: 'correct',
      replacement: {occupancy: 'occupied', fromAtMs: 1000, toAtMs: 3200, association: 'other', posture: 'standing'}}, 4500);
    const prior = saved.find(row => row.evidence.visual);
    assert.ok(prior);
    assert.equal(store.save(prior), false);
    estimates.end('departure', 6000);
    const result = store.document(read, 'UTC', true);
    assert.equal(result.totals.estimatedSittingMs, 0);
    assert.equal(result.totals.estimatedPresenceMs, 0);
    assert.equal(result.intervals.length, remove ? 0 : 1);
    db.close();
  }
});

void test('explicit adjacent desk and floor visits retain separate totals for an unidentified pet or guest', () => {
  const selection: ActivityConfig = {singleOccupant: true, areas: [{area: 'floor', zoneId: 'mat', reports: []},
    {area: 'desk', zoneId: 'desk', reports: []}]};
  const map: ApartmentZonesRecord = {...plan, zones: selection.areas.map(({zoneId}, index) => ({
    name: zoneId, id: zoneId, roomId: 'studio', start: [index, 0], end: [index + 1, 1]}))};
  const {frame, estimates, db, store} = setup(selection);
  for (const [index, x] of [.4, .4, .4, 1, 1.6, 1.6, 1.6, 2.5, 2.5, 2.5].entries()) frame(1000 * (index + 1), [x], 3, map);
  estimates.end('departure', 11000);
  const result = store.document(read, 'UTC', true);
  assert.equal(result.byArea.floor.estimatedPresenceMs, 2000);
  assert.equal(result.byArea.desk.estimatedPresenceMs, 2000);
  assert.equal(result.totals.estimatedPresenceMs, 4000);
  assert.equal(result.totals.assumedOwnerSittingMs, 0);
  assert.ok(result.intervals.every(row => row.association === 'anonymous' && row.posture === 'unknown'));
  db.close();
});
