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
function setup(areas = config, options: {
  skipProjectionAt?: number;
  adjust?: (batch: SignalBatch, sensor: PresenceObservation) => void; first?: number; late?: boolean;
} = {}) {
  const db = new DatabaseSync(':memory:');
  const store = new ActivityStore(db), saved: Interval[] = [];
  const estimates = new ZoneEstimates(row => {saved.push(row); store.save(row);});
  let sequence = 0;
  let previous: PresenceObservation[] = [];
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
      if (sequence === 1 && options.late !== true) estimates.receive({...batch, event: 'connected', sequence: 1, readings: []}, at);
      const sensor: PresenceObservation = {id: sensorId, sensorId, roomId: 'studio', revision: sequence, mappingRevision: 1, connection: 'connected', reason: 'none',
        occupancy: {value: 'occupied', receivedAtMs}, held: {value: known(false), receivedAtMs}, zones: [],
        targets: [{slot: 1, active: {value: known(true), receivedAtMs}, rawMm: {x: known(x * 1000), y: known(500),
          xReceivedAtMs: receivedAtMs, yReceivedAtMs: receivedAtMs}, calibrationRevision: known(calibration), apartmentMeters: known({x, z: .5})}]};
      options.adjust?.(batch, sensor);
      estimates.receive(batch, at);
      if (previous.length > 0 && options.first === index) {
        const interim = [...previous]; interim[index] = sensor;
        estimates.update(map, interim, observations(areas, map, interim, at, 0, new Map()).at(at), at);
      }
      return sensor;
    });
    if (options.skipProjectionAt === at) return;
    previous = sensors;
    estimates.update(map, sensors, observations(areas, map, sensors, at, 0, new Map()).at(at), at);
  };
  const project = (at: number, extra: PresenceObservation[]) => {
    const sensors = [...previous, ...extra];
    estimates.update(plan, sensors, observations(areas, plan, sensors, at, 0, new Map()).at(at), at);
  };
  return {store, estimates, frame, saved, db, project};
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

void test('a mixed-age pair or an overwritten excursion interrupts support before the next good pair', () => {
  for (const kind of ['mixed', 'excursion', 'competing', 'cached', 'bad-unit']) {
    const {frame, estimates, db, store} = setup(config, {adjust(batch, sensor) {
      if (batch.receivedAtMs !== 4300) return;
      const target = sensor.targets[0], x = batch.readings[3], y = batch.readings[4];
      assert.ok(target && x?.status === 'reported' && y);
      if (kind === 'mixed') {
        batch.readings.pop();
        target.rawMm.yReceivedAtMs = known(3000);
      }
      if (kind === 'cached') x.possiblyCached = true;
      if (kind === 'bad-unit') x.unit = 'cm';
      if (kind === 'excursion' || kind === 'competing') {
        batch.receivedAtMs = 3500;
        const observation = {channel: 'target-2-active', unit: 'binary' as const, status: 'reported' as const,
          possiblyCached: false, receivedAtMs: 3500, value: true};
        if (kind === 'competing') batch.readings.unshift(observation, {...observation, receivedAtMs: 4200, value: false});
        else batch.readings.unshift({...x, value: 4100, receivedAtMs: 3500}, {...y, receivedAtMs: 3500});
      }
    }});
    for (const at of [1000, 2000, 3000, 4300, 5000, 6000]) frame(at);
    estimates.end('departure', 7000);
    assert.deepEqual(store.document(read, 'UTC', true).sessions.map(row => [row.fromAtMs, row.toAtMs]), [[1000, 3000]], kind);
    db.close();
  }
});

void test('moving within the zone gives the same duration with either sensor first and on a late subscription', () => {
  for (const options of [{}, {first: 0}, {first: 1}, {late: true}]) {
    const {frame, estimates, db, store} = setup(config, options);
    for (const [i, x] of [.5, .8, 1.1, 1.4, 1.7, 1.4, 1.1, .8, .5].entries()) frame(1000 * (i + 1), [x, x]);
    estimates.end('departure', 10000);
    assert.equal(store.document(read, 'UTC', true).totals.estimatedPresenceMs, 8000, JSON.stringify(options));
    db.close();
  }
});

void test('new calibration starts a new visit without rewriting or bridging the earlier estimate', () => {
  const {frame, estimates, db, store} = setup();
  for (const at of [1000, 2000, 3000]) frame(at);
  for (const at of [4000, 5000, 6000, 7000]) frame(at, [.7], 4);
  estimates.end('departure', 8000);
  const day = store.document(read, 'UTC', false);
  assert.deepEqual(day.intervals.map(row => [row.evidence.sources[0]?.calibrationRevision, row.fromAtMs, row.toAtMs]),
    [[3, 1000, 3000], [4, 5000, 7000]]);
  assert.equal(day.totals.estimatedPresenceMs, 4000);
  db.close();
});

