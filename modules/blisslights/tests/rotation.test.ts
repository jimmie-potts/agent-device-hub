import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {InProcessBus} from '@jimmie-potts/sdk';
import {helper, lightingWork, owner, resultKey, schema, target, workKey, type Report} from '../src/contract.js';
import {serveWriter} from '../src/link.js';
import {Rotation, type Projector} from '../src/rotation.js';
import {selectTarget, sequence} from '../src/mac/protocol.js';

const original = [11, 23, 0, 42, 139, 98, 0];
const sample = (motor: number, green = 23) => ({red: 11, green, blue: 0, stars: 42, motor, brightness: 98, breathing: 0});
function fixture() {
  const db = new DatabaseSync(':memory:');
  const light = {
    fields: [...original], writes: [] as number[][], occupied: false, releases: 0,
    late: false, drift: false, lost: false, busy: false, expired: false, changed: false, mismatch: false, firmware: 'v001.13', reads: 0, now: 100, type: 104,
  };
  const device: Projector = {
    connect() {
      if (light.busy || light.occupied) throw new Error();
      light.occupied = true;
      return Promise.resolve({
        identify() {return Promise.resolve({type: light.type, firmware: light.firmware});},
        read() {
          light.reads++;
          if (light.expired && light.reads === 2) light.now = 201;
          if (light.changed && light.reads === 3) light.fields[1] = 99;
          if (light.late && light.reads === 4) light.now = 200;
          if (light.drift && light.reads === 4) light.fields[3] = 1;
          if (light.lost && light.writes.length > 0) throw new Error();
          if (light.mismatch && light.reads === 2) light.fields[0] = 31;
          return Promise.resolve([...light.fields]);
        },
        write(values: readonly number[]) {light.writes.push([...values]); light.fields = [...values]; return Promise.resolve();},
        close() {light.occupied = false; light.releases++; return Promise.resolve();},
      });
    },
  };
  const start = () => new Rotation(db, device, 'synthetic', () => light.now);
  return {light, start, writer: start(), db};
}

void test('one verified pause and resume across disconnect and restart preserve all six other fields', async () => {
  const {writer, light, start} = fixture();
  const pause = await writer.run('one', 'pause', 200);
  assert.deepEqual(pause, {rotation: 'paused', resumable: true, observedAtMs: 100, settings: sample(0)});
  assert.equal(light.occupied, false);
  const next = start();
  assert.deepEqual(await next.run('two', 'resume', 200), {rotation: 'rotating', resumable: false, observedAtMs: 100, settings: sample(139)});
  assert.deepEqual(light.writes, [[11, 23, 0, 42, 0, 98, 0], original]);
  assert.equal(light.reads, 6);
  assert.equal(light.releases, 2);
});

void test('no write on unstable, inactive, incomplete, unknown, busy or unsupported state', async () => {
  for (const options of [{busy: true}, {mismatch: true}, {fields: [1]}, {type: 1}, {firmware: 'v002'},
    {fields: [0,0,0,0,5,9,0]}, {fields: [1,0,0,0,1,0,0]}, {fields: [1,0,0,0,5,1,1]}]) {
    const {writer, light} = fixture();
    Object.assign(light, options);
    assert.ok('code' in await writer.run('request', 'pause', 200));
    assert.equal(light.writes.length, 0);
    assert.equal(light.occupied, false);
  }
  const {writer, light} = fixture();
  light.fields[4] = 0;
  assert.deepEqual(await writer.run('resume', 'resume', 200), {code: 'invalid-state'});
  assert.equal(light.writes.length, 0);
});

void test('manual edit invalidates the prior motor even if settings are later put back', async () => {
  const {writer, light} = fixture();
  await writer.run('one', 'pause', 200);
  light.fields[1] = 17;
  assert.deepEqual(await writer.run('two', 'resume', 200), {code: 'invalid-state'});
  light.fields[1] = 23;
  assert.deepEqual(await writer.run('three', 'resume', 200), {code: 'invalid-state'});
  assert.equal(light.writes.length, 1);
});

void test('lost readback fences commands through restart until explicit observation, with no replay', async () => {
  const {writer, light, start} = fixture();
  light.lost = true;
  const first = writer.run('one', 'pause', 200);
  assert.deepEqual(await writer.run('other', 'refresh', 200), {code: 'unavailable'});
  assert.deepEqual(await first, {code: 'uncertain-result'});
  assert.equal(light.occupied, false);
  const next = start();
  light.lost = false;
  assert.deepEqual(await next.run('one', 'pause', 200), {code: 'duplicate-conflict'});
  assert.deepEqual(await next.run('two', 'resume', 200), {code: 'invalid-state'});
  assert.deepEqual(await next.run('three', 'refresh', 200), {rotation: 'paused', resumable: true, observedAtMs: 100, settings: sample(0)});
  assert.deepEqual(await next.run('four', 'resume', 100), {code: 'expired'});
  assert.equal(light.writes.length, 1);
});

