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
  projectionFirst?: number | 'always';
  dropAt?: number;
  adjust?: (batch: SignalBatch, sensor: PresenceObservation) => void; first?: number; late?: boolean;
} = {}) {
  const db = new DatabaseSync(':memory:');
  const store = new ActivityStore(db), saved: Interval[] = [];
  const estimates = new ZoneEstimates((row, previous) => {saved.push(row); store.save(row, previous);},
    (period, zones) => store.vacancies(period, zones));
  let sequence = 0;
  let previous: PresenceObservation[] = [];
  const frame = (at: number, xs = [.6], calibration = 3, map = plan, now = at) => {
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
      if (options.projectionFirst === at || options.projectionFirst === 'always') {
        estimates.update(map, [sensor], observations(areas, map, [sensor], now, 0, new Map()).at(now), now);
      }
      if (options.dropAt !== at) estimates.receive(batch, now);
      if (previous.length > 0 && options.first === index) {
        const interim = [...previous]; interim[index] = sensor;
        estimates.update(map, interim, observations(areas, map, interim, now, 0, new Map()).at(now), now);
      }
      return sensor;
    });
    if (options.skipProjectionAt === at) return;
    previous = sensors;
    estimates.update(map, sensors, observations(areas, map, sensors, now, 0, new Map()).at(now), now);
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
  const place = store.measures({day: read.day}, 'UTC', true).places.couch;
  assert.equal(place.estimatedSittingMs, 900);
  assert.equal(place.assumedOwnerSittingMs, 900);
  assert.equal(place.ownerSittingMs, 0);
  assert.equal(place.sittingMs, 0);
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

function walk(options: {visits?: number; dwell?: number; interrupt?: number; conflict?: number;
  tail?: number; projectionFirst?: number | 'always'; dropAt?: number; skew?: boolean; change?: number; overlap?: boolean; kitchen?: boolean; stations?: boolean; gap?: number; offset?: number} = {}) {
  const map: ApartmentZonesRecord = {...plan, zones: [
    {id: 'left', roomId: 'studio', name: 'Left', start: [0, 0], end: [options.overlap === true ? 1.1 : 1, 1]},
    {id: 'right', roomId: 'studio', name: 'Right', start: [1, 0], end: [2, 1]}]};
  const world = setup({singleOccupant: true, areas: map.zones.map(zone => ({
    area: options.kitchen === true ? 'kitchen' : 'floor', zoneId: zone.id, reports: [],
    ...(options.stations === true ? {workArea: zone.id === 'left' ? 'sink' as const : 'preparation' as const} : {}),
  }))}, {...(options.projectionFirst !== undefined ? {projectionFirst: options.projectionFirst} : {}),
    ...(options.dropAt !== undefined ? {dropAt: options.dropAt} : {}), adjust(batch, sensor) {
    if (options.skew !== true || batch.receivedAtMs !== 8000) return;
    // The old point completed at 8000. A new position at 8400 is a jump,
    // even if one axis of the old point arrived early.
    batch.receivedAtMs = 7200;
    const first = batch.readings.find(item => item.channel === 'target-1-x');
    const raw = sensor.targets[0]?.rawMm;
    assert.ok(first && raw);
    first.receivedAtMs = 7200;
    raw.xReceivedAtMs = known(7200);
    batch.readings.sort((a, b) => a.receivedAtMs - b.receivedAtMs);
  }});
  let at = options.offset ?? 1000;
  for (let visit = 0; visit < (options.visits ?? 7); visit++) {
    if (visit === 1 && options.skew === true) at -= 600;
    if (visit === options.interrupt) world.estimates.lost(at);
    if (visit === options.gap) at += 3000;
    const x = visit % 2 === 0 ? .5 : 1.5;
    for (let second = 0; second <= (visit === 6 ? options.tail ?? options.dwell ?? 7 : options.dwell ?? 7); second++) {
      const xs = visit === options.conflict && second === 1 ? [x, 2 - x] : [x];
      world.frame(at, xs, visit >= (options.change ?? Infinity) ? 4 : 3, map);
      at += 1000;
    }
  }
  return {...world, at, map};
}