void test('stored sensor-only visits cannot supply posture or a human association', t => {
  const {frame, estimates, db, store} = setup();
  t.after(() => db.close());
  for (const at of [1000, 2000, 3000]) frame(at);
  estimates.end('departure', 4000);
  const [row] = store.document(read, 'UTC', true).intervals; assert.ok(row);
  db.prepare('UPDATE activity_intervals SET record=?').run(JSON.stringify({...row, posture: 'sitting', association: 'one-human'}));
  assert.throws(() => store.document(read, 'UTC', true), /unavailable/);
});

void test('visual estimates enforce the observation window while a manual correction remains independent', t => {
  const {frame, estimates, db, store} = setup();
  t.after(() => db.close());
  for (const at of [1000, 2000, 3000]) frame(at);
  const candidate = estimates.candidate('sofa'); assert.ok(candidate !== undefined);
  const cue = {candidate, camera: 'pc' as const, sampledAtMs: 3100, receivedAtMs: 3200, expiresAtMs: 4800, hint: 'standing'};
  assert.ok(estimates.posture('sofa', {activity: () => cue}, 3200));
  frame(4000);
  const visual = store.document(read, 'UTC', true).intervals.find(row => row.evidence.visual);
  assert.ok(visual);
  for (const change of [{fromAtMs: 3000}, {toAtMs: 4900}, {recordedAtMs: 4800}, {association: 'anonymous'}, {posture: 'unknown'}]) {
    assert.throws(() => store.save({...visual, revision: 0, ...change} as Interval), /invalid-message/);
  }
  store.edit({action: 'correct', id: visual.id, expectedRevision: visual.revision, replacement: {
    fromAtMs: 3000, toAtMs: 4800, occupancy: 'occupied', posture: 'sitting', association: 'confirmed-owner'}}, 5000);
  assert.equal(store.document(read, 'UTC', false).totals.ownerSittingMs, 1800);
});

void test('a coalesced same-value update cannot erase the break when an axis has gone stale', () => {
  for (const skipProjectionAt of [0, 4300]) {
    const {db, store, estimates, frame} = setup(config, {skipProjectionAt, adjust(batch, state) {
      if (batch.receivedAtMs !== 4300) return;
      batch.readings.pop();
      const target = state.targets[0]; assert.ok(target);
      target.rawMm.yReceivedAtMs = known(3000);
    }});
    for (const at of [1000, 2000, 3000, 4300, 5000, 6000]) frame(at);
    estimates.end('loss', 7000);
    assert.deepEqual(store.document(read, 'UTC', false).sessions.map(row => [row.fromAtMs, row.toAtMs]), [[1000, 3000]]);
    db.close();
  }
});

void test('a different Pro reporting a competing slot interrupts the visit even without a map update', () => {
  for (const publish of [true, false]) for (const combined of [true, false]) {
    const {db, store, estimates, frame, project} = setup();
    const packet: SignalBatch = {sensorId: 'west', runId: '10000000-0000-0000-0000-000000000001', connection: 1,
      mappingRevision: 1, calibrationRevision: known(3), sequence: 1, configured: ['occupancy', 'target-1-active'],
      event: 'connected', readings: [], dropped: 0, receivedAtMs: 500};
    estimates.receive(packet, 500);
    for (const at of [1000, 2000, 3000]) frame(at);
    const candidate = estimates.candidate('sofa'); assert.ok(candidate !== undefined);
    const cue = {candidate, camera: 'pc' as const, sampledAtMs: 3100, receivedAtMs: 3200, expiresAtMs: 4900, hint: 'sitting'};
    assert.ok(estimates.posture('sofa', {activity: () => cue}, 3200));
    const on: SignalReading = {channel: 'target-1-active', unit: 'binary', status: 'reported', value: true,
      receivedAtMs: 3500, possiblyCached: false};
    const off = {...on, value: false, receivedAtMs: 3700};
    estimates.receive({...packet, event: 'readings', sequence: 2, receivedAtMs: 3500, readings: combined ? [on, off] : [on]}, combined ? 3700 : 3500);
    if (!combined) {
      if (publish) {
        const unknown = {status: 'unknown' as const};
        project(3500, [{id: 'west', sensorId: 'west', revision: 1, mappingRevision: 1, reason: 'none', connection: 'connected', roomId: 'studio',
          held: {value: known(false), receivedAtMs: known(1000)}, occupancy: {value: 'occupied', receivedAtMs: known(3500)}, zones: [],
          targets: [{slot: 1, active: {value: known(true), receivedAtMs: known(3500)}, calibrationRevision: known(3), apartmentMeters: unknown,
            rawMm: {x: unknown, y: unknown, xReceivedAtMs: unknown, yReceivedAtMs: unknown}}]}]);
      } else project(3500, []);
      assert.equal(estimates.candidate('sofa'), undefined);
      estimates.receive({...packet, event: 'readings', sequence: 3, receivedAtMs: 3700, readings: [off]}, 3700);
    }
    project(3700, []);
    for (const at of [4000, 5000, 6000]) frame(at);
    estimates.end('loss', 7000);
    const view = store.document(read, 'UTC', true);
    assert.equal(view.totals.assumedOwnerSittingMs, 0);
    assert.deepEqual(view.sessions.map(row => [row.fromAtMs, row.toAtMs]), [[1000, 3000], [4000, 6000]]);
    db.close();
  }
});