void test('framing binds both enrollment fields across changing advertisement tails', () => {
  const short = Buffer.from('1102110201020304', 'hex');
  const enrolled = {id: 'unit', field: '01020304'};
  const candidate = {id: 'unit', data: short};
  const long = {...candidate, data: Buffer.concat([short, Buffer.alloc(27, 9)])};
  assert.equal(selectTarget([candidate, long], enrolled).id, 'unit');
  assert.equal(selectTarget([long], enrolled).id, 'unit');
  for (const group of [[{...candidate, id: 'other'}], [candidate, {...long, id: 'other'}],
      [{...candidate, data: Buffer.alloc(8)}], [{...candidate, data: Buffer.from('1102110201020305','hex')}],
      [candidate, {...candidate, data: Buffer.from('1102110201020305','hex')}]]) {
    assert.throws(() => selectTarget(group, enrolled));
  }
});

void test('frozen clock and wrap cannot repeat a session sequence', context => {
  context.mock.timers.enable({apis: ['Date'], now: 100});
  const next = sequence(0xfffffe);
  assert.deepEqual([next(), next(), next()], [0xfffffe, 0xffffff, 1]);
  assert.equal(new Set(Array.from({length: 300}, next)).size, 300);
});

void test('expiry during qualification prevents a write and an altered readback cannot confirm it', async () => {
  const {writer, light} = fixture();
  light.expired = true;
  assert.deepEqual(await writer.run('slow', 'pause', 200), {code: 'expired'});
  assert.equal(light.writes.length, 0);
  assert.equal(light.occupied, false);
  light.reads = 0;
  light.expired = false;
  light.changed = true;
  assert.deepEqual(await writer.run('changed', 'pause', 400), {code: 'uncertain-result'});
  assert.equal(light.writes.length, 1);
  assert.equal(light.occupied, false);
  // The app can take the released connection. A fresh observation cannot restore an edited effect.
  light.busy = true;
  assert.deepEqual(await writer.run('app', 'refresh', 400), {code: 'unavailable'});
  light.busy = false;
  assert.deepEqual(await writer.run('observe', 'refresh', 400), {rotation: 'paused', resumable: false, observedAtMs: 201, settings: sample(0, 99)});
  assert.equal(light.writes.length, 1);
});

void test('an observed mismatch retires the saved motor even if the app puts the old effect back', async () => {
  const {writer, light, start} = fixture();
  light.changed = true;
  assert.deepEqual(await writer.run('edit', 'pause', 200), {code: 'uncertain-result'});
  light.fields[1] = 23;
  const next = start();
  assert.deepEqual(await next.run('check', 'refresh', 200), {rotation: 'paused', resumable: false, observedAtMs: 100, settings: sample(0)});
  assert.deepEqual(await next.run('revert', 'resume', 200), {code: 'invalid-state'});
  assert.equal(light.writes.length, 1);
});

void test('refresh returns all seven bytes, including dark and breathing effects, without a write', async () => {
  const {writer, light} = fixture();
  for (const [index, fields] of [original, [0, 0, 0, 0, 255, 98, 0], [1, 2, 3, 4, 0, 0, 0], [255, 3, 0, 5, 6, 8, 1]].entries()) {
    light.fields = [...fields];
    const [red, green, blue, stars, motor, brightness, breathing] = fields;
    assert.deepEqual(await writer.run('read-' + index, 'refresh', 200), {
      rotation: index === 0 ? 'rotating' : 'unknown', resumable: false, observedAtMs: 100,
      settings: {red, green, blue, stars, motor, brightness, breathing},
    });
    assert.equal(light.writes.length, 0);
    assert.equal(light.occupied, false);
  }
});

