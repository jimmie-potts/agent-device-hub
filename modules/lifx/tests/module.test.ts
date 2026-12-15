// The LIFX module's behavior (Hub #928): commands answered with an outcome through the outbox, policy A for unreachable
// bulbs, the store before the reply, restarts that report and never resend, the unqualified Beam, the writer lease and
// the on-demand read. Every test runs on a manual clock with simulated bulbs, and checks every message against profile
// 2.0 with the core, device and LIFX families.
import assert from 'node:assert/strict';
import {chmod, mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {afterEach} from 'node:test';
import type {Message} from '@jimmie-potts/event-contracts/v2';
import type {DeviceRecord} from '@jimmie-potts/event-contracts/v2/devices';
import {InProcessBus, SdkError} from '@jimmie-potts/sdk';
import {ModuleHarness} from '@jimmie-potts/sdk/testing';
import type {LifxLight} from '../src/index.js';
import {createLifxModule, PACKET, PROBE_FIRST_MS, READ_INTERVAL_MS, SimulatedLifx, type LifxNetwork} from '../src/index.js';
import {acquireLease} from '../src/lease.js';
import {BEAM, command, fillDisk, flush, it, PENDANT, roomOnDisk, SECTION, shownColor, synced, World} from './support.js';

const worlds: World[] = [];
async function open(options: Parameters<typeof World.open>[0] = {}): Promise<World> {
  const world = await World.open(options);
  worlds.push(world);
  return world;
}
afterEach(async () => {
  for (const world of worlds.splice(0)) {
    assert.deepEqual(world.invalid, [], 'every message followed profile 2.0');
    assert.deepEqual(world.errors, [], 'no handler of the module failed');
    assert.deepEqual(world.hosted.flatMap(harness => harness.failures), [], 'no timer of the module failed, and its stop finished');
    const seen = JSON.stringify([world.published, world.hosted.flatMap(harness => harness.logs), world.spans.spans]);
    assert.ok(!seen.includes('192.0.2.'), 'no message, record or span carries a bulb\'s address');
    await world.close();
  }
});

const writes = (world: World, address: string): number => world.packets(address, PACKET.setPower) + world.packets(address, PACKET.setColor);
const outcome = (world: World, requestId: string): Record<string, unknown> | undefined => world.outcomes(requestId).at(-1)?.data;
const accepted = (result: {status: string}): void => { assert.equal(result.status, 'accepted'); };

it('a qualified bulb is reached once, read-only, after start and its records follow; the Beam is listed with no controls and never reached', async () => {
  const world = await open();
  await world.clock.advance(1);
  const pendant = world.device(PENDANT.id);
  assert.equal(pendant?.availability, 'available');
  assert.deepEqual(pendant.capabilities.modes, {supported: true, values: ['work', 'quiet', 'free']});
  assert.equal(pendant.observed.status, 'known');
  assert.deepEqual(pendant.desired.mode, {status: 'known', value: 'free'}, 'a bulb with no stored mode starts free');
  assert.deepEqual(world.records<LifxLight>('lifx-light', PENDANT.id).at(-1)?.capabilities, {color: {supported: true}, temperature: {supported: true, minimum: 1500, maximum: 9000}});
  assert.equal(world.packets(PENDANT.address, PACKET.lightGet), 1, 'one LightGet');
  assert.equal(writes(world, PENDANT.address), 0, 'starting writes nothing');

  const sync = await world.operator.sync(['device', 'lifx-light'], () => {}, {timeoutMs: 5000});
  assert.equal(sync.status, 'synced');
  if (sync.status !== 'synced') return;
  const beam = sync.copy.states().find(state => state.subject === BEAM.id && state.dataschema.endsWith('/device/2.0'))?.data as DeviceRecord | undefined;
  assert.ok(beam);
  assert.equal(beam.availability, 'unknown', 'never reached, so its availability is unknown');
  assert.ok(Object.values(beam.capabilities).every(capability => !capability.supported), 'no controls');
  await sync.copy.close();
  for (const sent of [command.power(BEAM.id, true), command.brightness(BEAM.id, 10), command.mode(BEAM.id, 'work'), command.color(BEAM.id, 120, 100), command.temperature(BEAM.id, 2700)]) {
    const result = await world.send(sent);
    assert.equal(result.status === 'rejected' && result.error.error.code, 'unsupported-capability', sent.key);
  }
  await world.clock.advance(PROBE_FIRST_MS * 4);
  assert.equal(world.packets(BEAM.address), 0, 'the Beam got no packet at all');
  assert.ok(!JSON.stringify(world.published).includes(PENDANT.address) && !JSON.stringify(world.hosted.flatMap(h => h.logs)).includes(PENDANT.address),
    'no message or record carries a bulb\'s address');
});

it('a mode command is accepted after it is stored, then completed, and sends nothing to the bulb', async () => {
  const world = await open();
  await world.clock.advance(1);
  const before = world.network.state().packets.length;
  const result = await world.send(command.mode(PENDANT.id, 'quiet'), {requestId: 'req-mode'});
  accepted(result);
  await world.clock.advance(1);
  assert.deepEqual(outcome(world, 'req-mode'), {requestId: 'req-mode', result: 'succeeded', evidence: 'transmitted'});
  const outcomes = world.outcomes('req-mode');
  assert.equal(outcomes.length, 1);
  assert.equal(outcomes[0]?.type, 'org.bunny.device-mode.set.completed');
  // Accepted, the record showed the command pending; completed, it shows the mode and nothing pending.
  const records = world.records<DeviceRecord>('device', PENDANT.id);
  assert.ok(records.some(record => record.pending === 1 && record.pendingKinds.includes('device-mode-set')), 'pending while it ran');
  assert.deepEqual(records.at(-1)?.desired.mode, {status: 'known', value: 'quiet'});
  assert.equal(records.at(-1)?.pending, 0);
  assert.equal(world.network.state().packets.length, before, 'a mode change sends nothing to the bulb');
  // The mode survives a restart, kept in the module's own database.
  await world.restart();
  await world.clock.advance(1);
  assert.deepEqual(world.device(PENDANT.id)?.desired.mode, {status: 'known', value: 'quiet'});
  const refused = await world.send(command.mode(PENDANT.id, 'party'));
  assert.equal(refused.status === 'rejected' && refused.error.error.code, 'unsupported-capability', 'a mode the bulb does not advertise');
});

it('power, brightness, color and temperature complete with transmitted evidence and keep the fields they do not change', async () => {
  const world = await open();
  await world.clock.advance(1);
  world.network.change(PENDANT.address, {power: true, color: {hue: 0, saturation: 0, brightness: 65535, kelvin: 4000}});
  accepted(await world.send(command.color(PENDANT.id, 120, 100), {requestId: 'req-color'}));
  await world.clock.advance(1);
  assert.deepEqual(shownColor(world.network, PENDANT.address), {hue: 120, saturation: 100, brightness: 100, kelvin: 4000, power: true});
  accepted(await world.send(command.temperature(PENDANT.id, 2700), {requestId: 'req-kelvin'}));
  accepted(await world.send(command.brightness(PENDANT.id, 40), {requestId: 'req-brightness'}));
  accepted(await world.send(command.power(PENDANT.id, false), {requestId: 'req-power'}));
  await world.clock.advance(1);
  assert.deepEqual(shownColor(world.network, PENDANT.address), {hue: 120, saturation: 100, brightness: 40, kelvin: 2700, power: false});
  for (const requestId of ['req-color', 'req-kelvin', 'req-brightness', 'req-power']) {
    assert.deepEqual(outcome(world, requestId), {requestId, result: 'succeeded', evidence: 'transmitted'}, requestId);
  }
  assert.deepEqual(world.outcomes().map(message => message.type), [
    'org.bunny.lifx-color.set.completed', 'org.bunny.lifx-temperature.set.completed', 'org.bunny.brightness.set.completed', 'org.bunny.power.set.completed',
  ]);
  const record = world.device(PENDANT.id);
  assert.deepEqual(record?.desired.power, {status: 'known', value: false});
  assert.deepEqual(record?.desired.brightness, {status: 'known', value: 40});
  assert.equal(record?.lastTransmission.status === 'known' && record.lastTransmission.requestId, 'req-power');
  assert.equal(record?.configurationRevision, 4, 'each accepted command moves the configuration revision');
  assert.deepEqual(world.records<LifxLight>('lifx-light', PENDANT.id).at(-1)?.observed, {
    status: 'known', observedAtMs: world.clock.now() - 1, hue: 120, saturation: 100, brightness: 100, kelvin: 2700,
  }, 'the last reading, before the brightness write');
});

it('a write the bulb never acknowledges is uncertain, reported once and never sent again; the command\'s deadline bounds the retries', async () => {
  const world = await open();
  await world.clock.advance(1);
  world.network.offline(PENDANT.address);
  accepted(await world.send(command.power(PENDANT.id, false), {requestId: 'req-lost'}));
  await world.clock.advance(5000);
  assert.equal(world.packets(PENDANT.address, PACKET.setPower), 2, 'the first attempt and its one retry, within the command');
  assert.deepEqual(outcome(world, 'req-lost'), {requestId: 'req-lost', result: 'uncertain', evidence: 'none', error: {code: 'uncertain-result', retryable: false, detail: 'the write went out and the bulb did not acknowledge it'}});
  await world.clock.advance(10 * 60_000);
  await world.restart();
  await world.clock.advance(60_000);
  assert.equal(world.packets(PENDANT.address, PACKET.setPower), 2, 'nothing sends it again, not even a restart');
  assert.equal(world.outcomes('req-lost').length, 1, 'reported once: the core acknowledged it');
  // A command whose deadline passes during its first attempt gets no retry.
  accepted(await world.send(command.power(PENDANT.id, true), {requestId: 'req-short', timeoutMs: 300}));
  await world.clock.advance(5000);
  assert.equal(world.packets(PENDANT.address, PACKET.setPower), 3, 'one attempt, no retry past the command\'s deadline');
  assert.equal(outcome(world, 'req-short')?.result, 'uncertain');
});

it('a command whose deadline passes while it waits for its bulb ends failed with expired, and never reaches the bulb', async () => {
  const world = await open();
  await world.clock.advance(1);
  world.network.offline(PENDANT.address);
  accepted(await world.send(command.power(PENDANT.id, false), {requestId: 'req-ahead'}));
  accepted(await world.send(command.power(PENDANT.id, true), {requestId: 'req-late', timeoutMs: 300}));
  accepted(await world.send(command.mode(PENDANT.id, 'work'), {requestId: 'req-mode-late', timeoutMs: 300}));
  await world.clock.advance(5000);
  assert.equal(world.packets(PENDANT.address, PACKET.setPower), 2, 'the first command and its retry, nothing for the late one');
  for (const requestId of ['req-late', 'req-mode-late']) {
    assert.deepEqual(outcome(world, requestId), {
      requestId, result: 'failed', evidence: 'none', error: {code: 'expired', retryable: false, detail: 'the command\'s deadline passed before it reached the bulb'},
    }, requestId);
  }
  assert.deepEqual(world.device(PENDANT.id)?.desired.mode, {status: 'known', value: 'free'}, 'the expired mode change changed nothing');
  const executing = (requestId: string): number => world.logs('command.executing').filter(entry => entry.fields['bunny.request.id'] === requestId).length;
  assert.deepEqual([executing('req-ahead'), executing('req-late'), executing('req-mode-late')], [1, 0, 0],
    'only a command whose turn came within its deadline began its device work');
});

it('a command to a bulb that does not answer its read fails with no evidence, and the bulb shows unavailable', async () => {
  const world = await open();
  await world.clock.advance(1);
  world.network.offline(PENDANT.address);
  accepted(await world.send(command.color(PENDANT.id, 200, 50), {requestId: 'req-color'}));
  await world.clock.advance(5000);
  assert.deepEqual(outcome(world, 'req-color'), {requestId: 'req-color', result: 'failed', evidence: 'none', error: {code: 'unavailable', retryable: true, detail: 'the bulb did not answer'}});
  assert.equal(world.packets(PENDANT.address, PACKET.setColor), 0, 'no write without a reading');
  assert.equal(world.device(PENDANT.id)?.availability, 'unavailable');
});

it('an outcome stored before a crash goes out once at the next start, and the command never runs again', async () => {
  let crash = true;
  const world = await open({beforePublish: message => {
    if (crash && message.kind === 'outcome') {
      crash = false;
      throw new Error('the runtime crashed');
    }
  }});
  await world.clock.advance(1);
  accepted(await world.send(command.power(PENDANT.id, false), {requestId: 'req-crash'}));
  await world.clock.advance(1);
  assert.equal(world.outcomes('req-crash').length, 0, 'the crash kept the stored outcome from going out');
  assert.equal(world.packets(PENDANT.address, PACKET.setPower), 1);
  await world.restart();
  await world.clock.advance(1);
  assert.equal(world.outcomes('req-crash').length, 1, 'reported at the next start');
  assert.equal(world.logs('outcome.published').filter(entry => entry.fields['bunny.request.id'] === 'req-crash').length, 1, 'its publication recorded once');
  await world.restart();
  await world.clock.advance(1);
  assert.equal(world.outcomes('req-crash').length, 1, 'once: the core acknowledged it, so the outbox forgot it');
  assert.equal(world.packets(PENDANT.address, PACKET.setPower), 1, 'the command never ran again');
});

it('a command a stop cut short is reported at the next start: uncertain when its write may have begun, failed when it never did', async () => {
  const world = await open();
  await world.clock.advance(1);
  world.network.offline(PENDANT.address);
  accepted(await world.send(command.power(PENDANT.id, true), {requestId: 'req-flight'}));
  accepted(await world.send(command.color(PENDANT.id, 10, 10), {requestId: 'req-queued'}));
  // The power write is in flight and the color command waits behind it when the module stops.
  await world.restart();
  await world.clock.advance(1);
  assert.equal(outcome(world, 'req-flight')?.result, 'uncertain', 'the write was under way');
  assert.deepEqual(outcome(world, 'req-queued'), {requestId: 'req-queued', result: 'failed', evidence: 'none', error: {code: 'cancelled', retryable: false, detail: 'the module stopped before the command reached the bulb'}});
  assert.equal(world.outcomes('req-flight').length, 1);
  assert.equal(world.outcomes('req-queued').length, 1);
  assert.equal(world.packets(PENDANT.address, PACKET.lightGet) - 2, 0, 'the queued color command never read the bulb');
});

it('an outcome the store could not keep is reported at the next start: uncertain once its write began, and never sent again', async () => {
  const world = await open();
  await world.clock.advance(1);
  world.network.offline(PENDANT.address);
  accepted(await world.send(command.power(PENDANT.id, false), {requestId: 'req-lost-row'}));
  await flush();
  // The write is out and unanswered when the disk fills, so the outcome cannot be stored.
  const db = world.db;
  assert.ok(db);
  fillDisk(db);
  await world.clock.advance(5000);
  assert.equal(world.outcomes('req-lost-row').length, 0, 'not stored, so not published');
  assert.equal(world.device(PENDANT.id)?.pending ?? 1, 1, 'the module\'s records still hold it pending');
  roomOnDisk(db);
  await world.restart();
  await world.clock.advance(1);
  assert.deepEqual(outcome(world, 'req-lost-row'), {
    requestId: 'req-lost-row', result: 'uncertain', evidence: 'none',
    error: {code: 'uncertain-result', retryable: false, detail: 'the runtime stopped while the write was under way'},
  });
  await world.restart();
  await world.clock.advance(60_000);
  assert.equal(world.outcomes('req-lost-row').length, 1, 'reported once');
  assert.equal(world.packets(PENDANT.address, PACKET.setPower), 2, 'the write and its one retry, never again');
});

it('after a crash, a command still waiting for its bulb is reported failed with cancelled, and one whose write went out uncertain', async () => {
  const world = await open();
  await world.clock.advance(1);
  world.network.offline(PENDANT.address);
  accepted(await world.send(command.power(PENDANT.id, false), {requestId: 'req-flight'}));
  accepted(await world.send(command.color(PENDANT.id, 10, 10), {requestId: 'req-waiting'}));
  // The runtime dies here, while the power write waits for its answer and the color command waits behind it.
  const after = await open({dir: await world.crashCopy(), network: world.network});
  await after.clock.advance(1);
  assert.deepEqual(outcome(after, 'req-flight'), {
    requestId: 'req-flight', result: 'uncertain', evidence: 'none',
    error: {code: 'uncertain-result', retryable: false, detail: 'the runtime stopped while the write was under way'},
  });
  assert.deepEqual(outcome(after, 'req-waiting'), {
    requestId: 'req-waiting', result: 'failed', evidence: 'none',
    error: {code: 'cancelled', retryable: false, detail: 'the runtime stopped before the command reached the bulb'},
  });
});

it('a second instance on the same state directory leaves the live instance\'s commands to it', async () => {
  const world = await open();
  await world.clock.advance(1);
  world.network.offline(PENDANT.address);
  accepted(await world.send(command.power(PENDANT.id, false), {requestId: 'req-live'}));
  // A second instance starts on the same state directory, on a bus of its own, while the write is in flight. The live
  // instance keeps its database file to itself (Hub #972), so the second cannot open it and its start fails.
  const bus = new InProcessBus({now: world.clock.now, scheduler: world.clock.scheduler});
  const seen: Message[] = [];
  const watcher = bus.connect('bunny/test/second');
  await watcher.subscribe('bunny.*.*.*', message => { seen.push(message); });
  const second = new ModuleHarness(createLifxModule({transport: world.network}), {
    bus, stateDir: world.dir, clock: {now: world.clock.now}, scheduler: world.clock.scheduler, section: SECTION,
  });
  await assert.rejects(second.start(), (error: unknown) => error instanceof Error && 'errcode' in error && error.errcode === 5, 'SQLITE_BUSY');
  await world.clock.advance(1);
  assert.deepEqual(seen.filter(message => message.kind === 'outcome').map(message => message.data), [], 'the second instance reported none of the live one\'s commands');
  await second.stop();
  await watcher.close();
  await world.clock.advance(5000);
  assert.equal(world.outcomes('req-live').length, 1, 'the live instance reports its own command, once');
  assert.equal(outcome(world, 'req-live')?.result, 'uncertain');
  assert.deepEqual(second.failures, []);
});

it('a command left unfinished for a bulb no longer configured is still reported at the next start, once', async () => {
  const world = await open();
  await world.clock.advance(1);
  world.network.offline(PENDANT.address);
  accepted(await world.send(command.power(PENDANT.id, false), {requestId: 'req-orphan'}));
  accepted(await world.send(command.color(PENDANT.id, 10, 10), {requestId: 'req-orphan-waiting'}));
  // The runtime dies, and the pendant leaves the configuration before the next start.
  const after = await open({dir: await world.crashCopy(), network: world.network, section: {bulbs: [BEAM]}});
  await after.clock.advance(1);
  assert.deepEqual(outcome(after, 'req-orphan'), {
    requestId: 'req-orphan', result: 'uncertain', evidence: 'none',
    error: {code: 'uncertain-result', retryable: false, detail: 'the runtime stopped while the write was under way'},
  });
  assert.deepEqual(outcome(after, 'req-orphan-waiting'), {
    requestId: 'req-orphan-waiting', result: 'failed', evidence: 'none',
    error: {code: 'cancelled', retryable: false, detail: 'the runtime stopped before the command reached the bulb'},
  });
  await after.restart();
  await after.clock.advance(1);
  assert.deepEqual([after.outcomes('req-orphan').length, after.outcomes('req-orphan-waiting').length], [1, 1], 'reported once, not at every start');
});

it('a command left unfinished for a bulb whose lease is refused as not private is still reported at the next start', async () => {
  const world = await open();
  await world.clock.advance(1);
  world.network.offline(PENDANT.address);
  accepted(await world.send(command.power(PENDANT.id, false), {requestId: 'req-unleased'}));
  const dir = await world.crashCopy();
  // The next start finds the lease folder readable by others, so it cannot take the pendant's lease.
  await mkdir(join(dir, 'lifx', 'leases'), {recursive: true, mode: 0o700});
  await chmod(join(dir, 'lifx', 'leases'), 0o750);
  const after = await open({dir, network: world.network});
  await after.clock.advance(1);
  assert.deepEqual(outcome(after, 'req-unleased'), {
    requestId: 'req-unleased', result: 'uncertain', evidence: 'none',
    error: {code: 'uncertain-result', retryable: false, detail: 'the runtime stopped while the write was under way'},
  }, 'no other instance can hold a lease the folder refuses, so this start reports it');
  assert.equal(after.logs('operation.failed').filter(entry => entry.fields['bunny.reason'] === 'unauthorized' && entry.fields['bunny.device.id'] === PENDANT.id).length, 1);
});

it('a store that cannot record the work before its write fails the command with no effect', async () => {
  const world = await open();
  await world.clock.advance(1);
  const db = world.db;
  assert.ok(db);
  // The store refuses only the mark that the work began, as a full or failing disk could.
  db.exec(`CREATE TRIGGER refuse_started BEFORE UPDATE OF state ON lifx_requests WHEN NEW.state = 'started'
    BEGIN SELECT RAISE(ABORT, 'refused'); END`);
  const writes = world.packets(PENDANT.address, PACKET.setPower);
  accepted(await world.send(command.power(PENDANT.id, false), {requestId: 'req-unrecorded'}));
  await world.clock.advance(1);
  assert.deepEqual(outcome(world, 'req-unrecorded'), {
    requestId: 'req-unrecorded', result: 'failed', evidence: 'none',
    error: {code: 'internal', retryable: false, detail: 'the module could not record the work before it began'},
  });
  assert.equal(world.packets(PENDANT.address, PACKET.setPower), writes, 'nothing reached the bulb');
  assert.equal(world.logs('operation.failed').filter(entry => entry.fields['bunny.operation'] === 'storage').length, 1);
});

it('a command that arrives while the module stops is refused unavailable', async () => {
  const world = await open();
  await world.clock.advance(1);
  const stopping = world.harness.stop();
  const refused = await world.send(command.power(PENDANT.id, false), {requestId: 'req-stopping'});
  assert.equal(refused.status === 'rejected' && refused.error.error.code, 'unavailable');
  await stopping;
  assert.equal(world.outcomes('req-stopping').length, 0);
});

it('a store that cannot write refuses the command before it is accepted, with no effect', async () => {
  const world = await open();
  await world.clock.advance(1);
  const db = world.db;
  assert.ok(db);
  // A full disk, through SQLite's own full-disk path: no page may be added.
  fillDisk(db);
  const before = world.network.state().packets.length;
  const refused = await world.send(command.power(PENDANT.id, false), {requestId: 'req-full'});
  assert.equal(refused.status === 'rejected' && refused.error.error.code, 'capacity');
  await world.clock.advance(5000);
  assert.equal(world.network.state().packets.length, before, 'nothing reached the bulb');
  assert.equal(world.outcomes('req-full').length, 0, 'a refusal has no outcome');
  assert.equal(world.logs('operation.failed').filter(entry => entry.fields['bunny.operation'] === 'storage').length, 1, 'one record for the full store');
  roomOnDisk(db);
  // The refused command left nothing behind: the record a reader syncs is the one before it.
  const record = await synced(world, PENDANT.id);
  assert.deepEqual([record?.configurationRevision, record?.desired.power, record?.pending, record?.pendingKinds], [0, {status: 'unknown'}, 0, []]);
  accepted(await world.send(command.power(PENDANT.id, false), {requestId: 'req-room'}));
  await world.clock.advance(1);
  assert.equal(outcome(world, 'req-room')?.result, 'succeeded');
  assert.equal(world.logs('operation.completed').filter(entry => entry.fields['bunny.operation'] === 'storage').length, 1, 'and one for its recovery');
});

it('a mode change whose outcome cannot be stored changes nothing: the mode stays, and the status keeps following it', async () => {
  const world = await open({section: {bulbs: [PENDANT]}});
  await world.clock.advance(1);
  await world.session('s', 'attention');
  world.network.offline(PENDANT.address);
  accepted(await world.send(command.power(PENDANT.id, false), {requestId: 'req-ahead'}));
  accepted(await world.send(command.mode(PENDANT.id, 'work'), {requestId: 'req-work'}));
  // The disk fills while the mode change waits behind the write, so neither outcome can be stored.
  const db = world.db;
  assert.ok(db);
  fillDisk(db);
  await world.clock.advance(5000);
  assert.equal(world.outcomes('req-work').length, 0, 'not stored, so not reported');
  roomOnDisk(db);
  world.network.online(PENDANT.address);
  assert.deepEqual((await synced(world, PENDANT.id))?.desired.mode, {status: 'known', value: 'free'}, 'the mode is the one before');
  const paints = world.packets(PENDANT.address, PACKET.setColor);
  await world.session('s', 'working');
  await world.clock.advance(5000);
  assert.equal(world.packets(PENDANT.address, PACKET.setColor), paints, 'still free, so a status change paints nothing');
});

it('a bulb unreachable at start: the module runs, the bulb shows unavailable, and the outage logs one degradation and one recovery', async () => {
  const world = await open({network: new SimulatedLifx({online: false})});
  assert.equal(world.harness.failures.length, 0);
  await world.clock.advance(1100);
  assert.equal(world.device(PENDANT.id)?.availability, 'unavailable');
  await world.clock.advance(30 * 60_000);
  const probes = world.packets(PENDANT.address, PACKET.lightGet);
  assert.ok(probes >= 8 && probes <= 20, `reads again with a doubling wait, capped: ${probes} LightGets in 30 minutes`);
  assert.equal(writes(world, PENDANT.address), 0);
  const unavailable = world.logs('device.unavailable');
  assert.equal(unavailable.filter(entry => entry.level === 'warn').length, 1, 'one degradation at WARN');
  assert.ok(unavailable.filter(entry => entry.level === 'debug').length <= 30, 'later failures summarized at DEBUG, at most once a minute');
  const states = world.records<DeviceRecord>('device', PENDANT.id).length;
  world.network.online(PENDANT.address);
  await world.clock.advance(5 * 60_000);
  assert.equal(world.device(PENDANT.id)?.availability, 'available');
  const available = world.logs('device.available');
  assert.equal(available.length, 1, 'one recovery');
  assert.equal(available[0]?.level, 'info');
  assert.ok(Number(available[0]?.fields['bunny.attempt_count']) >= probes / 2);
  assert.equal(world.records<DeviceRecord>('device', PENDANT.id).length, states + 1, 'polling published no record that changed nothing, then one for the recovery');
});

it('a repeated request is accepted with no second effect; the same requestId with another command is a conflict', async () => {
  const world = await open();
  await world.clock.advance(1);
  accepted(await world.send(command.power(PENDANT.id, false), {requestId: 'req-1'}));
  await world.clock.advance(1);
  accepted(await world.send(command.power(PENDANT.id, false), {requestId: 'req-1'}));
  await world.clock.advance(1);
  assert.equal(world.packets(PENDANT.address, PACKET.setPower), 1, 'switched once');
  assert.equal(world.outcomes('req-1').length, 1, 'one outcome');
  const conflict = await world.send(command.power(PENDANT.id, true), {requestId: 'req-1'});
  assert.equal(conflict.status === 'rejected' && conflict.error.error.code, 'duplicate-conflict');
});

it('a stale configuration revision or generation is refused before any change', async () => {
  const world = await open();
  await world.clock.advance(1);
  const record = world.device(PENDANT.id);
  assert.ok(record);
  const fresh = {expectedConfigurationRevision: record.configurationRevision, expectedGeneration: record.generation};
  accepted(await world.send(command.power(PENDANT.id, false, fresh), {requestId: 'req-fresh'}));
  await world.clock.advance(1);
  for (const guards of [fresh, {expectedGeneration: {epoch: 'another-start', sequence: 0}}]) {
    const stale = await world.send(command.power(PENDANT.id, true, guards));
    assert.equal(stale.status === 'rejected' && stale.error.error.code, 'revision-conflict');
  }
  assert.equal(world.packets(PENDANT.address, PACKET.setPower), 1);
  const malformed = await world.send({...command.power(PENDANT.id, true), draft: {...command.power(PENDANT.id, true).draft, data: {on: 'yes'}}});
  assert.equal(malformed.status === 'rejected' && malformed.error.error.code, 'invalid-message');
  // A subject that is not the key's bulb never reaches the module: the bus refuses it on every transport (Hub #835).
  await assert.rejects(world.send({...command.power(PENDANT.id, true), draft: {...command.power(PENDANT.id, true).draft, subject: BEAM.id}}),
    (error: unknown) => error instanceof SdkError && error.body.error.code === 'invalid-message', 'a subject that is not the key\'s bulb');
  assert.equal(world.packets(PENDANT.address, PACKET.setPower), 1, 'and nothing reached the pendant');
});

it('a known outage makes a previously available bulb generation stale before guarded writes', async () => {
  const world = await open();
  await world.clock.advance(1);
  const before = world.device(PENDANT.id);
  assert.ok(before?.availability === 'available');
  world.network.offline(PENDANT.address);
  await world.clock.advance(READ_INTERVAL_MS);
  await synced(world, PENDANT.id);
  await world.clock.advance(5000);
  const after = world.device(PENDANT.id);
  assert.ok(after?.availability === 'unavailable');
  assert.equal(after.configurationRevision, before.configurationRevision, 'the outage did not change the configuration');
  const result = await world.send(command.power(PENDANT.id, false, {
    expectedConfigurationRevision: before.configurationRevision, expectedGeneration: before.generation,
  }));
  assert.equal(result.status === 'rejected' && result.error.error.code, 'revision-conflict');
  assert.equal(world.packets(PENDANT.address, PACKET.setPower), 0);
});

it('a full queue refuses a command with capacity, and nothing it refused runs', async () => {
  const world = await open({section: {bulbs: [PENDANT], maxPending: 1}});
  await world.clock.advance(1);
  world.network.offline(PENDANT.address);
  accepted(await world.send(command.power(PENDANT.id, false), {requestId: 'req-busy'}));
  const full = await world.send(command.power(PENDANT.id, true), {requestId: 'req-full'});
  assert.equal(full.status === 'rejected' && full.error.error.code, 'capacity');
  await world.clock.advance(5000);
  assert.equal(world.packets(PENDANT.address, PACKET.setPower), 2, 'only the accepted command and its retry');
});

it('a bulb whose writer lease another holder has is unavailable and refuses commands, while the module runs', async () => {
  const world = await open({section: {bulbs: [{...PENDANT, address: '192.0.2.50'}]}});
  await world.harness.stop();
  const taken = acquireLease(join(world.dir, 'lifx', 'leases'), '192.0.2.50');
  assert.equal(taken.status, 'held', 'the test holds the bulb\'s lease');
  if (taken.status !== 'held') return;
  try {
    await world.start();
    await world.clock.advance(60_000);
    const result = await world.send(command.power(PENDANT.id, false));
    assert.equal(result.status === 'rejected' && result.error.error.code, 'unavailable');
    assert.equal(world.packets('192.0.2.50'), 0, 'never reached');
    assert.equal(world.logs('operation.failed').filter(entry => entry.fields['bunny.reason'] === 'busy').length, 1);
    const sync = await world.operator.sync(['device'], () => {}, {timeoutMs: 5000});
    assert.equal(sync.status === 'synced' && (sync.copy.states()[0]?.data as DeviceRecord).availability, 'unavailable');
    if (sync.status === 'synced') await sync.copy.close();
  } finally {
    taken.lease.release();
  }
  await world.restart();
  await world.clock.advance(1);
  assert.equal(world.device(PENDANT.id)?.availability, 'available', 'once released, the next start takes the lease');
});

it('reading the records starts at most one on-demand LightGet per bulb every 30 s, and none while nothing reads them', async () => {
  const world = await open();
  await world.clock.advance(1);
  const read = async (): Promise<void> => {
    const sync = await world.operator.sync(['device', 'lifx-light'], () => {}, {timeoutMs: 5000});
    if (sync.status === 'synced') await sync.copy.close();
    await flush();
  };
  const reads = (): number => world.packets(PENDANT.address, PACKET.lightGet);
  assert.equal(reads(), 1, 'the read after start');
  await world.clock.advance(READ_INTERVAL_MS - 2);
  await read();
  assert.equal(reads(), 1, 'the reading is fresh');
  await world.clock.advance(1);
  await read();
  await read();
  await world.clock.advance(1);
  assert.equal(reads(), 2, 'one read for a stale reading, however often it is read');
  await world.clock.advance(10 * READ_INTERVAL_MS);
  assert.equal(reads(), 2, 'nothing reads the bulb while nothing reads its records');
  await read();
  await world.clock.advance(1);
  assert.equal(reads(), 3);
  assert.equal(world.packets(BEAM.address), 0, 'never the unqualified bulb');
});

it('a bulb that comes back is available within 30 s of a reader syncing its records, though its next probe is minutes away', async () => {
  const world = await open({network: new SimulatedLifx({online: false})});
  await world.clock.advance(10 * 60_000);
  assert.equal(world.device(PENDANT.id)?.availability, 'unavailable');
  world.network.online(PENDANT.address);
  const since = world.clock.now();
  // A reader syncs every 10 s, as a page that shows the bulb would; the bulb's next probe is still minutes away.
  while (world.device(PENDANT.id)?.availability !== 'available' && world.clock.now() - since <= READ_INTERVAL_MS) {
    await synced(world, PENDANT.id);
    await world.clock.advance(10_000);
  }
  assert.equal(world.device(PENDANT.id)?.availability, 'available', 'within 30 s of the first read of its records');
  assert.ok(world.clock.now() - since <= READ_INTERVAL_MS + 10_000);
});

it('a read that finds nothing changed publishes nothing; a changed reading republishes only the record it changes', async () => {
  const world = await open();
  await world.clock.advance(1);
  const counts = (): number[] => [world.records('device', PENDANT.id).length, world.records('lifx-light', PENDANT.id).length];
  const readAgain = async (): Promise<void> => {
    await world.clock.advance(READ_INTERVAL_MS);
    await synced(world, PENDANT.id);
    await world.clock.advance(1);
  };
  const before = counts();
  const reads = world.packets(PENDANT.address, PACKET.lightGet);
  for (let index = 0; index < 3; index += 1) await readAgain();
  assert.equal(world.packets(PENDANT.address, PACKET.lightGet), reads + 3, 'each sync of stale records read the bulb');
  assert.deepEqual(counts(), before, 'three reads that found the bulb as it was published nothing');
  const latest = world.device(PENDANT.id);
  assert.deepEqual(await synced(world, PENDANT.id), latest, 'a sync serves the record as it was last published');
  // The LIFX app changes the hue only: the color record changes, the device record does not.
  world.network.change(PENDANT.address, {color: {hue: 21845, saturation: 65535, brightness: 32768, kelvin: 3500}});
  await readAgain();
  assert.deepEqual(counts(), [before[0] ?? 0, (before[1] ?? 0) + 1], 'only the color record');
  // The bulb drops off: one record says so, and the reads that follow, on demand or by the probe, publish nothing.
  world.network.offline(PENDANT.address);
  await readAgain();
  await world.clock.advance(5000);
  assert.equal(world.device(PENDANT.id)?.availability, 'unavailable');
  const offline = counts();
  for (let index = 0; index < 4; index += 1) await readAgain();
  await world.clock.advance(10 * 60_000);
  assert.deepEqual(counts(), offline, 'unanswered reads of an unavailable bulb published nothing');
});

it('a stop waits for the bulb\'s call in flight to end, and keeps the bulb\'s lease until then', async () => {
  // A transport whose call ends only when the test lets it, after the stop asked it to end, as a socket that closes late.
  const network = new SimulatedLifx();
  let asked = false;
  let finish: () => void = () => {};
  const late: LifxNetwork = {connect: address => {
    const inner = network.connect(address);
    return {
      exchange: (type, payload, expected, signal) => {
        const relay = new AbortController();
        signal.addEventListener('abort', () => {
          asked = true;
          finish = () => { relay.abort(); };
        }, {once: true});
        return inner.exchange(type, payload, expected, relay.signal);
      },
      close: () => { inner.close(); },
    };
  }};
  const world = await open({network, transport: late, section: {bulbs: [PENDANT]}});
  const folder = join(world.dir, 'lifx', 'leases');
  await world.clock.advance(1);
  network.offline(PENDANT.address);
  accepted(await world.send(command.power(PENDANT.id, false), {requestId: 'req-ending'}));
  const stopping = world.harness.stop();
  // Long enough for the participant's close and the module's own stop to begin, which wait for the call.
  await new Promise(resolve => { setTimeout(resolve, 100); });
  assert.ok(asked, 'the stop asked the call to end');
  const taken = acquireLease(folder, PENDANT.address);
  if (taken.status === 'held') taken.lease.release();
  assert.equal(taken.status === 'refused' && taken.reason, 'busy', 'the lease is still held while the call has not ended');
  finish();
  await stopping;
  assert.deepEqual(world.harness.failures, [], 'the stop finished within its deadline');
  network.online(PENDANT.address);
  await world.start();
  await world.clock.advance(1);
  assert.deepEqual(outcome(world, 'req-ending'), {
    requestId: 'req-ending', result: 'uncertain', evidence: 'none',
    error: {code: 'uncertain-result', retryable: false, detail: 'the write went out and the bulb did not acknowledge it'},
  }, 'the outcome was stored during the stop, and goes out at the next start');
});

it('the module records each device call as a span in its command\'s trace, and gives the bulb no trace context', async () => {
  const world = await open();
  await world.clock.advance(1);
  const result = await world.send(command.power(PENDANT.id, false), {requestId: 'req-span'});
  accepted(result);
  await world.clock.advance(1);
  const request = world.spans.named('bunny.command.request').find(span => span.attributes['bunny.request.id'] === 'req-span');
  const call = world.spans.named('bunny.device.call').find(span => span.attributes['bunny.request.id'] === 'req-span');
  assert.ok(request && call);
  assert.equal(call.traceId, request.traceId, 'the device call is in the command\'s trace');
  assert.equal(call.attributes['bunny.module'], 'lifx');
  assert.equal(world.logs('command.executing').filter(entry => entry.fields['bunny.request.id'] === 'req-span').length, 1);
});

const manualBeam = {...BEAM, firmwareMajor: 2, firmwareMinor: 90, status: {}, initialMode: 'work'};

it('the qualified Beam reports 61 zones, accepts only manual controls and never paints status', async () => {
  const world = await open({section: {bulbs: [manualBeam]}});
  await world.clock.advance(1);
  await world.session('session-beam', 'working');
  await world.clock.advance(1);
  const device = world.device(BEAM.id);
  assert.equal(device?.availability, 'available');
  assert.equal(device.capabilities.power.supported, true);
  assert.equal(device.capabilities.brightness.supported, true);
  assert.equal(device.capabilities.modes.supported, false);
  assert.deepEqual(world.records<LifxLight>('lifx-light', BEAM.id).at(-1)?.capabilities, {
    color: {supported: true}, temperature: {supported: true, minimum: 1500, maximum: 9000}, multizone: true, zoneCount: {status: 'known', value: 61},
  });
  const mode = await world.send(command.mode(BEAM.id, 'work'));
  assert.equal(mode.status === 'rejected' && mode.error.error.code, 'unsupported-capability');
  assert.equal(writes(world, BEAM.address), 0);
  accepted(await world.send(command.power(BEAM.id, false)));
  accepted(await world.send(command.color(BEAM.id, 120, 100)));
  accepted(await world.send(command.temperature(BEAM.id, 2700)));
  accepted(await world.send(command.brightness(BEAM.id, 40)));
  await world.clock.advance(1);
  assert.deepEqual(shownColor(world.network, BEAM.address), {power: false, hue: 120, saturation: 100, kelvin: 2700, brightness: 40});
  const zones = world.network.state().bulbs[BEAM.address]?.zones;
  assert.equal(zones?.length, 61);
  for (const zone of zones) assert.deepEqual(zone, {hue: 21845, saturation: 65535, kelvin: 2700, brightness: 26214});
  assert.equal(world.packets(BEAM.address, 510), 1);
  assert.equal(world.packets(BEAM.address, 102), 2);
  assert.equal(world.packets(BEAM.address, 21), 1);
});

it('other Beam products, vendors and firmware remain unreachable by commands', async () => {
  const bulbs = [{product: 56}, {product: 119}, {product: 120}, {firmwareMajor: 3}, {firmwareMinor: 89}, {vendor: 2}].map((change, index) =>
    ({...manualBeam, ...change, id: 'other-' + String(index), address: '192.0.2.' + String(70 + index)}));
  const world = await open({section: {bulbs}});
  await world.clock.advance(1);
  for (const bulb of bulbs) {
    const result = await world.send(command.brightness(bulb.id, 50));
    assert.equal(result.status === 'rejected' && result.error.error.code, 'unsupported-capability');
  }
  assert.deepEqual(world.network.state().packets, []);
});

it('a missing Beam zone read has no write and an unacknowledged update stays uncertain', async () => {
  const world = await open({section: {bulbs: [manualBeam], retries: 1}});
  await world.clock.advance(1);
  world.network.offline(BEAM.address);
  accepted(await world.send(command.brightness(BEAM.id, 60), {requestId: 'no-zones'}));
  await world.clock.advance(1010);
  assert.equal(outcome(world, 'no-zones')?.result, 'failed');
  assert.equal(world.packets(BEAM.address, 510), 0);
  world.network.online(BEAM.address);
  world.network.loseNextAcknowledgment(BEAM.address);
  accepted(await world.send(command.brightness(BEAM.id, 30), {requestId: 'lost-zone-ack'}));
  await world.clock.advance(510);
  assert.equal(outcome(world, 'lost-zone-ack')?.result, 'uncertain');
  assert.equal(outcome(world, 'lost-zone-ack')?.evidence, 'none');
  assert.equal(world.packets(BEAM.address, 510), 1);
  assert.equal(writes(world, BEAM.address), 0, 'never falls back to a uniform write');
});

it('a complete zone read publishes a changed count independently of the light reading and write acknowledgment', async () => {
  const network = new SimulatedLifx();
  let count = 61;
  const transport: LifxNetwork = {connect: address => ({
    close() {},
    async exchange(type, payload, expected, signal) {
      if (type === 510) {
        assert.equal(payload[7], count);
        if (count === 51) throw new Error('lost reply');
        return Buffer.alloc(0);
      }
      const data = await network.exchange(address, type, payload, expected, signal);
      if (type === 511) {
        data.writeUInt16LE(count);
        data[4] = count;
      }
      return data;
    },
  })};
  const world = await open({network, transport, section: {bulbs: [manualBeam]}});
  await world.clock.advance(1);
  const latest = () => world.records<LifxLight>('lifx-light', BEAM.id).at(-1);
  const reading = latest()?.observed;
  assert.equal(reading?.status, 'known');
  for (const total of [41, 51]) {
    count = total;
    const requestId = 'resize-' + String(count);
    accepted(await world.send(command.brightness(BEAM.id, 60), {requestId}));
    await world.clock.advance(1);
    assert.equal(outcome(world, requestId)?.result, total === 51 ? 'uncertain' : 'succeeded');
    assert.deepEqual(latest()?.capabilities.zoneCount, {status: 'known', value: total});
    assert.deepEqual(latest()?.observed, reading);
  }
  accepted(await world.send(command.temperature(BEAM.id, 3000)));
  await world.clock.advance(1);
  assert.deepEqual(latest()?.capabilities.zoneCount, {status: 'known', value: 51});
});
function patternRequest(world: World, action: string, pattern?: object) {
  const device = world.device(BEAM.id);
  assert.ok(device);
  const {generation, configurationRevision} = device;
  return {key: 'bunny.cmd.lifx-pattern-control.' + BEAM.id, draft: {
    type: 'org.bunny.lifx-pattern.control.requested', subject: BEAM.id,
    dataschema: 'https://bunny.invalid/events/lifx-pattern-control/2.0',
    data: {action, expectedGeneration: generation, expectedConfigurationRevision: configurationRevision,
      ...(pattern === undefined ? {} : {pattern})},
  }};
}
const moving = {colors: Array.from({length: 61}, (_, i) => i < 20 ? '#ff0000' : i < 41 ? '#00ff00' : '#0000ff'),
  start: 20, end: 40, effect: 'chase', reverse: false, loop: true, durationMs: 3000, flipped: false};
it('runs a bounded Beam chase, scales it, freezes it and restores all original zones', async () => {
  const w = await open({section: {bulbs: [manualBeam]}});
  await w.clock.advance(1);
  const zones = () => structuredClone(w.network.state().bulbs[BEAM.address]?.zones ?? []);
  const initial = zones();
  accepted(await w.send(patternRequest(w, 'play', moving)));
  await w.clock.advance(1);
  const first = zones();
  assert.equal(first.length, 61);
  await w.clock.advance(600);
  assert.notDeepEqual(zones().slice(20, 41), first.slice(20, 41));
  assert.deepEqual(zones().slice(0, 20), first.slice(0, 20));
  assert.deepEqual(zones().slice(41), first.slice(41));
  assert.ok(w.packets(BEAM.address, 510) <= 7);
  accepted(await w.send(command.brightness(BEAM.id, 23)));
  await w.clock.advance(400);
  assert.equal(Math.max(...zones().map(z => z.brightness)), Math.round(.23 * 65535));
  accepted(await w.send(patternRequest(w, 'stop')));
  await w.clock.advance(1);
  const frozen = zones(), count = w.packets(BEAM.address, 510);
  await w.clock.advance(1000);
  assert.equal(w.packets(BEAM.address, 510), count);
  assert.deepEqual(zones(), frozen);
  accepted(await w.send(patternRequest(w, 'restore')));
  await w.clock.advance(1);
  assert.deepEqual(zones(), initial);
});
it('drops the prior animation and its restore snapshot on newer manual input or restart', async () => {
  const w = await open({section: {bulbs: [manualBeam]}});
  await w.clock.advance(1);
  const play = async (): Promise<void> => {
    accepted(await w.send(patternRequest(w, 'play', moving)));
    await w.clock.advance(1);
  };
  const quiet = async (): Promise<void> => {
    const sent = w.packets(BEAM.address, 510);
    await w.clock.advance(1000);
    assert.equal((await w.send(patternRequest(w, 'restore'))).status, 'rejected');
    assert.equal(w.packets(BEAM.address, 510), sent);
  };
  await play();
  accepted(await w.send(command.color(BEAM.id, 28, 100)));
  await w.clock.advance(1);
  await quiet();
  await play();
  w.network.change(BEAM.address, {color: {hue: 400, saturation: 34000, brightness: 6400, kelvin: 3500}});
  await quiet();
  await play();
  await w.restart();
  await quiet();
});

it('rejects stale and invalid designs and never replays a lost pattern write', async () => {
  const w = await open({section: {bulbs: [manualBeam]}});
  await w.clock.advance(1);
  const old = patternRequest(w, 'play', moving);
  for (const pattern of [{...moving, colors: moving.colors.slice(1)}, {...moving, end: 61}, {...moving, start: 42}]) {
    assert.equal((await w.send(patternRequest(w, 'apply', pattern))).status, 'rejected');
  }
  assert.equal(w.packets(BEAM.address, 510), 0);
  w.network.loseNextAcknowledgment(BEAM.address);
  accepted(await w.send(patternRequest(w, 'play', moving), {requestId: 'missing-pattern-ack'}));
  await w.clock.advance(3000);
  assert.equal(outcome(w, 'missing-pattern-ack')?.result, 'uncertain');
  assert.equal((await w.send(old)).status, 'rejected');
  assert.equal((await w.send(patternRequest(w, 'play', moving))).status, 'rejected');
  assert.equal(w.packets(BEAM.address, 510), 1);
  await w.restart();
  await w.clock.advance(1000);
  assert.equal(w.packets(BEAM.address, 510), 1);
});

it('stops a single pass and refuses to restore over an external change while frozen', async () => {
  const w = await open({section: {bulbs: [manualBeam]}});
  await w.clock.advance(1);
  accepted(await w.send(patternRequest(w, 'play', {...moving, durationMs: 1000, loop: false, effect: 'scroll'})));
  await w.clock.advance(1400);
  const count = w.packets(BEAM.address, 510);
  assert.ok(count > 1 && count <= 9);
  assert.equal(w.records<LifxLight>('lifx-light', BEAM.id).at(-1)?.pattern?.phase, 'stopped');
  w.network.change(BEAM.address, {power: false});
  accepted(await w.send(patternRequest(w, 'restore'), {requestId: 'stale-restore'}));
  await w.clock.advance(1000);
  assert.equal(outcome(w, 'stale-restore')?.result, 'failed');
  assert.equal(w.packets(BEAM.address, 510), count);
});

it('stops before writing if the number of physical zones changes after admission', async () => {
  const network = new SimulatedLifx();
  let changed = false;
  const transport: LifxNetwork = {connect: address => ({
    close() {},
    async exchange(type, payload, expected, signal) {
      const reply = await network.exchange(address, type, payload, expected, signal);
      if (type === 511 && changed) { reply.writeUInt16LE(51); reply[4] = 51; }
      return reply;
    },
  })};
  const w = await open({network, transport, section: {bulbs: [manualBeam]}});
  await w.clock.advance(1);
  changed = true;
  accepted(await w.send(patternRequest(w, 'apply', moving), {requestId: 'new-length'}));
  await w.clock.advance(100);
  assert.equal(outcome(w, 'new-length')?.result, 'failed');
  assert.equal(w.packets(BEAM.address, 510), 0);
});
it('yields a stalled zone read to Stop and drops all missed frames', async () => {
  const network = new SimulatedLifx();
  let blocked = false;
  let release!: () => void;
  const gate = new Promise<void>(resolve => {release = resolve;});
  const transport: LifxNetwork = {connect: address => ({
    close() {},
    async exchange(type, payload, expected, signal) {
      const reply = await network.exchange(address, type, payload, expected, signal);
      if (blocked && type === PACKET.getZones) await gate;
      return reply;
    },
  })};
  const w = await open({network, transport, section: {bulbs: [manualBeam]}});
  await w.clock.advance(1);
  accepted(await w.send(patternRequest(w, 'play', moving)));
  await w.clock.advance(1);
  blocked = true;
  const reads = w.packets(BEAM.address, PACKET.getZones);
  await w.clock.advance(480);
  assert.equal(w.packets(BEAM.address, PACKET.getZones), reads + 1);
  accepted(await w.send(patternRequest(w, 'stop'), {requestId: 'stop-busy'}));
  release();
  await w.clock.advance(1);
  assert.equal(outcome(w, 'stop-busy')?.result, 'succeeded');
  await w.clock.advance(3000);
  assert.equal(w.packets(BEAM.address, PACKET.setZones), 1);
});

it('stops after a later unacknowledged frame and never resumes on recovery', async () => {
  const w = await open({section: {bulbs: [manualBeam]}});
  await w.clock.advance(1);
  accepted(await w.send(patternRequest(w, 'apply', moving)));
  await w.clock.advance(1000);
  assert.equal(w.packets(BEAM.address, PACKET.setZones), 1);
  const bands = w.network.state().bulbs[BEAM.address]?.zones ?? [];
  assert.equal(new Set(bands.map(z => z.hue)).size, 3);
  accepted(await w.send(patternRequest(w, 'play', moving)));
  await w.clock.advance(1);
  w.network.loseNextAcknowledgment(BEAM.address);
  await w.clock.advance(900);
  assert.deepEqual(w.records<LifxLight>('lifx-light', BEAM.id).at(-1)?.pattern, {phase: 'uncertain', canRestore: false});
  await w.clock.advance(60_000);
  assert.equal(w.packets(BEAM.address, PACKET.setZones), 3);
  assert.equal((await w.send(patternRequest(w, 'restore'))).status, 'rejected');
});
it('preserves painted blacks and relative levels through zero and later motion frames', async () => {
  const w = await open({section: {bulbs: [manualBeam]}});
  await w.clock.advance(1);
  const design = {...moving, effect: 'scroll', colors: moving.colors.map((_, i) =>
    i === 1 ? '#000000' : i === 2 ? '#400000' : i % 2 !== 0 ? '#008000' : '#800000')};
  const levels = () => w.network.state().bulbs[BEAM.address]?.zones?.slice(0, 3).map(z => z.brightness);
  for (const action of ['apply', 'play']) {
    accepted(await w.send(patternRequest(w, action, design)));
    await w.clock.advance(1);
    for (const percent of [0, 20]) {
      accepted(await w.send(command.brightness(BEAM.id, percent)));
      await w.clock.advance(1);
      const peak = Math.round(65535 * percent / 100);
      const expected = [peak, 0, Math.round(peak / 2)];
      assert.deepEqual(levels(), expected);
      await w.clock.advance(500);
      assert.deepEqual(levels(), expected);
    }
  }
});

it('a lost frame acknowledgment invalidates an already queued replacement before its turn', async () => {
  const w = await open({section: {bulbs: [manualBeam]}});
  await w.clock.advance(1);
  accepted(await w.send(patternRequest(w, 'play', moving)));
  await w.clock.advance(1);
  w.network.loseNextAcknowledgment(BEAM.address);
  await w.clock.advance(140);
  assert.equal(w.packets(BEAM.address, PACKET.setZones), 2);
  accepted(await w.send(patternRequest(w, 'apply', moving), {requestId: 'late-apply'}));
  await w.clock.advance(1000);
  assert.equal(outcome(w, 'late-apply')?.result, 'failed');
  assert.equal(w.packets(BEAM.address, PACKET.setZones), 2);
  assert.deepEqual(w.records<LifxLight>('lifx-light', BEAM.id).at(-1)?.pattern, {phase: 'uncertain', canRestore: false});
});

it('an outage during a manual color read retires playback even after the Beam comes back', async () => {
  const w = await open({section: {bulbs: [manualBeam]}});
  await w.clock.advance(1);
  accepted(await w.send(patternRequest(w, 'play', moving)));
  await w.clock.advance(1);
  w.network.offline(BEAM.address);
  accepted(await w.send(command.color(BEAM.id, 92, 70), {requestId: 'manual-offline'}));
  await w.clock.advance(1010);
  assert.equal(outcome(w, 'manual-offline')?.result, 'failed');
  w.network.online(BEAM.address);
  await w.clock.advance(60_000);
  assert.equal(w.packets(BEAM.address, PACKET.setZones), 1);
  assert.deepEqual(w.records<LifxLight>('lifx-light', BEAM.id).at(-1)?.pattern, {phase: 'unavailable', canRestore: false});
});

it('an expired replacement preserves the old run and an unchanged revision has stable evidence', async () => {
  const network = new SimulatedLifx();
  let blocked = false;
  let release!: () => void;
  const gate = new Promise<void>(resolve => {release = resolve;});
  const transport: LifxNetwork = {connect: address => ({
    close() {},
    async exchange(type, payload, expected, signal) {
      const reply = await network.exchange(address, type, payload, expected, signal);
      if (blocked && type === PACKET.getZones) await gate;
      return reply;
    },
  })};
  const w = await open({network, transport, section: {bulbs: [manualBeam]}});
  await w.clock.advance(1);
  accepted(await w.send(patternRequest(w, 'play', moving)));
  await w.clock.advance(1);
  const first = await synced(w, BEAM.id);
  await w.clock.advance(300);
  assert.deepEqual(await synced(w, BEAM.id), first);
  blocked = true;
  await w.clock.advance(110);
  accepted(await w.send(patternRequest(w, 'apply', moving), {requestId: 'expired-apply', timeoutMs: 200}));
  await w.clock.advance(220);
  release();
  await w.clock.advance(1);
  assert.equal((outcome(w, 'expired-apply')?.error as {code?: string})?.code, 'expired');
  assert.deepEqual(w.records<LifxLight>('lifx-light', BEAM.id).at(-1)?.pattern, {phase: 'playing', canRestore: true});
  const paused = w.packets(BEAM.address, PACKET.setZones);
  await w.clock.advance(300);
  assert.ok(w.packets(BEAM.address, PACKET.setZones) > paused);
});

it('refuses a dim racing the first Play acknowledgment, then scales the acknowledged run', async () => {
  const network = new SimulatedLifx();
  let release!: () => void;
  const gate = new Promise<void>(resolve => {release = resolve;});
  const transport: LifxNetwork = {connect: address => ({
    close() {},
    async exchange(type, payload, expected, signal) {
      const reply = await network.exchange(address, type, payload, expected, signal);
      if (type === PACKET.setZones) await gate;
      return reply;
    },
  })};
  const w = await open({network, transport, section: {bulbs: [manualBeam]}});
  await w.clock.advance(1);
  accepted(await w.send(patternRequest(w, 'play', moving)));
  await w.clock.advance(1);
  const busy = await w.send(command.brightness(BEAM.id, 17));
  assert.equal(busy.status === 'rejected' && busy.error.error.code, 'capacity');
  release();
  await w.clock.advance(1);
  accepted(await w.send(command.brightness(BEAM.id, 17)));
  await w.clock.advance(300);
  assert.deepEqual(w.records<LifxLight>('lifx-light', BEAM.id).at(-1)?.pattern, {phase: 'playing', canRestore: true});
  assert.ok(w.packets(BEAM.address, PACKET.setZones) > 2);
});
it('sync stays stable between frames and Stop publishes the latest acknowledged frame', async () => {
  const w = await open({section: {bulbs: [manualBeam]}});
  await w.clock.advance(1);
  accepted(await w.send(patternRequest(w, 'play', moving), {requestId: 'play-for-evidence'}));
  await w.clock.advance(1);
  const first = w.device(BEAM.id);
  const initial = first?.lastTransmission;
  assert.ok(initial?.status === 'known');
  await w.clock.advance(300);
  assert.equal(w.packets(BEAM.address, PACKET.setZones), 3);
  assert.deepEqual(await synced(w, BEAM.id), first);
  accepted(await w.send(patternRequest(w, 'stop')));
  await w.clock.advance(1);
  const final = w.device(BEAM.id);
  const latest = final?.lastTransmission;
  assert.ok(latest?.status === 'known');
  assert.equal(latest.transmittedAtMs, initial.transmittedAtMs + 250);
  assert.deepEqual(await synced(w, BEAM.id), final);
  assert.equal(w.packets(BEAM.address, PACKET.setZones), 3);
});