void test('split axes in either order use the elapsed motion of a complete point', () => {
  for (const rotated of [false, true]) for (const xFirst of [true, false]) {
    const {db, store, estimates} = setup();
    let sequence = 1, priorAt = 0, priorX = 0;
    const runId = '10000000-0000-0000-0000-000000000000';
    const xs = rotated ? [0, 0, 0, .5, .5, .5] : [.5, .8, 1.1, 1.4, 1.7, 1.4, 1.1, .8, .5];
    for (const [i, x] of xs.entries()) {
      const y = rotated ? 1 - x : .5;
      const start = 1000 * (i + 1);
      for (const second of [false, true]) {
        const at = start + (second ? 20 : 0);
        const xNow = xFirst || second ? x : priorX;
        const yNow = !rotated || !xFirst || second ? y : 1 - priorX;
        const position = rotated ? {x: (xNow + yNow) * Math.SQRT1_2 - .5, z: 1 + (yNow - xNow) * Math.SQRT1_2} : {x: xNow, z: yNow};
        const xAt = xFirst ? start : second ? at : priorAt;
        const yAt = !xFirst ? start : second ? at : priorAt;
        const key = xFirst !== second ? 'target-1-x' : 'target-1-y';
        const sample = (channel: string, value: number | boolean): SignalReading => ({channel, value, status: 'reported',
          unit: typeof value === 'number' ? 'mm' : 'binary', receivedAtMs: at, possiblyCached: false});
        const readings = [sample('held', false), sample('occupancy', true), sample('target-1-active', true),
          sample(key, (key.endsWith('-x') ? x : y) * 1000)];
        estimates.receive({sensorId: 'east', runId, connection: 1, sequence: ++sequence, mappingRevision: 1,
          calibrationRevision: known(3), configured: readings.map(item => item.channel), event: 'readings', receivedAtMs: at, dropped: 0, readings}, at);
        if (i === 0 && !second) continue;
        const receivedAtMs = known(at);
        const sensors: PresenceObservation[] = [{id: 'east', sensorId: 'east', roomId: 'studio', revision: sequence,
          mappingRevision: 1, connection: 'connected', reason: 'none', occupancy: {value: 'occupied', receivedAtMs},
          held: {value: known(false), receivedAtMs}, zones: [], targets: [{slot: 1, active: {value: known(true), receivedAtMs},
            rawMm: {x: known(xNow * 1000), y: known(yNow * 1000), xReceivedAtMs: known(xAt), yReceivedAtMs: known(yAt)},
            calibrationRevision: known(3), apartmentMeters: known(position)}]}];
        estimates.update(plan, sensors, observations(config, plan, sensors, at, 0, new Map()).at(at), at);
      }
      priorX = x; priorAt = start + 20;
    }
    estimates.end('expiry', 12000);
    assert.equal(store.document(read, 'UTC', true).totals.estimatedPresenceMs, (xs.length - 1) * 1000, JSON.stringify({rotated, xFirst}));
    db.close();
  }
});

void test('when a competing source disappears, an earlier point cannot establish a new visit', () => {
  for (const reason of ['gap', 'drop', 'disconnect']) {
    const {db, store, estimates, frame, project} = setup();
    const packet: SignalBatch = {sensorId: 'west', runId: '10000000-0000-0000-0000-000000000001', connection: 1,
      mappingRevision: 1, calibrationRevision: known(3), sequence: 10, configured: ['occupancy', 'target-1-active'],
      event: 'readings', readings: [{channel: 'target-1-active', value: true, status: 'reported', unit: 'binary',
        possiblyCached: false, receivedAtMs: 3500}], dropped: 0, receivedAtMs: 3500};
    for (const at of [1000, 2000, 3000]) frame(at);
    estimates.receive(packet, 3500);
    frame(3600);
    estimates.receive({...packet, event: reason === 'disconnect' ? 'disconnected' : 'readings',
      readings: reason === 'disconnect' ? [] : [{channel: 'occupancy', status: 'reported', value: false, unit: 'binary',
        receivedAtMs: 3900, possiblyCached: false}], sequence: reason === 'gap' ? 12 : 11, dropped: reason === 'drop' ? 1 : 0, receivedAtMs: 3900}, 3900);
    project(3900, []);
    for (const at of [4000, 5000, 6000]) frame(at);
    estimates.end('loss', 7000);
    assert.deepEqual(store.document(read, 'UTC', false).sessions.map(row => [row.fromAtMs, row.toAtMs]),
      [[1000, 3000], [4000, 6000]], reason);
    db.close();
  }
});