void test('refresh rejects malformed settings and cannot recreate a saved speed after an inactive reading', async () => {
  const {writer, light} = fixture();
  await writer.run('pause', 'pause', 200);
  const paused = [...light.fields];
  light.fields = [0, 0, 0, 0, 0, 90, 0];
  const inactive = await writer.run('inactive', 'refresh', 200);
  assert.ok('rotation' in inactive && !inactive.resumable);
  light.fields = paused;
  assert.deepEqual(await writer.run('resume', 'resume', 200), {code: 'invalid-state'});
  for (const [index, fields] of [[], original.slice(0, 6), [...original, 1], ...[-1, 0.5, 256].map(byte => [byte, ...original.slice(1)])].entries()) {
    light.fields = fields;
    assert.deepEqual(await writer.run('bad-' + index, 'refresh', 200), {code: 'invalid-state'});
  }
  assert.equal(light.writes.length, 1);
});

void test('one lighting edit preserves motion and verifies all channels before releasing', async () => {
  const {writer, light} = fixture();
  light.fields[5] = 2;
  const expected = {...sample(139), brightness: 2};
  const lighting = {red: 0, green: 128, blue: 255, stars: 42, brightness: 3};
  const edit = {action: 'apply' as const, expected, lighting, observedAtMs: 90};
  const result = await writer.run('color', edit, 200);
  assert.deepEqual(result, {rotation: 'rotating', resumable: false, observedAtMs: 100, settings: {...expected, ...lighting}});
  assert.deepEqual(light.writes, [[0,128,255,42,139,3,0]]);
  assert.equal(light.reads, 3);
  assert.equal(light.releases, 1);
  assert.deepEqual(await writer.run('second', edit, 200), {code: 'invalid-state'});
  assert.equal(light.writes.length, 1);
});

const baseline = {...sample(139), brightness: 2};
const draft = {red: 11, green: 23, blue: 0, stars: 0, brightness: 2};
const work = {action: 'apply' as const, expected: baseline, lighting: draft, observedAtMs: 90};
void test('lighting refuses stale edits, inactive effects, unchanged settings and unsafe levels before writing', async () => {
  for (const change of [{expected: {...baseline, motor: 9}}, {observedAtMs: 101}, {observedAtMs: -120000},
    ...[{red: 0, green: 0}, {brightness: 0}, {brightness: 4}, {stars: 42}, {blue: 256}, {stars: 0.5}]
      .map(fields => ({lighting: {...draft, ...fields}}))]) {
    const {writer, light} = fixture();
    light.fields[5] = 2;
    const answer = await writer.run('unsafe', {...work, ...change}, 200);
    assert.ok('code' in answer);
    assert.equal(light.writes.length, 0);
  }
});

void test('lighting never retries after a mismatch or lost readback, even after restart', async () => {
  for (const fault of ['lost', 'changed'] as const) {
    const {writer, light, start} = fixture();
    light.fields[5] = 2;
    light[fault] = true;
    assert.deepEqual(await writer.run('edit', work, 200), {code: 'uncertain-result'});
    const restarted = start();
    assert.deepEqual(await restarted.run('edit', work, 200), {code: 'duplicate-conflict'});
    assert.deepEqual(await restarted.run('another', work, 200), {code: 'invalid-state'});
    assert.equal(light.writes.length, 1);
    assert.equal(light.occupied, false);
  }
});

void test('a verified layer change while paused keeps the original speed for explicit resume', async () => {
  const {writer, light, start} = fixture();
  light.fields[5] = 2;
  await writer.run('pause', 'pause', 200);
  const result = await writer.run('layer', {...work, expected: {...baseline, motor: 0}}, 200);
  assert.ok('resumable' in result && result.resumable);
  await start().run('resume', 'resume', 200);
  assert.deepEqual(light.fields, [11,23,0,0,139,2,0]);
});

void test('a reading exactly two minutes old expires before the command deadline', async () => {
  const {writer, light} = fixture();
  light.now = 120090;
  light.fields[5] = 2;
  assert.deepEqual(await writer.run('old', work, 130000), {code: 'expired'});
  assert.equal(light.writes.length, 0);
});