void test('only continuous plausible turns on the same track give a pacing estimate, and removing a step breaks it', t => {
  const {store, estimates, db, at} = walk();
  t.after(() => db.close());
  estimates.end('loss', at);
  const measure = () => store.measures({day: '1970-01-01'}, 'UTC').pacing;
  const result = measure();
  assert.equal(result.estimatedMs, 50000);
  assert.equal(result.paths.length, 1);
  assert.equal(result.paths[0]?.ids.length, 7);
  assert.equal(result.status, 'estimated');
  assert.equal(result.coveredMs, 55000);
  assert.equal(result.unknownMs, 86400000 - 55000);
  const step = store.document(read, 'UTC', true).intervals[3]; assert.ok(step);
  store.edit({action: 'delete', id: step.id, expectedRevision: step.revision}, at);
  assert.equal(measure().estimatedMs, 0);
  assert.equal(new ActivityStore(db).measures({day: '1970-01-01'}, 'UTC').pacing.paths.length, 0);
});

void test('ordinary trips, rapid turns, overlaps, pauses, a guest, and lost or reassigned tracks reset pacing', () => {
  for (const options of [{visits: 6}, {dwell: 1}, {dwell: 6}, {dwell: 30}, {overlap: true},
    {gap: 2}, {interrupt: 2}, {conflict: 2}, {change: 2}]) {
    const {store, estimates, db, at} = walk(options);
    estimates.end('departure', at);
    const result = store.measures({day: '1970-01-01'}, 'UTC');
    assert.equal(result.pacing.estimatedMs, 0, JSON.stringify(options));
    if (options.visits === 6) assert.equal(result.pacing.status, 'no-pattern');
    assert.equal(result.cooking.status, 'unknown');
    db.close();
  }
});

void test('cross-midnight overlapping pacing windows contribute each second only once', () => {
  const {store, estimates, db, at} = walk({visits: 9, offset: 86400000 - 25000});
  estimates.end('loss', at);
  const query = (day: string) => store.measures({day}, 'UTC').pacing;
  assert.equal(query('1970-01-01').estimatedMs, 25000);
  assert.equal(query('1970-01-02').estimatedMs, 41000);
  db.close();
});

void test('a fresh kitchen transition can suggest a question but has no speech, identity or cooking authority', () => {
  const ordinary = walk({kitchen: true, visits: 4});
  assert.equal(ordinary.estimates.kitchenOpportunity(ordinary.at), undefined);
  ordinary.db.close();
  const {store, estimates, db, at} = walk({kitchen: true, visits: 4, stations: true});
  const hint = estimates.kitchenOpportunity(at);
  assert.equal(hint?.reason, 'kitchen-work-area-change');
  assert.equal(hint?.fromAtMs, 1000);
  assert.equal(hint?.observedAtMs, at - 1000);
  assert.equal(estimates.kitchenOpportunity(at + 2500), undefined);
  const first = store.document(read, 'UTC', false).intervals[0];
  assert.ok(first);
  estimates.edited(first.id, at);
  assert.equal(estimates.kitchenOpportunity(at), undefined);
  estimates.end('loss', at);
  assert.equal(estimates.kitchenOpportunity(at), undefined);
  const result = store.measures({day: '1970-01-01'}, 'UTC');
  assert.equal(result.cooking.status, 'unknown');
  assert.equal(result.pacing.estimatedMs, 0);
  db.close();
});

void test('the preferred point clock also limits movement across the boundary between zones', t => {
  const {store, estimates, db, at} = walk({skew: true});
  t.after(() => db.close());
  estimates.end('departure', at);
  const {pacing} = store.measures({day: '1970-01-01'}, 'UTC');
  assert.equal(pacing.estimatedMs, 0);
});

