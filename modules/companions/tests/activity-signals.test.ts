import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {SignalBatch, SignalReading} from '@jimmie-potts/event-contracts/v2/presence-data';
import {SignalIndex} from '../src/activity/signals.js';
import type {PresenceObservation} from '@jimmie-potts/event-contracts/v2/presence-data';
import type {Reference} from '../src/activity/contract.js';

const known = <T>(value: T) => ({status: 'known' as const, value});
const at = 12_000, slot = 'target-1', runId = '00000000-0000-0000-0000-000000000000';
const reference: Reference = {sensorId: 'east', revision: 10, firstRevision: 10, channel: slot,
  mappingRevision: 1, calibrationRevision: 3, receivedAtMs: at, firstReceivedAtMs: at};
const receivedAtMs = known(at);
const state: PresenceObservation = {sensorId: 'east', id: 'east', roomId: 'room', revision: 10, mappingRevision: 1,
  connection: 'connected', reason: 'none', occupancy: {value: 'occupied', receivedAtMs},
  zones: [{id: 'stock', roomId: 'room', value: 'occupied', receivedAtMs}], held: {value: known(false), receivedAtMs},
  targets: [{slot: 1, active: {value: known(true), receivedAtMs}, calibrationRevision: known(3),
    rawMm: {x: known(0), y: known(400), xReceivedAtMs: receivedAtMs, yReceivedAtMs: receivedAtMs},
    apartmentMeters: known({x: .5, z: 1})}]};
const receipt = (channel: string, value: boolean | number): SignalReading => ({channel, value,
  receivedAtMs: at, unit: typeof value === 'boolean' ? 'binary' : 'mm', possiblyCached: false, status: 'reported'});
const readings = [receipt('occupancy', true), receipt('held', false), receipt('target-1-active', true),
  receipt('target-1-x', 0), receipt('target-1-y', 400), receipt('static', true), receipt('zone-stock', true)];
const connected: SignalBatch = {sensorId: 'east', runId, connection: 1, sequence: 1, event: 'connected',
  mappingRevision: 1, calibrationRevision: known(3), configured: readings.map(item => item.channel),
  receivedAtMs: at - 1, dropped: 0, readings: []};
const batch: SignalBatch = {...connected, sequence: 2, event: 'readings', readings, receivedAtMs: at};
function setup(packet = batch) {
  const signals = new SignalIndex();
  signals.receive(connected, at);
  signals.receive(packet, at);
  return signals;
}

void test('match independently reported coordinates and stock bindings to exact current owner receipts', () => {
  const index = setup();
  const match = index.match(reference, state, at);
  assert.deepEqual(match?.point, {x: .5, z: 1});
  assert.deepEqual(match?.link, {sensorId: 'east', channel: slot, runId, connection: 1, firstSequence: 2, sequence: 2});
  const stock = {...reference, calibrationRevision: null, channel: 'zone-stock'};
  assert.equal(index.match(stock, state, at)?.link.channel, 'zone-stock');
  assert.equal(index.match({...reference, receivedAtMs: at - 1}, state, at), undefined);
  assert.equal(index.match(reference, state, at + 2500), undefined);
  index.receive({...batch, sequence: 3, readings: [receipt('static', true)]}, at);
  assert.deepEqual(index.match(reference, state, at), match);
  index.receive({...batch, sequence: 4, readings: [receipt('target-1-active', false), receipt('target-1-active', true)]}, at);
  assert.equal(index.match(reference, state, at), undefined);
});

void test('silent, cached, invalid, mixed-age, held or contradictory input cannot locate a target', () => {
  for (const change of [
    {possiblyCached: true}, {receivedAtMs: at - 1400}, {unit: 'cm' as const}, {value: 200}, {status: 'invalid' as const},
  ]) {
    const items = readings.map(item => item.channel === 'target-1-x' ? {...item, ...change} : item);
    assert.equal(setup({...batch, readings: items}).match(reference, state, at), undefined);
  }
  for (const observation of [receipt('held', true), receipt('occupancy', false), receipt('target-1-active', false)]) {
    const signals = setup();
    signals.receive({...batch, sequence: 3, readings: [observation]}, at);
    assert.equal(signals.match(reference, state, at), undefined);
  }
  assert.equal(setup({...batch, readings: [receipt('static', true)]}).match(reference, state, at), undefined);
  const masked = structuredClone(state);
  const target = masked.targets[0]; assert.ok(target);
  target.apartmentMeters = {status: 'unknown'};
  assert.equal(setup().match(reference, masked, at), undefined);
});

void test('epochs, ordering, loss and calibration prevent reuse of a previous location', () => {
  for (const change of [
    {sequence: 4}, {sequence: 3, dropped: 1}, {sequence: 3, calibrationRevision: known(4)},
    {sequence: 3, connection: 2}, {sequence: 3, mappingRevision: 2}, {sequence: 3, runId: runId.replace(/0/g, 'a')},
    {sequence: 3, event: 'disconnected' as const, readings: []},
  ]) {
    const signals = setup();
    signals.receive({...batch, ...change}, at);
    signals.receive(batch, at);
    assert.equal(signals.match(reference, state, at), undefined);
  }
  const index = setup();
  index.receive({...batch, readings: [receipt('held', true)]}, at);
  assert.ok(index.match(reference, state, at));
  index.clear();
  assert.equal(index.match(reference, state, at), undefined);
});

void test('inactive spare slots and vacant unrelated zones do not interrupt the located track', () => {
  const index = setup();
  const side = [receipt('target-2-active', false), receipt('zone-away', false)];
  assert.equal(index.receive({...batch, sequence: 3, readings: side}, at), 'updated');
  assert.equal(index.receive({...batch, sequence: 4, readings: side}, at), 'updated');
  assert.ok(index.match(reference, state, at));
});