void test('a replacement helper with identical fields requires its own observation', async t => {
  const bus = new InProcessBus(), module = bus.connect(owner), mac = bus.connect(helper);
  const first = fixture(), second = fixture();
  first.light.fields[5] = second.light.fields[5] = 2;
  second.light.now = 102;
  t.after(async () => {await mac.close(); await module.close(); first.db.close(); second.db.close();});
  const reports: Report[] = [];
  await module.subscribe<Report>(resultKey, message => {reports.push(message.data);});
  const request = async (requestId: string, observedAtMs?: number) => {
    const prior = reports.length;
    const reply = await module.request(workKey, {subject: target, type: 'org.bunny.blisslights.work.requested',
      dataschema: observedAtMs === undefined ? schema('blisslights-work') : lightingWork,
      data: observedAtMs === undefined ? {action: 'refresh'} : {...work, observedAtMs}}, {requestId, timeoutMs: 2000});
    if (reply.status === 'accepted') {
      for (let i = 0; i < 100 && reports.length === prior; i++) await new Promise(resolve => setTimeout(resolve, 5));
      assert.equal(reports.length, prior + 1);
    }
    return reply.status;
  };
  const original = await serveWriter(mac, first.writer, Date.now);
  await request('original');
  await original.close();
  await serveWriter(mac, second.writer, Date.now);
  assert.equal(await request('stale', 100), 'rejected');
  assert.equal(second.light.reads, 0);
  assert.equal(second.light.writes.length, 0);
  assert.equal(await request('current'), 'accepted');
  assert.equal(await request('apply', 102), 'accepted');
  assert.deepEqual(second.light.writes, [[11,23,0,0,139,2,0]]);
});

const breathe = {action: 'set-breathing' as const, enabled: true, expected: baseline, observedAtMs: 90};
void test('breathing and steady each preserve six fields and require two complete reads on both sides', async () => {
  const {writer, light} = fixture();
  light.fields[5] = 2;
  const active = {...baseline, breathing: 1};
  assert.deepEqual(await writer.run('breathe', breathe, 200),
    {rotation: 'unknown', settings: active, observedAtMs: 100, resumable: false});
  assert.equal(light.reads, 4);
  assert.deepEqual(await writer.run('steady', {...breathe, expected: active, enabled: false}, 200),
    {rotation: 'rotating', settings: baseline, observedAtMs: 100, resumable: false});
  assert.deepEqual(light.writes, [[11,23,0,42,139,2,1], [11,23,0,42,139,2,0]]);
  assert.equal(light.reads, 8);
  assert.equal(light.releases, 2);
});

void test('breathing refuses an unchanged target, unsupported layer, stale request or manual override', async () => {
  for (const fields of [{motor: 0}, {stars: 0}, {red: 0, green: 0}, {brightness: 4}, {brightness: 0},
    {breathing: 2}, {breathing: 1}]) {
    const {writer, light} = fixture();
    const expected = {...baseline, ...fields};
    const {red, green, blue, stars, motor, brightness, breathing} = expected;
    light.fields = [red, green, blue, stars, motor, brightness, breathing];
    assert.deepEqual(await writer.run('refuse', {...breathe, expected}, 200), {code: 'invalid-state'});
    assert.equal(light.writes.length, 0);
  }
  for (const options of [{mismatch: true}, {expired: true}, {now: 80}, {firmware: 'different'}]) {
    const {writer, light} = fixture();
    light.fields[5] = 2;
    Object.assign(light, options);
    assert.ok('code' in await writer.run('blocked', breathe, 200));
    assert.equal(light.writes.length, 0);
  }
  const {writer, light} = fixture();
  light.fields[5] = 2;
  light.fields[1] = 24;
  assert.deepEqual(await writer.run('different', breathe, 200), {code: 'invalid-state'});
  assert.equal(light.writes.length, 0);
});

void test('drift, expiry or loss during breathing verification fence the next writer without replay', async () => {
  for (const fault of ['drift', 'late', 'lost'] as const) {
    const {writer, light, start} = fixture();
    light.fields[5] = 2;
    light[fault] = true;
    assert.deepEqual(await writer.run('fade', breathe, 200), {code: 'uncertain-result'});
    assert.equal(light.reads, fault === 'lost' ? 3 : 4);
    const restarted = start();
    assert.deepEqual(await restarted.run('fade', breathe, 300), {code: 'duplicate-conflict'});
    assert.deepEqual(await restarted.run('other', breathe, 300), {code: 'invalid-state'});
    assert.equal(light.writes.length, 1);
    assert.equal(light.occupied, false);
  }
});

void test('set a numeric motor level once, verify twice and resume at the new level', async () => {
  const {writer, light} = fixture();
  light.fields[5] = 2;
  const expected = {...sample(139), brightness: 2};
  const edit = {action: 'set-motor' as const, motor: 81, expected, observedAtMs: 99};
  assert.deepEqual(await writer.run('motor', edit, 200), {
    rotation: 'rotating', settings: {...expected, motor: 81}, resumable: false, observedAtMs: 100,
  });
  assert.equal(light.reads, 4);
  assert.deepEqual(light.writes, [[11,23,0,42,81,2,0]]);
  await writer.run('pause', 'pause', 200);
  await writer.run('resume', 'resume', 200);
  assert.deepEqual(light.fields, light.writes[0]);
});

