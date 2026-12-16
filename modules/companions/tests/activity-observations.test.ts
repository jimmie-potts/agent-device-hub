import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {ApartmentZonesRecord} from '@jimmie-potts/event-contracts/v2/families';
import type {PresenceObservation} from '@jimmie-potts/event-contracts/v2/presence-data';
import {activityConfig, observations} from '../src/activity/observations.js';

const areas = [{area: 'couch', zoneId: 'sofa', reports: [{sensorId: 'west', zoneId: 'zone-one'}]},
  {area: 'desk', zoneId: 'work'}, {area: 'floor', zoneId: 'mat'}];
const plan: ApartmentZonesRecord = {id: 'apartment', planId: 'plan', floorId: '0'.repeat(64), revision: 42,
  zones: areas.map(({zoneId}, index) => ({id: zoneId, roomId: 'studio', name: zoneId, start: [index, 0], end: [index + 1, 1]}))};
const known = <T>(value: T) => ({status: 'known' as const, value});
const now = 10_000;
function point(x = 0.5, sensorId = 'east', at = now): PresenceObservation {
  const receivedAtMs = known(at);
  return {id: sensorId, sensorId, roomId: 'studio', mappingRevision: 4, revision: 16, connection: 'connected', reason: 'none',
    occupancy: {value: 'occupied', receivedAtMs}, held: {value: known(false), receivedAtMs}, zones: [],
    targets: [{slot: 1, active: {value: known(true), receivedAtMs}, rawMm: {x: known(500), y: known(500),
      xReceivedAtMs: receivedAtMs, yReceivedAtMs: receivedAtMs}, calibrationRevision: known(3), apartmentMeters: known({x, z: 0.5})}]};
}
function read(sensors: PresenceObservation[], map = plan, since = 0) {
  const config = activityConfig({areas});
  assert.ok(config);
  return observations(config, map, sensors, now, since, new Map()).at(now);
}
void test('area selection is explicit, unique and closed to invented grants', () => {
  assert.deepEqual(activityConfig(undefined), {areas: [], singleOccupant: false});
  assert.equal(activityConfig({areas, singleOccupant: true})?.singleOccupant, true);
  for (const bad of [{areas, camera: true}, {areas, singleOccupant: 1}, {areas: [...areas, areas[0]]},
    {areas: [{area: 'door', zoneId: 'doorway'}]}, {areas: [...areas, {...areas[0], zoneId: 'again'}]}]) assert.equal(activityConfig(bad), undefined);
});
void test('strict boundaries, explicit floor selection and overlapping rectangles never turn a point into a posture', () => {
  for (const x of [-1, 0, 1, 2, 3, 4]) assert.deepEqual(read([point(x)]), []);
  for (const [index, area] of areas.entries()) {
    const value = read([point(index + 0.5)])[0]; assert.ok(value);
    assert.equal(value.location.area, area.area);
    assert.equal(value.posture, 'unknown');
    assert.equal(value.association, 'anonymous');
    assert.equal(value.evidence.zoneRevision, 42);
    assert.equal(value.evidence.sources[0]?.calibrationRevision, 3);
  }
  const overlap = structuredClone(plan);
  const desk = overlap.zones[1]; assert.ok(desk); desk.start = [0.25, 0];
  assert.deepEqual(read([point()], overlap), []);
});
void test('the older axis controls expiry, and new placements need fresh pairs', () => {
  const sensor = point(0.5, 'east', now - 3000);
  const target = sensor.targets[0]; assert.ok(target);
  target.rawMm.yReceivedAtMs = known(now);
  assert.equal(read([sensor])[0]?.until, now + 2000);
  assert.deepEqual(read([sensor], plan, now - 10), []);
  target.rawMm.xReceivedAtMs = known(now - 5000);
  assert.deepEqual(read([sensor]), []);
  target.rawMm.xReceivedAtMs = known(now + 1);
  assert.deepEqual(read([sensor]), []);
  target.rawMm.xReceivedAtMs = {status: 'unknown'};
  assert.deepEqual(read([sensor]), []);
});
void test('holds, invalid evidence, lost tracks and disconnection give no support', () => {
  const sensor = point(), target = sensor.targets[0]; assert.ok(target);
  assert.deepEqual(read([{...sensor, connection: 'disconnected'}]), []);
  assert.deepEqual(read([{...sensor, held: {...sensor.held, value: known(true)}}]), []);
  assert.deepEqual(read([{...sensor, held: {...sensor.held, value: {status: 'unknown'}}}]), []);
  assert.deepEqual(read([{...sensor, occupancy: {...sensor.occupancy, value: 'unknown'}}]), []);
  assert.deepEqual(read([{...sensor, targets: [{...target, calibrationRevision: {status: 'unknown'}}]}]), []);
  assert.deepEqual(read([{...sensor, targets: [{...target, active: {...target.active, value: known(false)}}]}]), []);
  target.rawMm.y = {status: 'unknown'};
  assert.deepEqual(read([sensor]), []);
});
void test('only explicitly mapped fresh stock zones may corroborate or contradict a point', () => {
  const stock = point(4, 'west');
  const report: PresenceObservation['zones'][number] = {id: 'zone-one', roomId: 'studio', value: 'occupied', receivedAtMs: known(now)};
  stock.zones = [report];
  assert.equal(read([stock])[0]?.basis, 'stock-zone');
  const result = read([stock, point()]); assert.equal(result.length, 1);
  assert.equal(result[0]?.basis, 'combined');
  assert.equal(result[0]?.evidence.sources.length, 2);
  report.value = 'vacant';
  assert.deepEqual(read([stock, point()]), []);
  assert.equal(read([stock])[0]?.occupancy, 'vacant');
  report.roomId = 'elsewhere';
  assert.deepEqual(read([stock]), []);
  report.roomId = 'studio'; report.receivedAtMs = known(now - 5000);
  assert.equal(read([stock, point()])[0]?.basis, 'point');
});