void test('each receipt group preserves stale partners before a later simultaneous refresh in either order', () => {
  for (const axis of ['x', 'y']) for (const reverse of [false, true]) {
    const {db, store, estimates, frame} = setup(config, {adjust(batch) {
      if (batch.receivedAtMs !== 5000) return;
      const item = batch.readings.find(entry => entry.channel === 'target-1-' + axis); assert.ok(item);
      if (reverse) batch.readings.reverse();
      batch.receivedAtMs = 4300;
      batch.readings.unshift({...item, receivedAtMs: 4300});
    }});
    for (const at of [1000, 2000, 3000, 5000, 6000]) frame(at);
    estimates.end('loss', 7000);
    assert.deepEqual(store.document(read, 'UTC', false).sessions.map(row => [row.fromAtMs, row.toAtMs]), [[1000, 3000]],
      JSON.stringify({axis, reverse}));
    db.close();
  }
});

void test('a late subscriber remembers an initially active spare even before a qualifying point', () => {
  for (const competing of [true, false]) for (const intermediate of [false, true]) {
    const {db, store, estimates} = setup();
    const active = (value: boolean, at: number) => ({value: known(value), receivedAtMs: known(at)});
    const project = (now: number, point: number, released: boolean) => {
      const pair = {x: known(600), y: known(500), xReceivedAtMs: known(point), yReceivedAtMs: known(point)};
      const state: PresenceObservation = {id: 'east', sensorId: 'east', revision: now, roomId: 'studio', mappingRevision: 1,
        connection: 'connected', reason: 'none', occupancy: {value: 'occupied', receivedAtMs: known(500)}, held: active(false, 500), zones: [],
        targets: [{slot: 1, active: active(true, 500), calibrationRevision: known(3), rawMm: pair, apartmentMeters: known({x: .6, z: .5})},
          {slot: 2, active: active(competing && !released, released ? 3030 : 500), calibrationRevision: known(3),
            rawMm: pair, apartmentMeters: {status: 'unknown'}}]};
      estimates.update(plan, [state], observations(config, plan, [state], now, 2500, new Map()).at(now), now);
    };
    let sequence = 20;
    const emit = (at: number, fields: [string, number | boolean][]) => {
      estimates.receive({sensorId: 'east', runId: '10000000-0000-0000-0000-000000000000', connection: 1, sequence: ++sequence,
        mappingRevision: 1, calibrationRevision: known(3), configured: ['occupancy', 'held', 'target-1-active', 'target-1-x',
          'target-1-y', 'target-2-active'], event: 'readings', receivedAtMs: at, dropped: 0,
        readings: fields.map(([channel, value]) => ({channel, value, status: 'reported', possiblyCached: false,
          receivedAtMs: at, unit: typeof value === 'boolean' ? 'binary' : 'mm'}))}, at + 5);
    };
    const pair = (at: number) => emit(at, [['target-1-x', 600], ['target-1-y', 500]]);
    project(2500, 500, false);
    pair(3000);
    if (intermediate) project(3010, 3000, false);
    emit(3030, [['target-2-active', false]]);
    project(3040, 3000, true);
    for (const at of [4000, 5000]) {pair(at); project(at + 10, at, true);}
    estimates.end('loss', 5500);
    assert.equal(store.document(read, 'UTC', false).totals.estimatedPresenceMs, competing ? 0 : 2000,
      JSON.stringify({competing, intermediate}));
    db.close();
  }
});

void test('a tied coordinate in the next batch completes the same point in either order', () => {
  for (const at of [4200, 4201, 5000]) for (const axis of ['x', 'y']) for (const between of [false, true]) {
    let offset = 0;
    const {frame, estimates, db, store} = setup(config, {adjust(batch, sensor) {
      batch.sequence += offset;
      if (batch.receivedAtMs !== at) return;
      const other = axis === 'x' ? 'y' : 'x';
      const split = batch.readings.filter(item => item.channel !== 'target-1-' + other);
      const remaining = batch.readings.filter(item => item.channel === 'target-1-' + other);
      estimates.receive({...batch, readings: split}, at);
      if (between) {
        const mixed = structuredClone(sensor);
        const target = mixed.targets[0]; assert.ok(target);
        target.rawMm[other === 'x' ? 'xReceivedAtMs' : 'yReceivedAtMs'] = known(3000);
        target.apartmentMeters = {status: 'unknown'};
        estimates.update(plan, [mixed], [], at);
      }
      batch.sequence++;
      offset++;
      batch.readings = remaining;
    }});
    for (const time of [1000, 2000, 3000, at, at + 1000, at + 2000]) frame(time);
    estimates.end('loss', at + 3000);
    assert.deepEqual(store.document(read, 'UTC', true).sessions.map(row => [row.fromAtMs, row.toAtMs]),
      [[1000, at + 2000]], JSON.stringify({at, axis, between}));
    db.close();
  }
});

