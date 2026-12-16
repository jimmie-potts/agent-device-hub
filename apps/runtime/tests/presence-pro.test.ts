import assert from 'node:assert/strict';
import {connectRemote} from '@jimmie-potts/sdk';
import {FAMILY, SOURCE, SIGNAL_TYPE, type SignalBatch, createPresenceModule, presenceSchemas, type PresenceObservation} from '@jimmie-potts/presence-pro';
import {SimulatedPresence, SYNTHETIC_SECTION} from '@jimmie-potts/presence-pro/testing';
import {createCoreModule} from './fixtures/core.js';
import {edgeConfig, it, run, waitFor} from './support.js';

it('Presence Pro disposable runtime exposes authenticated state, SDK sync and private core history, preserving disconnect gaps', async context => {
  const reader = {source: 'bunny/parts/presence-reader', token: 'synthetic-presence-reader-token-1841', scopes: ['read'] as const};
  const section = structuredClone(SYNTHETIC_SECTION);
  const first = section.sensors[0]; assert.ok(first?.calibration);
  first.calibration = {...first.calibration, revision: 2, local: {x: [2, 3, 5, 6], z: [0, 1, 3, 4], dx: .25, dz: -.5}};
  const files = await edgeConfig(context, [reader], {launcher: false, modules: {'presence-pro': section}});
  const device = new SimulatedPresence();
  const {runtime, logs} = await run(context, {modules: [createCoreModule(), createPresenceModule({native: device.native})], configFile: files.config, edge: {schemas: presenceSchemas}});
  const read = async (path: string, authorized = true) => fetch(new URL(path, runtime.url), {headers: authorized ? {authorization: `Bearer ${reader.token}`} : {}});
  assert.equal((await read(`/api/v2/families/${FAMILY}`, false)).status, 401);
  const states = async (): Promise<PresenceObservation[]> => {
    const response = await read(`/api/v2/families/${FAMILY}`); assert.equal(response.status, 200);
    return (await response.json() as {records: PresenceObservation[]}).records;
  };
  await waitFor(async () => (await states()).every(state => state.connection === 'connected') && (await states()).length === 2);
  const positions = (records: PresenceObservation[]): void => {
    const [a, b] = [...records].sort((left, right) => left.id.localeCompare(right.id));
    assert.deepEqual([a?.id, b?.id], ['presence-a', 'presence-b']);
    assert.deepEqual(a?.targets[0]?.apartmentMeters, {status: 'known', value: {x: 4.25, z: 1.5}});
    assert.deepEqual(a?.targets[0]?.calibrationRevision, {status: 'known', value: 2});
    assert.deepEqual(b?.targets[0]?.apartmentMeters, {status: 'known', value: {x: 4, z: 2}});
    assert.deepEqual(b?.targets[0]?.calibrationRevision, {status: 'known', value: 1});
  };
  await waitFor(async () => (await states()).every(state => state.targets[0]?.apartmentMeters.status === 'known'));
  positions(await states());
  assert.ok((await states()).every(state => state.occupancy.value === 'occupied'));
  const modules = await (await read('/api/v2/modules')).json() as {modules: {name: string; serves: string[]}[]};
  assert.deepEqual(modules.modules.find(module => module.name === 'presence-pro')?.serves, [FAMILY]);
  const remote = await connectRemote({url: runtime.url, source: reader.source, token: reader.token}); context.after(() => remote.close());
  const synced = await remote.sync<PresenceObservation>([FAMILY], () => {}, {timeoutMs: 2000});
  assert.equal(synced.status, 'synced');
  assert.equal(synced.copy.states().length, 2);
  positions(synced.copy.states().map(state => state.data));
  await synced.copy.close();
  const path = `/api/v2/history?kind=occurrence&source=${encodeURIComponent(SOURCE)}`;
  assert.equal((await read(path, false)).status, 401);
  const signals = async () => {
    const response = await read(path);
    assert.equal(response.status, 200);
    const page = await response.json() as {rows: {type: string; record: {data: SignalBatch}}[]};
    return page.rows.filter(row => row.type === SIGNAL_TYPE).map(row => row.record);
  };
  for (const value of [true, false, true, true]) device.act({device: 'presence-pro', action: 'report', id: 'presence-a', key: 13, value});
  await waitFor(async () => (await signals()).some(({data}) => data.readings.some(item => item.channel === 'pir')));
  const records = await signals();
  const bursts = records.filter(({data}) => data.readings.some(item => item.channel === 'pir'));
  assert.deepEqual(bursts.flatMap(({data}) => data.readings.filter(item => item.channel === 'pir')
    .map(item => item.status === 'reported' && item.value)), [true, false, true, true]);
  const burst = bursts[0]?.data;
  assert.ok(burst);
  assert.equal(burst.sensorId, first.id);
  assert.deepEqual(burst.calibrationRevision, {status: 'known', value: 2});
  assert.ok(records.some(({data}) => data.sensorId === 'presence-b' && !data.configured.includes('pir')));
  assert.ok(records.some(({data}) => data.readings.some(item => item.channel === 'occupancy' && item.possiblyCached)));
  context.diagnostic(`Four PIR receipts, ${bursts.length} occurrence(s), ${bursts.reduce((sum, row) => sum + Buffer.byteLength(JSON.stringify(row)), 0)} bytes of serialized history records`);
  const axes = Array.from({length: 40}, (_, index) => 2000 + index);
  for (const value of axes) device.act({device: 'presence-pro', action: 'report', id: 'presence-a', key: 2, value});
  const axisReports = async () => (await signals()).filter(({data}) => data.sensorId === first.id && data.sequence > burst.sequence)
    .flatMap(({data}) => data.readings.filter(item => item.channel === 'target-1-x').map(item => item.status === 'reported' && item.value));
  await waitFor(async () => (await axisReports()).length >= axes.length);
  assert.deepEqual(await axisReports(), axes);
  device.act({device: 'presence-pro', action: 'report', id: 'presence-a', key: 2, value: 1000});
  await waitFor(async () => {
    const x = (await states()).find(state => state.id === first.id)?.targets[0]?.rawMm.x;
    return x?.status === 'known' && x.value === 1000 && (await axisReports()).at(-1) === 1000;
  });
  positions(await states());
  device.act({device: 'presence-pro', action: 'offline', id: 'presence-a'});
  await waitFor(async () => (await states()).find(state => state.id === 'presence-a')?.connection === 'disconnected');
  const disconnected = (await states()).find(state => state.id === 'presence-a'); assert.equal(disconnected?.occupancy.value, 'unknown');
  assert.equal((await states()).find(state => state.id === 'presence-b')?.occupancy.value, 'occupied');
  await waitFor(async () => {
    const response = await read(`/api/v2/history?source=${encodeURIComponent(SOURCE)}`); assert.equal(response.status, 200);
    const page = await response.json() as {rows: {record: {changed?: {connection?: string; occupancy?: {value: string}}}}[]};
    return page.rows.some(row => row.record.changed?.connection === 'disconnected' && row.record.changed.occupancy?.value === 'unknown');
  });
  await waitFor(async () => (await signals()).some(({data}) => data.sensorId === first.id && data.event === 'disconnected'));
  await remote.close(); await runtime.stop();
  assert.ok(!JSON.stringify(logs).includes(reader.token));
});
