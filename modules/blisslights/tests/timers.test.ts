import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {shippedProjector} from '../src/simulation.js';

void test('a recurring limit counts from power-on and catches up both deadlines after downtime', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let now = 1000;
  const start = () => shippedProjector(db, () => now).simulatedPower;
  const device = start();
  const initial = await device.read();
  assert.deepEqual(initial, {powered: true, timers: {enabled: false, minutes: 240, startedAtMs: 1000, wakeAtMs: null}});
  now += 61_000;
  await device.change(initial, {action: 'set-limit', enabled: true, minutes: 1}, now);
  const standby = await start().read();
  assert.deepEqual(standby, {powered: false, timers: {enabled: true, minutes: 1, startedAtMs: null, wakeAtMs: null}});
  await start().change(standby, {action: 'delay-on', minutes: 2}, now);
  assert.equal((await start().read()).timers.wakeAtMs, now + 120_000);
  now += 185_000;
  assert.deepEqual(await start().read(), standby);
  assert.deepEqual(await start().read(), standby);
});

void test('limits survive edits and manual changes without restarting an existing run', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let now = 1000;
  const device = shippedProjector(db, () => now);
  const power = device.simulatedPower;
  const update = async (edit: Parameters<typeof power.change>[1]) => {
    await power.change(await power.read(), edit, now);
    return power.read();
  };
  const limit = (minutes: number, enabled: boolean) => update({action: 'set-limit', enabled, minutes});
  const initial = await limit(4, false);
  assert.equal(initial.timers.enabled, false);
  now += 70_000;
  assert.equal((await limit(2, true)).timers.startedAtMs, 1000);
  const session = await device.connect(now + 500);
  await session.write([0, 3, 5, 6, 7, 2, 1]);
  assert.equal((await power.read()).timers.startedAtMs, 1000);
  await limit(1, false);
  now += 70_000;
  assert.equal((await power.read()).powered, true);
  assert.equal((await limit(1, true)).powered, false);
  const scheduled = await update({action: 'delay-on', minutes: 1});
  for (const minutes of [0, -1, 1.5, 10081]) {
    await assert.rejects(update({action: 'delay-on', minutes}));
    await assert.rejects(limit(minutes, true));
    assert.deepEqual(await power.read(), scheduled);
  }
  const later = await update({action: 'delay-on', minutes: 10080});
  await assert.rejects(power.change(scheduled, {action: 'cancel-on'}, now));
  now += 60_000;
  assert.deepEqual(await power.read(), later);
  const on = await update({action: 'set-power', enabled: true});
  assert.equal(on.timers.wakeAtMs, null);
  assert.equal(on.timers.startedAtMs, now);
  now += 60_000;
  assert.equal((await power.read()).powered, false);
  assert.deepEqual(await session.read(), [0, 3, 5, 6, 7, 2, 1]);
  await session.close();
});

void test('legacy on time stays unknown and a refused storage edit preserves the earlier timer', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec("CREATE TABLE simulated_projector(slot INTEGER PRIMARY KEY, effect BLOB, powered INTEGER) STRICT;" +
    "INSERT INTO simulated_projector VALUES(1,x'01020304050200',1)");
  const start = () => shippedProjector(db, () => 100).simulatedPower;
  const before = await start().read();
  assert.equal(before.timers.startedAtMs, null);
  await start().change(before, {action: 'set-limit', enabled: true, minutes: 240}, 100);
  const off = await start().read();
  assert.equal(off.powered, false);
  await start().change(off, {action: 'delay-on', minutes: 30}, 100);
  const pending = await start().read();
  db.exec("CREATE TRIGGER refuse BEFORE INSERT ON simulated_projector BEGIN SELECT RAISE(ABORT,'full'); END");
  await assert.rejects(start().change(pending, {action: 'cancel-on'}, 100));
  assert.deepEqual(await start().read(), pending);
});