void test('an unrelated stock zone going vacant cannot break an uninterrupted point visit', () => {
  const {frame, estimates, db, store} = setup(config, {adjust(batch) {
    batch.readings.push({channel: 'zone-hall', status: 'reported', unit: 'binary', value: batch.receivedAtMs < 5000,
      receivedAtMs: batch.receivedAtMs, possiblyCached: false});
  }});
  for (const time of [1000, 2000, 3000, 4000, 5000, 6000, 7000]) frame(time);
  estimates.end('loss', 8000);
  assert.deepEqual(store.document(read, 'UTC', true).sessions.map(row => [row.fromAtMs, row.toAtMs]), [[1000, 7000]]);
  db.close();
});

void test('a bound stock report still breaks its own visit when a later reading in the batch restores it', () => {
  const areas: ActivityConfig = {areas: [{area: 'couch', zoneId: 'sofa', reports: [{sensorId: 'east', zoneId: 'hall'}]}],
    singleOccupant: false};
  const {frame, estimates, db, store} = setup(areas, {adjust(batch, sensor) {
    const at = batch.receivedAtMs;
    const active: SignalReading = {channel: 'zone-hall', status: 'reported', unit: 'binary', value: true,
      receivedAtMs: at, possiblyCached: false};
    if (at === 5000) {
      batch.receivedAtMs = 4900;
      batch.readings.unshift({...active, receivedAtMs: 4900, value: false});
    }
    batch.readings.push(active);
    sensor.zones.push({id: 'hall', roomId: 'studio', value: 'occupied', receivedAtMs: known(at)});
    sensor.targets = [];
  }});
  for (const time of [1000, 2000, 3000, 4000, 5000, 6000, 7000]) frame(time);
  estimates.end('loss', 8000);
  assert.deepEqual(store.document(read, 'UTC', true).sessions.map(row => [row.fromAtMs, row.toAtMs]), [[1000, 4000], [5000, 7000]]);
  db.close();
});

void test('stock channel suffixes cannot create a target or interrupt an unrelated measurement', () => {
  for (const suffix of ['active', 'hall-active', 'target-2-active', 'hall-x', 'occupancy']) {
    const {frame, estimates, db, store} = setup(config, {adjust(batch) {
      batch.readings.push({channel: 'zone-' + suffix, status: 'reported', unit: 'binary', value: batch.receivedAtMs < 5000,
        receivedAtMs: batch.receivedAtMs, possiblyCached: false});
    }});
    for (const time of [1000, 2000, 3000, 4000, 5000, 6000, 7000]) frame(time);
    estimates.end('loss', 8000);
    assert.equal(store.document(read, 'UTC', true).totals.estimatedPresenceMs, 6000, suffix);
    db.close();
  }
});

void test('a late subscriber ignores changed, invalid and delayed coordinates from an inactive spare', () => {
  for (const mode of ['change', 'invalid', 'split']) {
    const {frame, estimates, db, store} = setup(config, {late: true, adjust(batch, sensor) {
      const at = batch.receivedAtMs;
      const target = sensor.targets[0]; assert.ok(target);
      sensor.targets.push({...target, slot: 2, active: {value: known(false), receivedAtMs: known(100)},
        apartmentMeters: {status: 'unknown'}});
      if (at < 2000) return;
      const reading = {channel: 'target-2-x', receivedAtMs: at, unit: 'mm' as const, possiblyCached: false};
      batch.readings.push(mode === 'invalid' ? {...reading, status: 'invalid'} :
        {...reading, status: 'reported', value: 350 + at / 1000});
      if (mode !== 'split' || at === 2000) batch.readings.push({...reading, channel: 'target-2-y', status: 'reported', value: 400});
    }});
    for (const time of [1000, 2000, 3000, 4000, 5000, 6000, 7000]) frame(time);
    estimates.end('loss', 8000);
    assert.equal(store.document(read, 'UTC', true).totals.estimatedPresenceMs, 6000, mode);
    db.close();
  }
});

void test('an intermediate vacancy on a mapped report interrupts a point even before the first occupied report', () => {
  for (const room of ['studio', 'elsewhere']) for (const split of [false, true]) {
    const areas: ActivityConfig = {areas: [{area: 'couch', zoneId: 'sofa', reports: [{sensorId: 'east', zoneId: 'hall'}]}],
      singleOccupant: false};
    let offset = 0;
    const {frame, estimates, db, store} = setup(areas, {adjust(batch, sensor) {
      const at = batch.receivedAtMs;
      batch.sequence += offset;
      sensor.zones.push({id: 'hall', roomId: room, value: 'unknown', receivedAtMs: known(at)});
      if (at !== 5000) return;
      const vacancy: SignalReading = {channel: 'zone-hall', status: 'reported', value: false, unit: 'binary',
        receivedAtMs: 4900, possiblyCached: false};
      if (split) {
        estimates.receive({...batch, readings: [vacancy], receivedAtMs: 4900}, 4900);
        batch.sequence++; offset++;
      } else {
        batch.receivedAtMs = 4900;
        batch.readings.unshift(vacancy);
      }
      batch.readings.push({channel: 'zone-hall', status: 'missing', unit: 'binary', receivedAtMs: at, possiblyCached: false});
    }});
    for (const time of [1000, 2000, 3000, 4000, 5000, 6000, 7000]) frame(time);
    estimates.end('loss', 8000);
    assert.deepEqual(store.document(read, 'UTC', true).sessions.map(row => [row.fromAtMs, row.toAtMs]),
      room === 'studio' ? [[1000, 4000], [5000, 7000]] : [[1000, 7000]], JSON.stringify({split, room}));
    db.close();
  }
});