void test('an active slot beyond the selected rectangles makes a one-person assumption unsafe', () => {
  const sensor = point(), extra = point(4).targets[0]; assert.ok(extra);
  sensor.targets.push({...extra, slot: 2});
  const result = read([sensor]);
  assert.equal(result.length, 1);
  assert.equal(result[0]?.evidence.ambiguousTargets, true);
  assert.deepEqual(result[0]?.evidence.areaZones, ['sofa']);
});

void test('edits filter each old stock vote and mixed pair without blocking another zone or a fresh Pro', () => {
  const config = activityConfig({areas}); assert.ok(config);
  const old = point(0.5, 'west', now - 200);
  old.zones.push({id: 'zone-one', roomId: 'studio', value: 'vacant', receivedAtMs: known(now - 100)});
  const first = old.targets[0]; assert.ok(first);
  first.rawMm.xReceivedAtMs = known(now);
  const fresh = point();
  const desk = point(1.5, 'third', now - 300);
  const view = observations(config, plan, [old, fresh, desk], now, 0, new Map([['sofa', now - 100]]));
  assert.deepEqual(view.at(now).map(row => row.evidence.sources.map(source => source.sensorId)), [['east'], ['third']]);
  assert.equal(view.at(now)[0]?.evidence.ambiguousTargets, true);
  assert.deepEqual(view.deadlines, [now + 4700, now + 5000]);
});

void test('a conflict can clear and expire entirely between two timer callbacks', () => {
  const config = activityConfig({areas}); assert.ok(config);
  const stock = point(4, 'west');
  stock.zones.push({id: 'zone-one', roomId: 'studio', value: 'vacant', receivedAtMs: known(now - 4000)});
  const view = observations(config, plan, [point(), stock], now, 0, new Map());
  assert.deepEqual(view.deadlines, [now + 1000, now + 5000]);
  assert.deepEqual(view.at(now), []);
  assert.equal(view.at(now + 1000)[0]?.basis, 'point');
  assert.deepEqual(view.at(now + 5000), []);
});