void test('motor levels reject stale, invalid, changed or unsupported observations and fence late drift', async () => {
  const expected = {...sample(139), brightness: 2};
  const edit = {action: 'set-motor' as const, motor: 1, expected, observedAtMs: 99};
  for (const motor of [1, 255]) {
    const {writer, light} = fixture();
    light.fields[5] = 2;
    light.now = 120_099;
    assert.deepEqual(await writer.run('expired', {...edit, motor}, 120_200), {code: 'expired'});
    assert.equal(light.writes.length, 0);
    const result = await writer.run('fresh', {...edit, motor, observedAtMs: light.now}, 120_200);
    assert.ok('settings' in result);
    assert.deepEqual(result.settings, {...expected, motor});
    assert.equal(light.writes.length, 1);
  }
  for (const motor of [0, -1, 256, 12.5, 139]) {
    const {writer, light} = fixture();
    light.fields[5] = 2;
    assert.deepEqual(await writer.run('bad', {...edit, motor}, 200), {code: 'invalid-state'});
    assert.equal(light.writes.length, 0);
  }
  for (const change of [{motor: 0}, {breathing: 1}, {brightness: 0}, {brightness: 4}, {red: 21}]) {
    const {writer, light} = fixture();
    const current = {...expected, ...change};
    light.fields = [current.red, 23, 0, 42, current.motor, current.brightness, current.breathing];
    assert.deepEqual(await writer.run('bad', {...edit, expected: 'red' in change ? expected : current}, 200), {code: 'invalid-state'});
    assert.equal(light.writes.length, 0);
  }
  const {writer, light, start} = fixture();
  light.fields[5] = 2;
  light.drift = true;
  assert.deepEqual(await writer.run('drift', {...edit, motor: 255}, 200), {code: 'uncertain-result'});
  assert.deepEqual(await start().run('blocked', 'pause', 200), {code: 'invalid-state'});
  assert.equal(light.writes.length, 1);
});

void test('simulator power is independent of a dark effect and the physical writer refuses before connecting', async () => {
  const {simulatedProjector} = await import('../src/simulation.js');
  const light = simulatedProjector(false, true, () => 100);
  const db = new DatabaseSync(':memory:');
  const start = () => new Rotation(db, light, 'simulation', () => 100);
  const writer = start();
  const before = await writer.run('read', 'refresh', 200);
  assert.ok('settings' in before && before.powered === true);
  const off = {action: 'set-power' as const, enabled: false, expected: before.settings, observedAtMs: 100};
  const real = fixture();
  assert.deepEqual(await real.writer.run('off', off, 200), {code: 'invalid-state'});
  assert.equal(real.light.releases, 0);
  assert.deepEqual(await writer.run('future', {...off, observedAtMs: 101}, 200), {code: 'expired'});
  const standby = {...before, powered: false, timers: {...before.timers, startedAtMs: null}};
  assert.deepEqual(await writer.run('off', off, 200), standby);
  assert.deepEqual(await start().run('read-standby', 'refresh', 200), standby);
  assert.deepEqual(await writer.run('noop', off, 200), {code: 'invalid-state'});
  assert.deepEqual(await writer.run('pause', 'pause', 200), {code: 'invalid-state'});
  light.act({device: 'sky-lite', action: 'lose-readback'});
  assert.deepEqual(await writer.run('on', {...off, enabled: true}, 200), {code: 'uncertain-result'});
  assert.deepEqual(await start().run('blocked', off, 200), {code: 'invalid-state'});
  assert.deepEqual(await start().run('refresh', 'refresh', 200), before);
  assert.equal(light.state().writes, 2);
  db.close();
});

void test('a manual lighting change prevents a simulated power edit against the old reading', async () => {
  const {simulatedProjector} = await import('../src/simulation.js');
  const light = simulatedProjector();
  const db = new DatabaseSync(':memory:');
  const writer = new Rotation(db, light, 'simulation', () => 100);
  const before = await writer.run('read', 'refresh', 200);
  assert.ok('settings' in before && before.powered === true);
  light.act({device: 'sky-lite', action: 'manual-change'});
  const edit = {action: 'set-power' as const, enabled: false, expected: before.settings, observedAtMs: 100};
  assert.deepEqual(await writer.run('override', edit, 200), {code: 'invalid-state'});
  assert.equal(light.state().writes, 0);
  assert.equal((await light.simulatedPower?.read())?.powered, true);
  db.close();
});