void test('a mapped vacancy from the other Pro interrupts the zone even when room occupancy is false', () => {
  for (const room of ['studio', 'elsewhere']) for (const delivery of ['combined', 'split', 'projected', 'restored', 'unbound', 'silent-unbound']) {
    const areas: ActivityConfig = {areas: [{area: 'couch', zoneId: 'sofa', reports: [{sensorId: 'west', zoneId: 'hall'}]}],
      singleOccupant: false};
    let east: PresenceObservation | undefined, offset = 0;
    const {frame, estimates, db, store} = setup(areas, {adjust(batch, sensor) {
      const at = batch.receivedAtMs;
      if (sensor.sensorId === 'east') {
        if (at === 4000) east = structuredClone(sensor);
        return;
      }
      batch.sequence += offset;
      sensor.targets = [];
      sensor.occupancy.value = 'vacant';
      sensor.zones.push({id: 'hall', roomId: room, value: 'unknown', receivedAtMs: known(at)});
      const flag = (channel: string, time: number): SignalReading => ({channel, status: 'reported', value: false,
        unit: 'binary', receivedAtMs: time, possiblyCached: false});
      batch.readings = [flag('held', at), flag('occupancy', at)];
      if (at !== 5000) return;
      assert.ok(east);
      const vacancy = [flag('occupancy', 4500), flag('zone-hall', 4500)];
      const missing: SignalReading = {channel: 'zone-hall', status: 'missing', unit: 'binary',
        receivedAtMs: 4600, possiblyCached: false};
      batch.configured = ['held', 'occupancy', 'zone-hall'];
      const show = (previous: PresenceObservation, time: number, value: 'vacant' | 'unknown') => {
        const sensors = [previous, {...sensor, occupancy: {value: 'vacant' as const, receivedAtMs: known(4500)},
          held: {value: known(false), receivedAtMs: known(4000)}, zones: [{id: 'hall', roomId: room, value, receivedAtMs: known(time)}]}];
        estimates.update(plan, sensors, observations(areas, plan, sensors, time, 0, new Map()).at(time), time);
      };
      if (delivery === 'combined') {
        batch.receivedAtMs = 4500;
        batch.readings.unshift(...vacancy, missing);
      } else {
        estimates.receive({...batch, receivedAtMs: 4500, readings: vacancy}, 4500);
        if (delivery !== 'split' && delivery !== 'silent-unbound') show(east, 4500, 'vacant');
        batch.sequence++;
        estimates.receive({...batch, receivedAtMs: 4600, readings: [missing]}, 4600);
        if (delivery === 'restored') show(east, 4600, 'unknown');
        if (delivery.endsWith('unbound')) {
          sensor.zones = [];
          estimates.update(plan, [east], observations(areas, plan, [east], 4600, 0, new Map()).at(4600), 4600);
        }
        batch.sequence++;
        offset += 2;
      }
    }});
    for (const time of [1000, 2000, 3000, 4000, 5000, 6000, 7000]) frame(time, [.6, .6]);
    estimates.end('loss', 8000);
    const sessions = store.document(read, 'UTC', false).sessions.map(row => [row.fromAtMs, row.toAtMs]);
    db.close();
    assert.deepEqual(sessions, room === 'studio' ? [[1000, 4000], [5000, 7000]] : [[1000, 7000]], room + '/' + delivery);
  }
});

void test('removing a binding after a vacancy cannot revive an older point from the other Pro', () => {
  const areas: ActivityConfig = {areas: [{area: 'couch', zoneId: 'sofa', reports: [{sensorId: 'west', zoneId: 'hall'}]}],
    singleOccupant: false};
  let east: PresenceObservation | undefined, west: SignalBatch | undefined;
  const {frame, estimates, store, db} = setup(areas, {adjust(batch, sensor) {
    if (sensor.sensorId === 'east') {east = sensor; return;}
    const at = batch.receivedAtMs;
    batch.readings = batch.readings.filter(item => !item.channel.startsWith('target-'));
    batch.sequence += at >= 5000 ? 1 : 0;
    sensor.targets = [];
    if (at <= 4000) sensor.zones.push({id: 'hall', roomId: 'studio', value: 'unknown', receivedAtMs: known(at)});
    west = batch;
  }});
  for (const time of [1000, 2000, 3000, 4000]) frame(time, [.6, .6]);
  assert.ok(east && west);
  estimates.receive({...west, sequence: west.sequence + 1, receivedAtMs: 4500, configured: ['zone-hall'],
    readings: [{channel: 'zone-hall', receivedAtMs: 4500, possiblyCached: false, status: 'reported', unit: 'binary', value: false}]}, 4500);
  estimates.update(plan, [east], observations(areas, plan, [east], 4600, 0, new Map()).at(4600), 4600);
  for (const time of [5000, 6000, 7000]) frame(time, [.6, .6]);
  estimates.end('loss', 8000);
  const sessions = store.document(read, 'UTC', false).sessions.map(row => [row.fromAtMs, row.toAtMs]);
  db.close();
  assert.deepEqual(sessions, [[1000, 4000], [5000, 7000]]);
});