void test('a visit with a revised track cannot be spliced into an existing path', t => {
  const {store, estimates, db, at} = walk();
  t.after(() => db.close());
  estimates.end('loss', at);
  const result = () => store.measures({day: '1970-01-01'}, 'UTC').pacing;
  assert.equal(result().estimatedMs, 50000);
  const step = store.document(read, 'UTC', false).intervals[3];
  assert.ok(step);
  const expectedRevision = step.revision;
  store.edit({action: 'correct', id: step.id, expectedRevision, replacement: {
    fromAtMs: step.fromAtMs, toAtMs: step.toAtMs, association: 'other', occupancy: 'occupied', posture: 'unknown'}}, at);
  assert.equal(result().estimatedMs, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM activity_crossings WHERE arrival=? OR departure=?').get(step.id, step.id)?.n, 0);
});

void test('projection first and matching signal first preserve the same supported crossings', () => {
  for (const projectionFirst of [9000, 'always'] as const) {
    const {estimates, db, store, at} = walk({projectionFirst, kitchen: true, stations: true});
    assert.equal(estimates.kitchenOpportunity(at)?.fromAtMs, 1000);
    estimates.end('loss', at);
    assert.equal(store.measures({day: read.day}, 'UTC').pacing.estimatedMs, 50000);
    db.close();
  }
  for (const interruption of [{dropAt: 9000}, {gap: 1}, {change: 1}, {interrupt: 1}, {conflict: 1}]) {
    const {estimates, db, store, at} = walk({projectionFirst: 'always', ...interruption});
    estimates.end('loss', at);
    assert.equal(store.measures({day: read.day}, 'UTC').pacing.estimatedMs, 0, JSON.stringify(interruption));
    db.close();
  }
});

void test('a second counter does not erase either kitchen continuity or an earlier role change', () => {
  for (const roles of [['sink', 'preparation', 'preparation'], ['sink', 'sink', 'stove'], ['sink', 'sink', 'sink'],
    ['sink', undefined, 'stove'], ['sink', undefined, 'sink'], [undefined, 'sink', 'stove']] as const) {
    const map: ApartmentZonesRecord = {...plan, zones: roles.map((name, i) =>
      ({id: 'area' + String(i), name: name ?? 'Kitchen', roomId: 'studio', start: [i, 0], end: [i + 1, 1]}))};
    const {db, frame, estimates} = setup({singleOccupant: true, areas: roles.map((workArea, i) =>
      ({area: 'kitchen', zoneId: 'area' + String(i), ...(workArea !== undefined ? {workArea} : {}), reports: []}))});
    for (let step = 0; step <= 31; step++) frame((step + 1) * 1000, [Math.min(2, Math.floor(step / 10)) + .5], 3, map);
    assert.equal(estimates.kitchenOpportunity(32000)?.fromAtMs, new Set(roles.filter(role => role !== undefined)).size > 1 ? 1000 : undefined, roles.join('/'));
    db.close();
  }
});

void test('a raw vacancy correction breaks the whole path before clipping and rules out coverage at the correction', t => {
  const world = walk();
  t.after(() => world.db.close());
  world.estimates.end('loss', world.at);
  const {store} = correctRaw(world, 3, 25000, 32000);
  assert.equal(store.measures({day: read.day}, 'UTC').pacing.estimatedMs, 0);
  assert.equal(store.measures({fromAtMs: '1000', toAtMs: '5000'}, 'UTC').pacing.estimatedMs, 0);
  const {pacing} = store.measures({fromAtMs: '25000', toAtMs: '32000'}, 'UTC');
  assert.equal(pacing.coveredMs, 0);
  assert.equal(pacing.unknownMs, 7000);
});

function correctRaw(world: ReturnType<typeof walk>, stepIndex: number, fromAtMs: number, toAtMs: number) {
  const {db, store, estimates, at} = world;
  const step = store.document({mode: 'filtered', fromAtMs: '0', toAtMs: String(at)}, 'UTC', false).intervals[stepIndex]; assert.ok(step);
  const {filter: _filter, ...evidence} = step.evidence;
  store.save({...step, evidence: {...evidence, algorithm: 'reported'}, basis: 'point', revision: 0,
    id: 'raw-step', continuityId: 'raw-step'});
  store.edit({action: 'correct', id: 'raw-step', expectedRevision: store.revision(), replacement: {
    fromAtMs, toAtMs, posture: 'unknown', association: 'anonymous', occupancy: 'vacant'}}, at);
  estimates.edited('raw-step', at);
  return {db, store};
}

void test('a late correction cannot erase earlier pacing or credit the corrected part of a long final step', t => {
  const world = walk({tail: 251});
  t.after(() => world.db.close());
  world.estimates.end('loss', world.at);
  const {store} = correctRaw(world, 6, 260000, 270000);
  const range = (from: number, to: number) =>
    store.measures({fromAtMs: String(from), toAtMs: String(to)}, 'UTC').pacing;
  for (const to of [51000, 80000, 80001, 300000]) assert.equal(range(1000, to).estimatedMs, 50000);
  assert.equal(range(1000, 5000).estimatedMs, 4000);
  assert.equal(range(1000, 300000).coveredMs, 289000);
  assert.equal(range(260000, 270000).coveredMs, 0);
  assert.equal(range(270000, 300000).coveredMs, 30000);
});

void test('a corrected gap breaks links and every turn still needs two continuous seconds', () => {
  for (const [index, from, to, expected] of [[3, 28000, 29000, 0], [6, 50999, 51500, 0],
    [6, 51000, 51500, 50000], [0, 3000, 4000, 47000]] as const) {
    const world = walk();
    world.estimates.end('loss', world.at);
    const {db, store} = correctRaw(world, index, from, to);
    assert.equal(store.measures({day: read.day}, 'UTC').pacing.estimatedMs, expected, String(from));
    db.close();
  }
});

void test('an edited raw vacancy ends only a kitchen suggestion that relies on it', () => {
  for (const affected of [true, false]) {
    const world = walk({kitchen: true, stations: true});
    const {estimates, at} = world;
    assert.ok(estimates.kitchenOpportunity(at));
    correctRaw(world, affected ? 5 : 4, 41000, 48000);
    assert.equal(estimates.kitchenOpportunity(at) === undefined, affected);
    world.db.close();
  }
});

void test('daily pacing and coverage remain additive across a later correction after midnight', t => {
  const day = 86400000;
  const world = walk({offset: day - 55000, tail: 249});
  t.after(() => world.db.close());
  world.estimates.end('loss', world.at);
  const {store} = correctRaw(world, 6, day + 204000, day + 214000);
  const first = store.measures({day: '1970-01-01'}, 'UTC').pacing;
  const second = store.measures({day: '1970-01-02'}, 'UTC').pacing;
  const together = store.measures({fromDay: '1970-01-01', untilDay: '1970-01-03'}, 'UTC').pacing;
  assert.equal(first.estimatedMs, 50000);
  assert.equal(second.estimatedMs, 0);
  assert.equal(together.estimatedMs, first.estimatedMs + second.estimatedMs);
  assert.equal(together.coveredMs, first.coveredMs + second.coveredMs);
  assert.equal(together.unknownMs, first.unknownMs + second.unknownMs);
});

void test('a corrected vacancy between the last point and the kitchen read cancels the suggestion', () => {
  for (const from of [55999, 56000, 56500, 56999]) {
    const world = walk({kitchen: true, stations: true});
    assert.ok(world.estimates.kitchenOpportunity(world.at));
    correctRaw(world, 4, from, world.at);
    assert.equal(world.estimates.kitchenOpportunity(world.at), undefined, String(from));
    world.db.close();
  }
});

void test('kitchen evidence restarts after a corrected gap without creating another opener for the visit', () => {
  for (const [index, from, to, restart] of [[1, 9000, 16000, 17000], [2, 19000, 21000, 21000],
    [2, 19000, 23500, 25000], [3, 25000, 31000, undefined], [4, 33000, 34000, undefined]] as const) {
    const world = walk({kitchen: true, stations: true});
    const before = world.estimates.kitchenOpportunity(world.at);
    assert.ok(before);
    correctRaw(world, index, from, to);
    const next = world.estimates.kitchenOpportunity(world.at);
    assert.equal(next?.fromAtMs, restart, String(from));
    if (next) assert.equal(next.visitId, before.visitId);
    world.db.close();
  }
});

void test('a past kitchen edit keeps the visit ID and uses only roles proven after the break', () => {
  for (const freshChange of [true, false]) {
    const roles = ['sink', 'preparation', freshChange ? 'stove' : 'preparation'] as const;
    const map: ApartmentZonesRecord = {...plan, zones: roles.map((name, i) =>
      ({id: 'area' + String(i), name, roomId: 'studio', start: [i, 0], end: [i + 1, 1]}))};
    const {db, frame, estimates, store} = setup({singleOccupant: true, areas: roles.map((workArea, i) =>
      ({area: 'kitchen', zoneId: 'area' + String(i), workArea, reports: []}))});
    for (let step = 0; step < 50; step++) frame((step + 1) * 1000, [step < 10 ? .5 : step < 30 ? 1.5 : 2.5], 3, map);
    const before = estimates.kitchenOpportunity(50000); assert.ok(before);
    const initial = store.document(read, 'UTC', false).intervals[0]; assert.ok(initial);
    estimates.edited(initial.id, 50000);
    const after = estimates.kitchenOpportunity(50000);
    assert.equal(after?.fromAtMs, freshChange ? 11000 : undefined);
    if (after) assert.equal(after.visitId, before.visitId);
    assert.deepEqual(estimates.kitchenOpportunity(50001), after);
    db.close();
  }
});

void test('a vacancy between the final point and the next stop survives that crossing', () => {
  for (const first of [57000, 58000]) {
    const world = walk({kitchen: true, stations: true});
    const hint = world.estimates.kitchenOpportunity(56000); assert.ok(hint);
    correctRaw(world, 4, 56500, 57000);
    assert.equal(world.estimates.kitchenOpportunity(57000), undefined);
    for (let i = 0; i < 40; i++) {
      const at = first + i * 1000;
      world.frame(at, [Math.floor(i / 8) % 2 === 0 ? 1.5 : .5], 3, world.map);
      const later = world.estimates.kitchenOpportunity(at);
      if (i < 30 || i % 8 < 2) assert.equal(later, undefined, String(at));
      else {
        assert.equal(later?.fromAtMs, first);
        assert.equal(later.visitId, hint.visitId);
      }
    }
    world.db.close();
  }
});

void test('edits and a short transit reset movement evidence without granting a second kitchen opener', () => {
  for (const action of ['correct', 'delete', 'transit', 'loss'] as const) {
    const world = walk({kitchen: true, stations: true});
    const {store, estimates, map} = world;
    const hint = estimates.kitchenOpportunity(56000); assert.ok(hint);
    if (action === 'loss') estimates.lost(56000);
    if (action === 'correct' || action === 'delete') {
      const active = store.document(read, 'UTC', false).intervals.at(-1); assert.ok(active);
      const {id, revision: expectedRevision, fromAtMs, toAtMs} = active;
      store.edit(action === 'delete' ? {action, id, expectedRevision} : {action, id, expectedRevision,
        replacement: {fromAtMs, toAtMs, occupancy: 'occupied', posture: 'standing', association: 'anonymous'}}, 56000);
      estimates.edited(id, 56000);
      assert.equal(estimates.kitchenOpportunity(56000), undefined);
    }
    for (let i = 0; i < 40; i++) {
      const x = action === 'transit' && i < 2 ? 1.5 : Math.floor(i / 8) % 2 === 0 ? .5 : 1.5;
      world.frame(57000 + i * 1000, [x], 3, map);
    }
    const next = estimates.kitchenOpportunity(96000); assert.ok(next);
    assert.equal(next.visitId === hint.visitId, action !== 'loss', action);
    assert.ok(next.fromAtMs >= 57000, action);
    world.db.close();
  }
});

function stockWalk(withdraw: number, edit: boolean, projectionFirst?: 'always') {
  const stamp = edit ? 56900 : 57000;
  const map: ApartmentZonesRecord = {...plan, zones: [
    {id: 'left', roomId: 'studio', name: 'Sink', start: [0, 0], end: [1, 1]},
    {id: 'right', roomId: 'studio', name: 'Counter', start: [1, 0], end: [2, 1]}]};
  const {frame, estimates, store, db} = setup({singleOccupant: true, areas: [
    {area: 'kitchen', zoneId: 'left', workArea: 'sink', reports: [{sensorId: 'east', zoneId: 'sink'}]},
    {area: 'kitchen', zoneId: 'right', workArea: 'preparation', reports: []},
  ]}, {...(projectionFirst !== undefined ? {projectionFirst} : {}), adjust(batch, sensor) {
    const at = batch.receivedAtMs;
    const present = at >= 57000 && at < withdraw;
    sensor.zones = [{id: 'sink', roomId: 'studio', value: present ? 'occupied' : 'unknown', receivedAtMs: known(present ? stamp : at)}];
    const flag = {channel: 'zone-sink', unit: 'binary' as const, receivedAtMs: at, possiblyCached: false};
    if (at === 57000) {
      batch.receivedAtMs = stamp;
      batch.readings.unshift({...flag, receivedAtMs: stamp, status: 'reported', value: true});
    }
    if (at === withdraw) batch.readings.push({...flag, status: 'missing'});
  }});
  const advance = (start: number, seconds: number) => {
    for (let i = 0; i < seconds; i++) frame(start + i * 1000, [Math.floor(i / 8) % 2 === 0 ? .5 : 1.5], 3, map);
  };
  advance(1000, 56);
  const before = estimates.kitchenOpportunity(56000); assert.ok(before);
  if (edit) {
    const active = store.document(read, 'UTC', false).intervals.at(-1); assert.ok(active);
    const {id, revision: expectedRevision, fromAtMs, toAtMs} = active;
    store.edit({action: 'correct', id, expectedRevision, replacement:
      {fromAtMs, toAtMs, occupancy: 'occupied', posture: 'standing', association: 'anonymous'}}, 56950);
    estimates.edited(active.id, 56950);
  }
  frame(57000, [.5], 3, map);
  return {before, db, estimates, advance, frame, map};
}

void test('a corroborating stock report cannot grant another opener on the same kitchen track', () => {
  for (const withdraw of [58000, 59000, 59499, 59500, 60000, 60499, 60500, 61000, 63000]) for (const edit of [true, false]) for (const projectionFirst of [undefined, 'always'] as const) {
    const {before, db, estimates, advance, frame, map} = stockWalk(withdraw, edit, projectionFirst);
    if (withdraw > 58000) frame(58000, [.5], 3, map);
    if (withdraw > 60500) for (let at = 59000; at < withdraw; at += 1000) frame(at, [.5], 3, map);
    assert.equal(estimates.kitchenOpportunity(withdraw), undefined);
    advance(withdraw, 40);
    const after = estimates.kitchenOpportunity(withdraw + 39000); assert.ok(after);
    assert.equal(after.visitId === before.visitId, withdraw !== 60500, JSON.stringify({withdraw, edit, projectionFirst}));
    db.close();
  }
});

void test('the delivery time of disagreeing stock cannot break a continuous kitchen track', () => {
  for (const delivered of [58700, 58701, 58800]) for (const projection of [undefined, 'always'] as const) {
    const {before, db, estimates, advance, frame, map} = stockWalk(58700, false, projection);
    frame(58300, [.5], 3, map, delivered);
    frame(58700, [.5], 3, map, 58900);
    assert.equal(estimates.kitchenOpportunity(58900), undefined);
    advance(60800, 40);
    const after = estimates.kitchenOpportunity(99800);
    assert.ok(after && after.fromAtMs >= 58700);
    assert.equal(after.visitId, before.visitId, JSON.stringify({delivered, projection}));
    db.close();
  }
});