void test('a timer cannot reach hardware or overwrite a new limit after a lost verification', async t => {
  const {simulatedProjector} = await import('../src/simulation.js');
  const db = new DatabaseSync(':memory:');
  const real = fixture();
  t.after(() => {db.close(); real.db.close();});
  const light = simulatedProjector(false, false, () => 100);
  const start = () => new Rotation(db, light, 'simulation', () => 100);
  const before = await start().run('observe', 'refresh', 200);
  assert.ok('settings' in before && before.timers && before.powered === true);
  const request = {action: 'set-limit' as const, minutes: 10, enabled: true,
    expectedPower: {powered: true, timers: before.timers}, effectiveAtMs: 100, observedAtMs: 100, expected: before.settings};
  assert.deepEqual(await real.writer.run('forged', request, 200), {code: 'invalid-state'});
  assert.equal(real.light.releases, 0);
  light.act({device: 'sky-lite', action: 'lose-readback'});
  assert.deepEqual(await start().run('timer', request, 200), {code: 'uncertain-result'});
  assert.deepEqual(await start().run('duplicate', request, 200), {code: 'invalid-state'});
  const current = await start().run('recover', 'refresh', 200);
  assert.ok('settings' in current && current.timers?.enabled === true && current.timers.minutes === 10);
  assert.deepEqual(await start().run('timer', request, 200), {code: 'duplicate-conflict'});
  assert.deepEqual(await start().run('stale', {...request, minutes: 20}, 200), {code: 'invalid-state'});
  assert.equal(light.state().writes, 1);
});

void test('a manual lighting change at timer commit preserves the earlier schedule', async t => {
  const {simulatedProjector} = await import('../src/simulation.js');
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const light = simulatedProjector(false, false, () => 100);
  const power = light.simulatedPower;
  assert.ok(power);
  await power.change(await power.read(), {action: 'set-limit', enabled: true, minutes: 45}, 100, [44, 20, 0, 7, 135, 2, 0]);
  const expectedPower = await power.read();
  const writer = new Rotation(db, {
    connect: end => light.connect(end),
    simulatedPower: {
      read: () => power.read(),
      change(...args) {
        light.act({device: 'sky-lite', action: 'manual-change'});
        return power.change(...args);
      },
    },
  }, 'simulation', () => 100);
  const reading = await writer.run('read', 'refresh', 200);
  assert.ok('settings' in reading);
  const edit = {action: 'set-limit' as const, enabled: true, minutes: 2, expectedPower,
    expected: reading.settings, effectiveAtMs: 100, observedAtMs: 100};
  assert.deepEqual(await writer.run('shorten', edit, 200), {code: 'uncertain-result'});
  assert.deepEqual(await power.read(), expectedPower);
  assert.equal(light.state().writes, 1);
});

void test('a wake between the final comparison and cancellation wins without a replay', async t => {
  const {simulatedProjector} = await import('../src/simulation.js');
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let now = 1000;
  const light = simulatedProjector(false, false, () => now);
  const power = light.simulatedPower;
  assert.ok(power);
  await power.change(await power.read(), {action: 'set-power', enabled: false}, now, [44, 20, 0, 7, 135, 2, 0]);
  await power.change(await power.read(), {action: 'delay-on', minutes: 1}, now, [44, 20, 0, 7, 135, 2, 0]);
  const expectedPower = await power.read();
  now += 59_999;
  const start = () => new Rotation(db, {
    connect: end => light.connect(end),
    simulatedPower: {
      read: () => power.read(),
      change(...args) {
        now++;
        return power.change(...args);
      },
    },
  }, 'simulation', () => now);
  const reading = await start().run('read', 'refresh', now + 200);
  assert.ok('settings' in reading);
  const cancel = {action: 'cancel-on' as const, expectedPower, expected: reading.settings, effectiveAtMs: now, observedAtMs: now};
  assert.deepEqual(await start().run('cancel', cancel, now + 200), {code: 'uncertain-result'});
  assert.deepEqual(await start().run('blocked', cancel, now + 200), {code: 'invalid-state'});
  const awake = await start().run('recover', 'refresh', now + 200);
  assert.ok('powered' in awake && awake.powered === true && awake.timers?.startedAtMs === now);
  assert.equal(awake.timers.wakeAtMs, null);
  assert.deepEqual(await start().run('cancel', cancel, now + 200), {code: 'duplicate-conflict'});
  assert.equal(light.state().writes, 2);
});