void test('the vacancy boundary survives either delivery order, withdrawal, and loss of the other Pro', () => {
  for (const room of ['studio', 'elsewhere']) for (const order of ['early', 'late', 'projected', 'during', 'lost', 'tied', 'held']) {
    for (const split of [false, true]) {
      const areas: ActivityConfig = {areas: [{area: 'couch', zoneId: 'sofa', reports: [{sensorId: 'west', zoneId: 'hall'}]}],
        singleOccupant: false};
      let east: PresenceObservation | undefined, west: PresenceObservation | undefined, last: SignalBatch | undefined;
      const {frame, estimates, store, db} = setup(areas, {adjust(batch, sensor) {
        if (sensor.sensorId === 'east') {east = structuredClone(sensor); return;}
        sensor.targets = [];
        sensor.occupancy.value = 'vacant';
        sensor.zones = [{id: 'hall', roomId: room, value: 'unknown', receivedAtMs: known(batch.receivedAtMs)}];
        batch.readings = [{channel: 'held', status: 'reported', unit: 'binary', value: order === 'held',
          receivedAtMs: batch.receivedAtMs, possiblyCached: false}];
        west = sensor; last = batch;
      }});
      for (const at of [1000, 2000, 3000, 4000]) frame(at, [.6, .6]);
      assert.ok(last && east && west);
      const peer = west;
      const project = (at: number, bound: boolean) => {
        assert.ok(east);
        const sensors = bound ? [east, peer] : [east];
        estimates.update(plan, sensors, observations(areas, plan, sensors, at, 0, new Map()).at(at), at);
      };
      let seq = last.sequence;
      const send = (now: number, ...readings: SignalReading[]) => {
        const first = readings[0]; assert.ok(first && last);
        estimates.receive({...last, sequence: ++seq, receivedAtMs: first.receivedAtMs, readings}, now);
        project(now, true);
      };
      const vacancy: SignalReading = {channel: 'zone-hall', status: 'reported', unit: 'binary',
        receivedAtMs: 4500, value: false, possiblyCached: false};
      const release: SignalReading = {channel: 'zone-hall', status: 'missing', unit: 'binary',
        receivedAtMs: order === 'during' ? 5500 : 4600, possiblyCached: false};
      const hold: SignalReading = {...vacancy, channel: 'held', value: order !== 'held'};
      if (order === 'projected') {
        peer.zones = [{id: 'hall', roomId: room, value: 'vacant', receivedAtMs: known(4500)}];
        project(4500, true);
      }
      if (order === 'late') {frame(5000); project(5000, true);}
      const now = order === 'late' ? 5500 : 4500;
      const during = order === 'during' || order === 'lost';
      if (during) {
        send(now, vacancy);
        frame(5000);
        project(5000, true);
        if (order === 'lost') estimates.receive({...last, sequence: ++seq, receivedAtMs: 5500, event: 'disconnected', readings: []}, 5500);
        else send(5500, release);
      } else if (order === 'tied' || order === 'held') {
        if (split) {send(now, vacancy); send(now, hold);} else send(now, vacancy, hold);
        send(4600, {...hold, receivedAtMs: 4600, value: false}, release);
      } else if (split) {send(now, vacancy); send(Math.max(now, 4600), release);}
      else send(Math.max(now, 4600), vacancy, release);
      project(order === 'late' || during ? 5500 : 4600, false);
      for (const time of order === 'late' || during ? [6000, 7000, 8000] : [5000, 6000, 7000, 8000]) frame(time);
      estimates.end('loss', 9000);
      const sessions = store.document(read, 'UTC', false).sessions.map(row => [row.fromAtMs, row.toAtMs]);
      db.close();
      assert.deepEqual(sessions, room !== 'studio' || order === 'held' ? [[1000, 8000]] :
        [[1000, 4000], [during ? 6000 : 5000, 8000]], JSON.stringify({room, order, split}));
    }
  }
});

void test('peer checkpoints wait for every earlier and tied zone event across projection changes', () => {
  for (const room of ['studio', 'elsewhere']) for (const split of [true, false]) {
    for (const mode of ['two', 'tied', 'projected', 'held', 'removed', 'disconnected', 'silent']) {
      const areas: ActivityConfig = {areas: [{area: 'couch', zoneId: 'sofa', reports: [{sensorId: 'west', zoneId: 'hall'}]}],
        singleOccupant: false};
      let east: PresenceObservation | undefined, west: PresenceObservation | undefined, last: SignalBatch | undefined;
      const {frame, estimates, store, db} = setup(areas, {adjust(batch, sensor) {
        if (sensor.sensorId === 'east') {east = sensor; return;}
        sensor.targets = [];
        const at = batch.receivedAtMs;
        sensor.zones = [{id: 'hall', roomId: room, value: 'unknown', receivedAtMs: known(4000)}];
        batch.readings = [{channel: 'held', status: 'reported', value: false, unit: 'binary', possiblyCached: false, receivedAtMs: at}];
        if (at > 4000) batch.sequence = 1;
        else last = batch;
        west = sensor;
      }});
      for (let at = 1000; at <= 6000; at += 1000) frame(at, [.6, .6]);
      assert.ok(east && west && last);
      const project = (now: number) => {
        assert.ok(east && west);
        const sensors = [east, west];
        estimates.update(plan, sensors, observations(areas, plan, sensors, now, 0, new Map()).at(now), now);
      };
      const vacancy = (receivedAtMs: number, channel = 'zone-hall'): SignalReading => ({channel, status: 'reported',
        value: false, receivedAtMs, unit: 'binary', possiblyCached: false});
      const missing = (receivedAtMs: number): SignalReading => ({channel: 'zone-hall', status: 'missing',
        receivedAtMs, unit: 'binary', possiblyCached: false});
      if (mode === 'projected') west.zones = [{id: 'hall', roomId: room, value: 'vacant', receivedAtMs: known(4500)}];
      if (mode === 'held') west.held = {value: known(true), receivedAtMs: known(4700)};
      if (mode === 'removed') west.zones = [];
      if (mode === 'disconnected') west.connection = 'disconnected';
      project(6100);
      const events = mode === 'two' ? [vacancy(4500), missing(4600), vacancy(6500), missing(6600)] :
        mode === 'tied' ? [vacancy(6000, 'held'), vacancy(6000), missing(6100)] :
        [vacancy(4500), missing(mode === 'projected' ? 6500 : 4600)];
      const now = Math.max(6100, events.at(-1)?.receivedAtMs ?? 0);
      let seq = last.sequence;
      if (mode !== 'silent') for (const readings of split ? events.map(event => [event]) : [events]) {
        const first = readings[0]; assert.ok(first);
        estimates.receive({...last, sequence: ++seq, readings, receivedAtMs: first.receivedAtMs}, now);
        project(now);
      }
      for (let at = 7000; at <= 10000; at += 1000) frame(at, [.6, .6]);
      estimates.end('loss', 11000);
      const sessions = store.document(read, 'UTC', false).sessions.map(row => [row.fromAtMs, row.toAtMs]);
      db.close();
      const expected = room !== 'studio' || mode === 'silent' ? [[1000, 10000]] :
        [[1000, mode === 'tied' ? 5000 : 4000], [['two', 'tied', 'projected'].includes(mode) ? 7000 : 5000, 10000]];
      assert.deepEqual(sessions, expected, JSON.stringify({mode, room, split}));
    }
  }
});

void test('a silent mapped peer cannot hide a real departure or extend a visit through a target gap', () => {
  for (const mode of ['departure', 'loss', 'slot', 'hold']) {
    const areas: ActivityConfig = {areas: [{area: 'couch', zoneId: 'sofa', reports: [{sensorId: 'west', zoneId: 'hall'}]}],
      singleOccupant: false};
    const {frame, estimates, store, db} = setup(areas, {adjust(batch, sensor) {
      const at = batch.receivedAtMs;
      if (sensor.sensorId === 'west') {
        sensor.targets = [];
        sensor.zones = [{id: 'hall', roomId: 'studio', value: 'unknown', receivedAtMs: known(1000)}];
        batch.readings = [{channel: 'held', status: 'reported', value: false, unit: 'binary', possiblyCached: false, receivedAtMs: at}];
        if (at > 1000) batch.sequence = 1;
      } else if (at === 5000) {
        if (mode === 'slot') {
          const target = sensor.targets[0]; assert.ok(target);
          target.active.value = known(false);
          batch.readings = [{channel: 'target-1-active', status: 'reported', value: false, unit: 'binary', receivedAtMs: at, possiblyCached: false}];
        }
        if (mode === 'hold') {
          sensor.held.value = known(true);
          batch.readings = [{channel: 'held', status: 'reported', value: true, unit: 'binary', receivedAtMs: at, possiblyCached: false}];
        }
        if (mode === 'loss') batch.dropped = 1;
      }
    }});
    for (let at = 1000; at <= 9000; at += 1000) frame(at, [at === 5000 && mode === 'departure' ? 2.1 : .6, .6]);
    estimates.end('loss', 10000);
    const sessions = store.document(read, 'UTC', false).sessions.map(row => [row.fromAtMs, row.toAtMs]);
    db.close();
    assert.deepEqual(sessions, [[1000, 4000], [6000, 9000]], mode);
  }
});
