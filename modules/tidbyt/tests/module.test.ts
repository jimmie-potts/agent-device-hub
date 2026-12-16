import sharp from 'sharp';
import {expectedCard} from './artwork-oracle.js';
// The Tidbyt module on the simulated cloud and a manual clock (Hub #930): both tiles from synced records, the write gate
// under bursts, the refresh, removal, an unavailable or lost copy, failed, uncertain and held writes, a cloud that does
// not answer at start, rendering in a worker and its end at stop, a restart, the device record and its diagnostics.
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {deviceFamilies} from '@jimmie-potts/event-contracts/v2/devices';
import {ModuleHarness} from '@jimmie-potts/sdk/testing';
import {InProcessBus, SdkError} from '@jimmie-potts/sdk';
import {nowPlayingFrame, nowPlayingView} from '../src/nowplaying.js';
import {picture} from '../src/picture.js';
import {statusFrame, statusView} from '../src/status.js';
import {acquireLease, type Lease} from '../src/lease.js';
import {createTidbytModule} from '../src/module.js';
import {SIMULATED_API_KEY, SIMULATED_DEVICE, SimulatedCloud} from '../src/simulated.js';
import type {PlaybackState, Session30Record} from '@jimmie-potts/event-contracts/v2/families';
import {
  MINUTE, SECOND, SECTION, START_MS, STATUS_ONLY, StandIn, asking, calls, finished, flush, host, identity, notice, playback, records, session, shown, test,
  revise, unavailablePlayback, until, working, type Hosted,
} from './support.js';

const STATUS = 'agentdevicehub';
const NOW_PLAYING = 'nowplaying';
const label = (value: string): NonNullable<Session30Record['label']> => ({value, origin: 'user'});
const statusPicture = (sessions: readonly Session30Record[], synced = true): string[] =>
  picture(statusFrame(statusView({synced, sessions})).rgb);
function cardPicture(record: PlaybackState, following = true, lostForMs = 0): string[] {
  const view = nowPlayingView({record, following, lostForMs});
  assert.ok(view.card, 'the record shows a card');
  return picture(nowPlayingFrame(view).rgb);
}
/** Waits a little real time, so a render that should not start would have shown up. */
const quiet = (): Promise<void> => new Promise(resolve => { setTimeout(resolve, 150); });
const core = (h: Hosted): StandIn<Session30Record> => {
  if (h.core === undefined) throw new Error('no core');
  return h.core;
};
const owner = (h: Hosted): StandIn<PlaybackState> => {
  if (h.playback === undefined) throw new Error('no playback owner');
  return h.playback;
};
const pushes = (h: Hosted, installation = STATUS): number => shown(h, installation).pushes;

test('renders ready playback/2.1 and keeps text tiles for missing2.1 and legacy2.0 updates', async context => {
  const baseline = playback('playing', {}, {title: 'A', artist: 'H'});
  const png = await sharp({create: {width: 1, height: 1, channels: 3, background: {r: 192, g: 24, b: 48}}}).png().toBuffer();
  const ready = {...baseline, artwork: {status: 'ready' as const, generation: '12345678-1234-4234-8234-123456789abc', mediaType: 'image/png' as const, width: 1, height: 1,
        base64: png.toString('base64')}};
  const h = await host(context, {sessions: [], playback: ready});
  await until(() => pushes(h, NOW_PLAYING) === 1, 'the ready2.1 synced card');
  assert.deepEqual(shown(h, NOW_PLAYING).picture, picture(expectedCard(32, 'playing', false, [{text: 'A', y: 1}, {text: 'H', y: 9, artist: true}])), 'the module passes the synced image to its real worker and cloud queue');

  const paused = playback('paused');
  await owner(h).set({...paused, artwork: {status: 'missing', generation: ready.artwork.generation}});
  await h.advance(15 * SECOND);
  await until(() => pushes(h, NOW_PLAYING) === 2, 'the live missing2.1 paused card');
  assert.deepEqual(shown(h, NOW_PLAYING).picture, cardPicture(paused));

  await owner(h).set(baseline);
  await h.advance(15 * SECOND);
  await until(() => pushes(h, NOW_PLAYING) === 3, 'the legacy2.0 playing card');
  assert.deepEqual(shown(h, NOW_PLAYING).picture, cardPicture(baseline));
  assert.deepEqual(h.problems(), []);
});

test('same-text artwork handoffs clear and restore images, while duplicate bytes survive restart without another push', async context => {
  const baseline = playback('playing', {}, {title: 'A', artist: 'H'});
  const png = await sharp({create: {width: 1, height: 1, channels: 3, background: {r: 192, g: 24, b: 48}}}).png().toBuffer();
  const image = {status: 'ready' as const, generation: '12345678-1234-4234-8234-123456789abc', mediaType: 'image/png' as const, width: 1, height: 1, base64: png.toString('base64')};
  const h = await host(context, {sessions: [], playback: {...baseline, artwork: image}});
  await until(() => pushes(h, NOW_PLAYING) === 1, 'the first Sony image');
  const expected = shown(h, NOW_PLAYING).picture;
  await owner(h).set({...baseline, artwork: {status: 'unsupported', generation: '22345678-1234-4234-8234-123456789abc'}});
  await h.advance(15 * SECOND); await until(() => pushes(h, NOW_PLAYING) === 2, 'the same-text Sonos fallback');
  assert.deepEqual(shown(h, NOW_PLAYING).picture, cardPicture(baseline));
  const returned = {...baseline, artwork: {...image, generation: '32345678-1234-4234-8234-123456789abc'}};
  await owner(h).set(returned); await h.advance(15 * SECOND);
  await until(() => pushes(h, NOW_PLAYING) === 3, 'the returning Sony image');
  assert.deepEqual(shown(h, NOW_PLAYING).picture, expected);
  await owner(h).set({...returned, artwork: {...image, generation: '42345678-1234-4234-8234-123456789abc'}});
  await h.advance(15 * SECOND); await quiet();
  assert.equal(pushes(h, NOW_PLAYING), 3, 'generation-only replacement keeps an identical completed frame');
  await h.stop(); await h.start(); await h.advance(15 * SECOND); await quiet();
  assert.equal(pushes(h, NOW_PLAYING), 3, 'restart reuses the persisted visual key');
  assert.deepEqual(h.problems(), []);
});

test('invalid artwork keeps text and reports a safe refusal once, then a valid current image recovers', async context => {
  const baseline = playback('playing', {}, {title: 'A', artist: 'H'});
  const png = await sharp({create: {width: 1, height: 1, channels: 3, background: {r: 192, g: 24, b: 48}}}).png().toBuffer();
  const invalid = {...baseline, artwork: {status: 'ready' as const, generation: '12345678-1234-4234-8234-123456789abc',
    mediaType: 'image/png' as const, width: 1, height: 1, base64: png.subarray(0, png.length - 1).toString('base64')}};
  const h = await host(context, {sessions: [], playback: invalid});
  await until(() => pushes(h, NOW_PLAYING) === 1, 'the text fallback from invalid artwork');
  assert.deepEqual(shown(h, NOW_PLAYING).picture, cardPicture(baseline));
  const decisions = (event: string) => h.logs().filter(entry => entry.event === event && entry.fields['bunny.operation'] === 'playback' && entry.fields['bunny.operation.id'] === undefined);
  assert.equal(decisions('operation.failed').length, 1);
  assert.equal(decisions('operation.failed')[0]?.fields['bunny.code'], 'invalid-request');
  const refusal = decisions('operation.failed')[0];
  const pushSpan = h.spans.named('bunny.device.call').find(span => span.attributes['bunny.operation'] === 'playback' && span.attributes['bunny.operation.id'] === 'push');
  assert.ok(pushSpan?.parentSpanId !== undefined, 'the same evaluation has a traced cloud push');
  const refusalTrace = refusal?.trace?.traceparent.split('-');
  assert.deepEqual({level: refusal?.level, traceId: refusalTrace?.[1], spanId: refusalTrace?.[2]},
    {level: 'info', traceId: pushSpan.traceId, spanId: pushSpan.parentSpanId}, 'artwork validation follows the triggering trace at its registered level');
  assert.deepEqual(Object.keys(refusal?.trace ?? {}), ['traceparent'], 'trace metadata retains only the allowlisted field');

  await owner(h).set(invalid); await h.advance(15 * SECOND); await quiet();
  assert.equal(pushes(h, NOW_PLAYING), 1, 'a duplicate invalid image neither retries the cloud nor warns again');
  assert.equal(decisions('operation.failed').length, 1);
  const valid = {...invalid, artwork: {...invalid.artwork, generation: '22345678-1234-4234-8234-123456789abc', base64: png.toString('base64')}};
  await owner(h).set(valid); await h.advance(15 * SECOND);
  await until(() => pushes(h, NOW_PLAYING) === 2, 'the valid replacement');
  assert.deepEqual(shown(h, NOW_PLAYING).picture, picture(expectedCard(32, 'playing', false, [{text: 'A', y: 1}, {text: 'H', y: 9, artist: true}])));
  assert.equal(decisions('operation.completed').length, 1);
  const recovered = decisions('operation.completed')[0];
  const latest = h.published.filter(message => message.type === 'org.bunny.playback.updated').at(-1);
  assert.deepEqual({level: recovered?.level, trace: recovered?.trace}, {level: 'info', trace: {traceparent: latest?.traceparent}}, 'recovery continues the new state trace');

  const diagnostics = JSON.stringify(h.logs());
  for (const image of [invalid.artwork, valid.artwork]) {
    const leaked = h.logs().flatMap(entry => Object.entries(entry.fields).filter(([, value]) => {
      const text = JSON.stringify(value);
      return text?.includes(image.base64) || text?.includes(image.generation);
    }).map(([field]) => `${entry.event}:${field}`));
    assert.ok(!diagnostics.includes(image.base64) && !diagnostics.includes(image.generation), `diagnostics contain neither image bytes nor association tokens: ${leaked.join(',')}`);
  }
  assert.deepEqual(h.problems(), []);
});

test('the status tile shows the synced sessions, and the now-playing tile what plays, each in its own installation', async context => {
  const sessions = [asking({label: label('review-bot')}), working({label: label('hub-work')}), finished({label: label('docs')})];
  const h = await host(context, {sessions, playback: playback('playing')});
  await until(() => pushes(h) === 1 && pushes(h, NOW_PLAYING) === 1, 'both tiles');
  assert.deepEqual(shown(h, STATUS).picture, statusPicture(core(h).records()));
  assert.deepEqual(shown(h, NOW_PLAYING).picture, cardPicture(playback('playing')));
  assert.equal(h.cloud.state().refusedKeys, 0, 'the cloud took the API key from the secret file');
  const device = h.device();
  assert.equal(device.kind, 'tidbyt');
  assert.equal(device.availability, 'available');
  assert.ok(device.lastTransmission.status === 'known' && device.lastTransmission.operationIds[0] === 'push');
  assert.deepEqual(h.problems(), []);
});

// Hub #1865, design decision 10: the tile shows `?` only for an unknown status, unconfirmed work or an unsynced copy. The
// core's records after six minutes of silence carry that evidence time, and silence alone leaves every claim as it was
// (Hub #1947): only running work a restart left unconfirmed shows `?`.
test('a question and running work silent for six minutes show on the tile without `?`, and only restarted work shows one', async context => {
  const silent = {at: START_MS - 6 * MINUTE} as const;
  const question = {id: {status: 'known', id: 'q-1'}, kind: 'question', turn: {status: 'known', id: 'turn-1'}} as const;
  const sessions = [asking({label: label('asking'), attention: [question], ...silent}), working({label: label('busy'), ...silent}),
    working({label: label('restarted'), at: START_MS - 7 * MINUTE, unconfirmed: 'restart'})];
  const h = await host(context, {sessions, section: STATUS_ONLY});
  await until(() => pushes(h) === 1, 'the first push');
  const expected = statusFrame({feed: 'available', idle: false, rows: [
    {kind: 'session', state: 'ASK', label: 'ASKING', uncertain: false}, {kind: 'session', state: 'RUN', label: 'BUSY', uncertain: false},
    {kind: 'session', state: 'RUN', label: 'RESTARTED', uncertain: true},
  ]});
  assert.deepEqual(shown(h, STATUS).picture, picture(expected.rgb));
  assert.deepEqual(h.problems(), []);
});

// Hub #1865: the tile follows the shared view's finished rule (owner decision, 2026-11-18, option 1). A notice counts until
// a known later turn supersedes it, so such a notice, still unacknowledged, no longer shows DONE.
test('a finished turn that a known later turn superseded shows nothing, and the current turn\'s shows DONE', async context => {
  const who = identity();
  const notices = [notice()];
  const h = await host(context, {sessions: [finished({identity: who, label: label('done'), notices, turn: {status: 'known', id: 'turn-2'}})],
    section: STATUS_ONLY});
  await h.advance(MINUTE, SECOND);
  await quiet();
  assert.equal(pushes(h), 0, 'nothing is waiting to be read');
  await core(h).set(finished({identity: who, label: label('done'), notices}));
  await h.advance(15 * SECOND, SECOND);
  await until(() => pushes(h) === 1, 'the DONE tile');
  assert.deepEqual(shown(h, STATUS).picture, statusPicture(core(h).records()));
  assert.deepEqual(h.problems(), []);
});

test('a burst of changes within 15 s makes one later push of the latest state, and nothing more without a change', async context => {
  const h = await host(context, {sessions: [working({label: label('one')})], section: STATUS_ONLY});
  await until(() => pushes(h) === 1, 'the first push');
  for (const name of ['two', 'three', 'four']) {
    await h.advance(SECOND);
    await core(h).set(working({identity: identity(), label: label(name)}));
  }
  await h.advance(15 * SECOND - 3 * SECOND - 100);
  await quiet();
  assert.equal(pushes(h), 1, 'nothing inside the minimum interval');
  await h.advance(100);
  await until(() => pushes(h) === 2, 'the gated push');
  assert.deepEqual(shown(h, STATUS).picture, statusPicture(core(h).records()), 'the push shows the latest state');
  const [first = 0, second = 0] = shown(h, STATUS).pushedAtMs;
  assert.equal(second - first, 15 * SECOND);
  await h.advance(MINUTE);
  await quiet();
  assert.equal(pushes(h), 2, 'no further push without a change');
  assert.deepEqual(h.problems(), []);
});

test('an unchanged frame is pushed again only after 10 minutes', async context => {
  const h = await host(context, {sessions: [working()], section: STATUS_ONLY});
  await until(() => pushes(h) === 1, 'the first push');
  await h.advance(10 * MINUTE - SECOND, SECOND);
  await quiet();
  assert.equal(pushes(h), 1);
  await h.advance(SECOND, SECOND);
  await until(() => pushes(h) === 2, 'the refresh');
});

test('the refresh of an unchanged frame comes 10 minutes after its push ended, not after it was sent', async context => {
  // The push takes 5 s to reach the cloud and is answered as it arrives; the refresh arrives at once.
  const h = await host(context, {sessions: [working()], section: STATUS_ONLY, pushTransitMs: [5 * SECOND]});
  await h.advance(6 * SECOND, SECOND);
  await until(() => pushes(h) === 1, 'the first push');
  await h.advance(10 * MINUTE + 5 * SECOND, SECOND);
  await until(() => pushes(h) === 2, 'the refresh');
  const [first = 0, second = 0] = shown(h, STATUS).pushedAtMs;
  assert.equal(second - first, 10 * MINUTE, 'the refresh reached the cloud 10 minutes after the push it repeats ended');
  assert.deepEqual(h.problems(), []);
});

test('an idle start removes leftover tiles once, after the listing shows them, and leaves absent ones alone', async context => {
  const leftover = await host(context, {cloud: {installations: [STATUS, NOW_PLAYING]}});
  await until(() => calls(leftover).filter(call => call.startsWith('DELETE')).length === 2, 'both removals');
  assert.deepEqual(calls(leftover).sort(), ['DELETE agentdevicehub', 'DELETE nowplaying', 'GET list', 'GET list']);
  await leftover.advance(10 * MINUTE, SECOND);
  assert.equal(calls(leftover).length, 4, 'no repeated removal or listing while idle');
  assert.deepEqual(leftover.cloud.state().installations, {});

  const gone = await host(context);
  await until(() => calls(gone).length === 2, 'both listings');
  await gone.advance(10 * MINUTE, SECOND);
  assert.deepEqual(calls(gone), ['GET list', 'GET list'], 'an absent installation is not deleted');
});

test('the status tile is removed once nothing is working, waiting or unacknowledged', async context => {
  const done = finished({label: label('docs')});
  const h = await host(context, {sessions: [done], section: STATUS_ONLY});
  await until(() => pushes(h) === 1, 'DONE');
  await h.advance(20 * SECOND);
  await core(h).set(revise(done, {notices: [notice(['pixoo'])]}));
  await until(() => calls(h).includes('DELETE agentdevicehub'), 'the removal');
  assert.deepEqual(calls(h), ['POST agentdevicehub', 'DELETE agentdevicehub'], 'a present installation is deleted without a listing');
  await h.advance(5 * MINUTE, SECOND);
  assert.equal(calls(h).length, 2);
});

test('a copy that stops following its owner dims the last rows and never removes the tile; FEED ? before any sync', async context => {
  const h = await host(context, {sessions: [working({label: label('kept')})], section: STATUS_ONLY, maxQueued: 2});
  await until(() => pushes(h) === 1, 'the first push');
  core(h).refuse = true;
  // A burst the module's subscription cannot hold makes its copy sync again, which the core now refuses.
  for (let i = 0; i < 6; i += 1) void core(h).set(working({identity: identity(), label: label(`burst-${i}`)}));
  await flush();
  await until(() => records(h, 'operation.failed').includes('warn feed unavailable bunny/core'), 'the lost copy\'s record');
  await h.advance(15 * SECOND);
  await until(() => pushes(h) === 2, 'the dimmed frame');
  const dimmed = shown(h, STATUS).picture.join('');
  assert.match(dimmed, /[a-z]/, 'the rows are still drawn');
  assert.doesNotMatch(dimmed, /[A-Z]/, 'every row is dimmed as uncertain');
  await h.advance(5 * MINUTE, SECOND);
  assert.equal(calls(h).filter(call => call.startsWith('DELETE')).length, 0, 'an unavailable feed never removes the tile');

  // A core that never serves: the tile writes nothing for 30 s after the start, then reads FEED ?.
  const lost = await host(context, {sessions: 'absent', section: STATUS_ONLY});
  await lost.advance(29 * SECOND, SECOND);
  await quiet();
  assert.equal(pushes(lost), 0, 'nothing is shown while the sessions may still come');
  await lost.advance(2 * SECOND, SECOND);
  await until(() => pushes(lost) === 1, 'FEED ?');
  assert.deepEqual(shown(lost, STATUS).picture, statusPicture([], false));
  // The core comes up; the module syncs again after its backoff, and the next push waits for the 15 s gate.
  const later = new StandIn<Session30Record>(lost.bus.connect('bunny/core'), 'session');
  await later.open([working({label: label('back')})]);
  await lost.advance(32 * SECOND, SECOND);
  await until(() => pushes(lost) === 2, 'the rows');
  assert.deepEqual(shown(lost, STATUS).picture, statusPicture(later.records()));
  assert.deepEqual(records(lost, 'operation.failed'), ['warn feed unavailable bunny/core']);
  assert.deepEqual(records(lost, 'operation.completed').filter(entry => entry.includes('feed')), ['info feed bunny/core']);
});

test('a core that serves a moment after the start never makes the status tile read FEED ? over the tile it shows', async context => {
  const h = await host(context, {sessions: [working({label: label('kept')})], section: STATUS_ONLY});
  await until(() => pushes(h) === 1, 'the first push');
  await h.advance(20 * SECOND);
  // The runtime restarts, and the core refuses the module's first syncs for a few seconds.
  await h.stop();
  core(h).refuse = true;
  await h.start();
  await h.advance(3 * SECOND, SECOND);
  core(h).refuse = false;
  await h.advance(20 * SECOND, SECOND);
  await quiet();
  assert.equal(pushes(h), 1, 'neither FEED ? nor the unchanged rows were pushed');
  assert.deepEqual(shown(h, STATUS).picture, statusPicture(core(h).records()));
  assert.deepEqual(calls(h).filter(call => call.startsWith('DELETE')), []);
});

test('a start never removes a playing card while the playback module publishes its start-time unavailable record', async context => {
  const h = await host(context, {sessions: [], playback: playback('playing')});
  await until(() => pushes(h, NOW_PLAYING) === 1, 'the card');
  await h.advance(20 * SECOND);
  // The runtime restarts: the playback module publishes `unavailable`, with unknown playback, before its first reads settle.
  await h.stop();
  await owner(h).set(unavailablePlayback());
  await h.start();
  await h.advance(5 * SECOND, SECOND);
  await quiet();
  assert.deepEqual(calls(h).filter(call => call.endsWith(NOW_PLAYING)), ['POST nowplaying'], 'the card was not removed');
  // The first read finds the same song playing: the card stands, and nothing is pushed.
  await owner(h).set(playback('playing'));
  await h.advance(20 * SECOND, SECOND);
  await quiet();
  assert.deepEqual(calls(h).filter(call => call.endsWith(NOW_PLAYING)), ['POST nowplaying']);

  // From a fresh start, a leftover card waits for the first read too, and a speaker that stays unavailable for 30 s
  // removes it.
  const fresh = await host(context, {sessions: [], playback: unavailablePlayback(), cloud: {installations: [NOW_PLAYING]}});
  await fresh.advance(29 * SECOND, SECOND);
  await quiet();
  assert.ok(!calls(fresh).some(call => call.endsWith(NOW_PLAYING)), 'nothing before the speakers had their 30 s');
  await fresh.advance(6 * SECOND, SECOND);
  await until(() => calls(fresh).includes('DELETE nowplaying'), 'the removal once the speaker stayed unavailable');
});

test('a two-speaker restart: the card stands while the record waits for the slower speaker, and the module follows the record it is given', async context => {
  const h = await host(context, {sessions: [], playback: playback('playing')});
  await until(() => pushes(h, NOW_PLAYING) === 1, 'the card');
  await h.advance(20 * SECOND);
  // The playback module's start order (Hub #930): `unavailable` until every speaker's first read settles,
  // here the Move's, which plays and answers 1.2 s after the HT-A9; then the Move's song.
  await h.stop();
  await owner(h).set(unavailablePlayback());
  await h.start();
  await h.advance(1200, 100);
  await quiet();
  await owner(h).set(playback('playing'));
  await h.advance(20 * SECOND, SECOND);
  await quiet();
  assert.deepEqual(calls(h).filter(call => call.endsWith(NOW_PLAYING)), ['POST nowplaying'], 'the card stood, and nothing was pushed');

  // The old order published the HT-A9's other input as soon as it answered, before the Move. The start window does not
  // hide that record: the module follows what the owner publishes, so it removes the card and pushes it again later.
  await h.stop();
  await owner(h).set(unavailablePlayback());
  await h.start();
  await owner(h).set(playback('inactive'));
  await until(() => calls(h).includes('DELETE nowplaying'), 'the removal the HT-A9\'s other input calls for');
  await owner(h).set(playback('playing'));
  await h.advance(20 * SECOND, SECOND);
  await until(() => calls(h).filter(call => call === 'POST nowplaying').length === 2, 'the card pushed again once its gate opened');
});

test('a stop while a push is in flight leaves the tile\'s presence unknown, so an idle restart lists and removes it', async context => {
  const h = await host(context, {sessions: [], section: STATUS_ONLY});
  await until(() => calls(h).length === 1, 'the idle start\'s listing');
  // The next push reaches the cloud, but its answer is lost: the tile may be in the rotation.
  h.cloud.loseNextAnswer();
  await h.advance(20 * SECOND);
  await core(h).set(working());
  await until(() => calls(h).length === 2, 'the push whose answer is lost');
  await h.stop();
  assert.equal(h.cloud.state().installations[STATUS]?.pushes, 1, 'the cloud took the push');
  const [only] = core(h).records();
  if (only === undefined) throw new Error('no session');
  await core(h).set(session({identity: only.identity}));
  await h.start();
  await h.advance(16 * SECOND, SECOND);
  await until(() => calls(h).includes('DELETE agentdevicehub'), 'the removal after the restart');
  assert.deepEqual(calls(h).slice(2), ['GET list', 'DELETE agentdevicehub'], 'the restart read the list, then removed the tile');
});

test('a wall clock set back never holds a tile\'s next write or refresh longer than its wait', async context => {
  const h = await host(context, {sessions: [working({label: label('one')})], section: STATUS_ONLY});
  await until(() => pushes(h) === 1, 'the first push');
  // The wall clock is set back ten minutes just after the push; a change follows at once.
  h.stepWall(-10 * MINUTE);
  await core(h).set(asking({label: label('two')}));
  await h.advance(15 * SECOND - 100);
  await quiet();
  assert.equal(pushes(h), 1);
  await h.advance(100);
  await until(() => pushes(h) === 2, 'the push 15 s after the change, whatever the wall clock says');
  await h.advance(10 * MINUTE, 10 * SECOND);
  await until(() => pushes(h) === 3, 'the refresh 10 minutes after the last push');
  const [first = 0, second = 0, third = 0] = shown(h, STATUS).pushedAtMs;
  assert.deepEqual([second - first, third - second], [15 * SECOND, 10 * MINUTE]);

  // An unchanged frame: the refresh comes within the refresh period and one poll of the push, not ten minutes later.
  const still = await host(context, {sessions: [working({label: label('still')})], section: STATUS_ONLY});
  await until(() => pushes(still) === 1, 'the first push');
  still.stepWall(-10 * MINUTE);
  await still.advance(10 * MINUTE + 40 * SECOND, 10 * SECOND);
  await until(() => pushes(still) === 2, 'the refresh, whatever the wall clock says');
  const [pushed = 0, refreshed = 0] = shown(still, STATUS).pushedAtMs;
  assert.ok(refreshed - pushed <= 10 * MINUTE + 30 * SECOND, `the refresh came ${refreshed - pushed} ms after the push`);
});

test('a fault of the module\'s own is logged once per run, with one record when it clears', async context => {
  const h = await host(context, {sessions: [], playback: playback('playing')});
  await until(() => pushes(h, NOW_PLAYING) === 1, 'the first push');
  // A record the playback owner should never send: the card cannot read what plays. A session record like it never
  // reaches the status tile, since the shared session read function refuses it (Hub #1865).
  const broken = {...playback('playing'), revision: 2, playback: undefined} as unknown as PlaybackState;
  await owner(h).set(broken);
  await h.advance(5 * MINUTE, SECOND);
  const faults = h.logs().filter(entry => entry.event === 'operation.failed' && entry.fields['bunny.code'] === 'internal');
  assert.equal(faults.length, 1, 'one record for the run of faults');
  assert.equal(faults[0]?.level, 'error');
  await owner(h).set(playback('playing'));
  await h.advance(MINUTE, SECOND);
  const cleared = h.logs().filter(entry => entry.event === 'operation.completed' && entry.fields['bunny.operation.id'] === undefined && entry.fields['bunny.operation'] === 'playback');
  assert.equal(cleared.length, 1, 'one record when it clears');
});

test('a session record the shared read function refuses is no session on the tile, and no fault', async context => {
  const h = await host(context, {sessions: [working({label: label('kept')})], section: STATUS_ONLY});
  await until(() => pushes(h) === 1, 'the first push');
  await core(h).set({...working(), identity: undefined} as unknown as Session30Record);
  await h.advance(5 * MINUTE, SECOND);
  assert.deepEqual(h.logs().filter(entry => entry.event === 'operation.failed'), []);
  assert.deepEqual(shown(h, STATUS).picture, statusPicture([working({label: label('kept')})]));
});

test('an authentication refusal inside a run of other failures is still logged, and no span is recorded for a held call', async context => {
  const h = await host(context, {sessions: [working()], section: STATUS_ONLY, before: cloud => { cloud.answerNext(400); cloud.answerNext(401); }});
  await until(() => calls(h).length === 1, 'the refused push');
  await h.advance(15 * SECOND, SECOND);
  await until(() => calls(h).length === 2, 'the push refused for its key');
  assert.deepEqual(records(h, 'operation.failed'), ['warn status push invalid-request', 'warn status push unauthenticated']);
  await core(h).set(asking());
  await h.advance(10 * MINUTE, 10 * SECOND);
  assert.equal(calls(h).length, 2, 'the hold sends nothing');
  const callSpans = h.spans.spans.filter(span => span.name === 'bunny.device.call');
  assert.equal(callSpans.length, 2, 'one device call span per request that went out');
});

/**
 * Makes the running module's own connection refuse every write, as a failing disk would, until the returned function
 * gives it back. The module keeps its file to itself (Hub #972), so no other connection can lock it.
 */
function refuseWrites(h: Hosted): () => void {
  const db = h.harness.moduleDatabase();
  if (db === undefined) throw new Error('the module has no open database');
  db.exec('PRAGMA query_only = ON');
  return () => {
    if (db.isOpen) db.exec('PRAGMA query_only = OFF');
  };
}

test('a reader joining during device publication gets the revision already observed on the bus', async context => {
  const h = await host(context, {sessions: [], section: STATUS_ONLY, holdCore: true});
  const reader = h.bus.connect('bunny/parts/reader');
  context.after(() => reader.close());
  let observed: unknown;
  const sync = () => reader.sync(['device'], () => {}, {timeoutMs: 5000, owner: 'bunny/modules/tidbyt'});
  let joining: ReturnType<typeof sync> | undefined;
  await reader.subscribe<{availability: string}>('bunny.state.device.*', message => {
    if (message.data.availability !== 'available' || joining !== undefined) return;
    observed = message.data;
    joining = sync();
  });
  core(h).release();
  await h.started;
  await until(() => joining !== undefined, 'availability published after the simulated cloud answers');
  const result = await joining;
  assert.ok(result?.status === 'synced');
  try {assert.deepEqual(result.copy.states().map(state => state.data), [observed]);}
  finally {await result.copy.close();}
});

test('a sync answers the last committed record, never one the database refused', async context => {
  const h = await host(context, {sessions: [working()], section: STATUS_ONLY});
  await until(() => pushes(h) === 1 && h.device().availability === 'available', 'the first push');
  const committed = h.device();
  const release = refuseWrites(h);
  await core(h).set(asking());
  await h.advance(15 * SECOND);
  await until(() => pushes(h) === 2, 'the push while the database refuses writes');
  await until(() => records(h, 'operation.failed').length === 1, 'the refused commit');
  const reader = h.bus.connect('bunny/parts/reader');
  context.after(() => reader.close());
  const synced = await reader.sync(['device'], () => {}, {timeoutMs: 5000, owner: 'bunny/modules/tidbyt'});
  assert.equal(synced.status, 'synced');
  if (synced.status === 'synced') assert.deepEqual(synced.copy.states().map(state => state.data), [committed], 'the sync serves what committed');
  release();
});

test('nothing is written before the first sync settles: a slow core holds the status tile', async context => {
  const h = await host(context, {sessions: [working()], section: STATUS_ONLY, cloud: {installations: [STATUS]}, holdCore: true});
  await h.advance(2 * SECOND);
  await quiet();
  assert.deepEqual(calls(h), [], 'no write, and no removal of the tile, while the shown state is unknown');
  core(h).release();
  await h.started;
  await until(() => pushes(h) === 1, 'the push once the sessions are known');
  assert.ok(!calls(h).some(call => call.startsWith('DELETE')));
});

test('the now-playing tile follows pause, staleness and the end of playback, and writes nothing before what plays is known', async context => {
  const h = await host(context, {sessions: [], playback: playback('playing')});
  await until(() => pushes(h, NOW_PLAYING) === 1, 'the card');
  await h.advance(SECOND);
  await owner(h).set(playback('paused'));
  await h.advance(14 * SECOND);
  await until(() => pushes(h, NOW_PLAYING) === 2, 'the paused card');
  assert.deepEqual(shown(h, NOW_PLAYING).picture, cardPicture(playback('paused')));
  await owner(h).set(playback('paused', {availability: 'stale'}));
  await h.advance(15 * SECOND);
  await until(() => pushes(h, NOW_PLAYING) === 3, 'the stale card');
  assert.deepEqual(shown(h, NOW_PLAYING).picture, cardPicture(playback('paused', {availability: 'stale'})));
  assert.doesNotMatch(shown(h, NOW_PLAYING).picture.join(''), /[A-Z]/, 'a stale card is dimmed');
  await owner(h).set(unavailablePlayback());
  await h.advance(15 * SECOND);
  await until(() => calls(h).includes('DELETE nowplaying'), 'the removal');
  await h.advance(2 * MINUTE, SECOND);
  assert.equal(calls(h).filter(call => call === 'DELETE nowplaying').length, 1, 'removal happens once');

  // A playback module that starts a moment after the Tidbyt never makes it remove a playing card.
  const late = await host(context, {sessions: [], playback: 'absent', cloud: {installations: [NOW_PLAYING]}});
  await late.advance(5 * SECOND, SECOND);
  const started = new StandIn<PlaybackState>(late.bus.connect('bunny/modules/playback'), 'playback');
  await started.open([playback('playing')]);
  await late.advance(10 * SECOND, SECOND);
  await until(() => pushes(late, NOW_PLAYING) === 1, 'the card after the late sync');
  assert.equal(calls(late).filter(call => call.endsWith(NOW_PLAYING)).filter(call => call.startsWith('DELETE')).length, 0);

  // With no playback module at all, a leftover card is removed once 30 s have passed.
  const none = await host(context, {sessions: [], playback: 'absent', cloud: {installations: [NOW_PLAYING]}});
  await none.advance(29 * SECOND, SECOND);
  await quiet();
  assert.ok(!calls(none).includes('DELETE nowplaying'));
  await none.advance(6 * SECOND, SECOND);
  await until(() => calls(none).includes('DELETE nowplaying'), 'the leftover card\'s removal');
});

test('a playback overflow dims the last card while waiting for the replacement and keeps status current', async context => {
  const song = playback('playing');
  const next = playback('paused', {}, {title: 'Another', artist: 'Band'});
  const h = await host(context, {sessions: [working()], playback: song, maxQueued: 2});
  await until(() => pushes(h, NOW_PLAYING) === 1 && pushes(h) === 1, 'the initial tiles');
  await h.advance(15 * SECOND, SECOND);
  const player = owner(h);
  player.hold();
  try {
    await Promise.all(Array.from({length: 6}, () => player.set(song)));
    await player.set(next);
    await h.advance(SECOND);
    assert.equal(player.served, 1);
    assert.deepEqual(shown(h, NOW_PLAYING).picture, cardPicture(song, false));
    assert.equal(pushes(h), 1, 'the status tile stays bright');
  } finally {
    player.release();
  }
  await until(() => player.served === 2, 'the replacement playback snapshot');
  await h.advance(15 * SECOND, SECOND);
  await until(() => pushes(h, NOW_PLAYING) === 3, 'the new card');
  assert.deepEqual(shown(h, NOW_PLAYING).picture, cardPicture(next));
});

test('a playback copy that stops following keeps a dimmed card for 30 s, then removes it', async context => {
  const h = await host(context, {sessions: [], playback: playback('playing'), maxQueued: 2});
  await until(() => pushes(h, NOW_PLAYING) === 1, 'the card');
  owner(h).refuse = true;
  for (let i = 0; i < 6; i += 1) void owner(h).set(playback('playing', {}, {title: `Song ${i}`, artist: 'Band'}));
  await flush();
  await until(() => records(h, 'operation.failed', true).includes('warn feed unavailable bunny/modules/playback'), 'the lost copy');
  await h.advance(15 * SECOND, SECOND);
  await until(() => pushes(h, NOW_PLAYING) === 2, 'the dimmed card');
  assert.doesNotMatch(shown(h, NOW_PLAYING).picture.join(''), /[A-Z]/, 'the card is dimmed while the copy is lost');
  await h.advance(16 * SECOND, SECOND);
  await until(() => calls(h).includes('DELETE nowplaying'), 'the removal 30 s after the loss');
});

test('a failed push is not replayed, repeated failures back off, and an uncertain one makes presence unknown', async context => {
  const h = await host(context, {sessions: [working()], section: STATUS_ONLY, before: cloud => { cloud.answerNext(400); }});
  await until(() => calls(h).length === 1, 'the refused push');
  assert.deepEqual(records(h, 'operation.failed'), ['warn status push invalid-request']);
  assert.equal(h.device().availability, 'degraded');
  await h.advance(15 * SECOND - 100);
  await quiet();
  assert.equal(calls(h).length, 1, 'no new push within the minimum interval');
  await h.advance(100);
  await until(() => pushes(h) === 1, 'a fresh push for the current state');
  assert.equal(h.device().availability, 'available');

  // Every write refused: the waits double from 15 s up to the 10-minute refresh.
  const refused = await host(context, {sessions: [], section: STATUS_ONLY, cloud: {installations: [STATUS]}, before: cloud => { cloud.answerAlways(400); }});
  await until(() => calls(refused).includes('DELETE agentdevicehub'), 'the first removal');
  const at: number[] = [];
  let seen = calls(refused).filter(call => call === 'DELETE agentdevicehub').length;
  for (let second = 1; second <= 60 * 60; second += 1) {
    await refused.advance(SECOND, SECOND);
    const now = calls(refused).filter(call => call === 'DELETE agentdevicehub').length;
    if (now !== seen) {
      seen = now;
      at.push(second);
    }
  }
  assert.deepEqual(at.slice(0, 5), [15, 45, 105, 225, 465]);
  assert.equal(refused.devices().at(-1)?.availability, 'degraded');
  assert.equal(refused.devices().filter(device => device.availability === 'degraded').length, 1, 'repeated refusals publish no new revision');
  assert.ok(at.slice(6).every((second, i) => second - (at[i + 5] ?? 0) === 600), 'capped at the 10-minute refresh period');
  assert.deepEqual(records(refused, 'operation.failed'), ['warn status list invalid-request'], 'one record for the run of failures');

  // A push that may have taken effect makes presence unknown, so a later idle state reads the list before deleting.
  const uncertain = await host(context, {sessions: [working()], section: STATUS_ONLY, before: cloud => { cloud.answerNext(502); }});
  await until(() => calls(uncertain).length === 1, 'the uncertain push');
  const [only] = core(uncertain).records();
  if (only === undefined) throw new Error('no session');
  await uncertain.advance(SECOND);
  await core(uncertain).set(session({identity: only.identity}));
  await uncertain.advance(14 * SECOND);
  await until(() => calls(uncertain).length === 2, 'the listing');
  assert.deepEqual(calls(uncertain), ['POST unknown', 'GET list'], 'nothing to delete: the uncertain push left nothing');
});

test('the gate runs from the push, never from the decision before it, so a slow render never brings the next push closer', async context => {
  const slow = new URL('./fixtures/slow-worker.js', import.meta.url);
  const h = await host(context, {sessions: [working({label: label('one')})], section: STATUS_ONLY, module: {renderWorker: slow}});
  await until(() => h.harness.runningWorkers() === 1, 'the slow render');
  // The clock moves on while the frame renders, so the push goes out 5 s after the decision to make it.
  h.clock.advance(5 * SECOND);
  await until(() => pushes(h) === 1, 'the first push');
  await h.advance(SECOND);
  await core(h).set(asking({label: label('two')}));
  await h.advance(14 * SECOND - 100);
  await quiet();
  assert.equal(pushes(h), 1, 'the gate counts from the push, not from the decision before the render');
  await h.advance(100);
  await until(() => pushes(h) === 2, 'the next push');
  const [first = 0, second = 0] = shown(h, STATUS).pushedAtMs;
  assert.ok(second - first >= 15 * SECOND, `the pushes went out ${second - first} ms apart`);
});

test('the gate runs from the push\'s answer, so a push that reaches the cloud late is still followed by the next 15 s after it arrived', async context => {
  // The first push takes 300 ms to reach the cloud, as on a slow network or a busy machine; the next one arrives at once.
  const h = await host(context, {sessions: [working({label: label('one')})], section: STATUS_ONLY, pushTransitMs: [300]});
  await h.advance(SECOND);
  await until(() => pushes(h) === 1, 'the first push');
  await core(h).set(asking({label: label('two')}));
  await h.advance(20 * SECOND);
  await until(() => pushes(h) === 2, 'the next push');
  const [first = 0, second = 0] = shown(h, STATUS).pushedAtMs;
  assert.ok(second - first >= 15 * SECOND, `the cloud saw the pushes ${second - first} ms apart`);
  assert.ok(second - first < 15 * SECOND + 500, `the next push waited no longer than the gate: ${second - first} ms`);
  assert.deepEqual(h.problems(), []);
});

test('a push that never answers holds the gate from its deadline, since it may have reached the cloud at any time before', async context => {
  // The first push takes 9 s to reach the cloud, and its answer is lost: the call ends uncertain at its 10 s deadline.
  const h = await host(context, {
    sessions: [working({label: label('one')})], section: STATUS_ONLY, pushTransitMs: [9 * SECOND], before: cloud => { cloud.loseNextAnswer(); },
  });
  await h.advance(11 * SECOND);
  assert.equal(pushes(h), 1, 'the cloud took the push');
  await core(h).set(asking({label: label('two')}));
  await h.advance(30 * SECOND);
  await until(() => pushes(h) === 2, 'the next push');
  const [first = 0, second = 0] = shown(h, STATUS).pushedAtMs;
  assert.ok(second - first >= 15 * SECOND, `the cloud saw the pushes ${second - first} ms apart`);
  // The first push went out 9 s before it arrived, so its call ended at its deadline 1 s after that.
  const deadline = first - 9 * SECOND + 10 * SECOND;
  assert.ok(second >= deadline + 15 * SECOND, `the next push went out ${second - deadline} ms after the deadline`);
  assert.deepEqual(h.problems(), []);
});

test('a refused key holds every later call, and a rate limit holds them for its Retry-After', async context => {
  const h = await host(context, {sessions: [working()], playback: playback('playing'), cloud: {key: 'another-key'}});
  await until(() => calls(h).length >= 1 && h.device().availability === 'unavailable', 'the refusal');
  await h.advance(10 * MINUTE, 10 * SECOND);
  await core(h).set(asking());
  await h.advance(10 * MINUTE, 10 * SECOND);
  assert.equal(calls(h).length, 1, 'no request under the authentication hold');
  assert.deepEqual(records(h, 'operation.failed').filter(entry => entry.includes('unauthenticated')).length, 1);

  const limited = await host(context, {sessions: [working()], section: STATUS_ONLY, before: cloud => { cloud.answerNext(429, '30'); }});
  await until(() => calls(limited).length === 1, 'the rate-limited push');
  assert.equal(limited.device().availability, 'degraded');
  assert.deepEqual(records(limited, 'operation.failed'), ['warn status push capacity']);
  await limited.advance(29 * SECOND, SECOND);
  await quiet();
  assert.equal(calls(limited).length, 1, 'held for Retry-After');
  await limited.advance(2 * SECOND, SECOND);
  await until(() => pushes(limited) === 1, 'the push after the hold');
  assert.equal(limited.device().availability, 'available');
});

test('a cloud that does not answer at start never delays the start, makes the Tidbyt unavailable and logs one degradation and one recovery', async context => {
  // The call's deadline runs on the manual clock, which `host` does not move, so a start that waited on the cloud would
  // never return.
  const h = await host(context, {sessions: [working()], section: STATUS_ONLY, cloud: {online: false}, module: {callTimeoutMs: 2000}});
  await until(() => calls(h).length === 1, 'the push that hangs');
  await h.advance(2 * SECOND);
  await until(() => h.device().availability === 'unavailable', 'the device unavailable');
  for (let minute = 0; minute < 10; minute += 1) await h.advance(MINUTE, SECOND);
  assert.ok(calls(h).length > 3, 'the module kept trying, with backoff');
  const down = records(h, 'device.unavailable');
  assert.equal(down[0], 'warn uncertain-result 1');
  assert.ok(down.slice(1).every(entry => entry.startsWith('debug')), 'later failures are summarized at DEBUG');
  h.cloud.online();
  await h.advance(10 * MINUTE, SECOND);
  await until(() => pushes(h) === 1, 'the push once the cloud answers');
  assert.equal(h.device().availability, 'available');
  assert.equal(records(h, 'device.available').length, 1, 'one recovery');
  assert.equal(records(h, 'device.unavailable').filter(entry => entry.startsWith('warn')).length, 1, 'one degradation');
  assert.deepEqual(h.problems(), []);
});

test('rendering runs in a worker thread, which the module\'s stop ends, and nothing is pushed after the stop', async context => {
  const hang = new URL('./fixtures/hang-worker.js', import.meta.url);
  const h = await host(context, {sessions: [working()], section: STATUS_ONLY, module: {renderWorker: hang}});
  await until(() => h.harness.runningWorkers() === 1, 'the render in its worker');
  await h.stop();
  assert.equal(h.harness.runningWorkers(), 0, 'the stop ended the render');
  await quiet();
  assert.deepEqual(calls(h), [], 'nothing was pushed');
  assert.deepEqual(h.problems(), []);
  assert.deepEqual(records(h, 'operation.failed'), [], 'a render cancelled by the stop is no failure');

  const failing = await host(context, {sessions: [working()], section: STATUS_ONLY, module: {renderWorker: new URL('./fixtures/fail-worker.js', import.meta.url)}});
  await until(() => records(failing, 'operation.failed').length === 1, 'the failed render');
  assert.deepEqual(records(failing, 'operation.failed'), ['warn status render uncertain-result']);
  await failing.advance(15 * SECOND);
  await until(() => failing.harness.runningWorkers() === 0, 'the second render');
  await quiet();
  assert.deepEqual(calls(failing), [], 'a failed render sends nothing');
  assert.equal(records(failing, 'operation.failed').length, 1, 'one record for the run of failed renders');
  assert.deepEqual(failing.problems(), []);
});

test('a restart writes nothing while the tile stands, keeps the 15 s gate, and the record\'s revision keeps rising', async context => {
  const h = await host(context, {sessions: [working({label: label('kept')})], section: STATUS_ONLY});
  await until(() => pushes(h) === 1, 'the first push');
  const before = h.device().revision;
  await h.advance(5 * SECOND);
  await h.restart();
  await quiet();
  assert.equal(pushes(h), 1, 'an unchanged tile is not pushed again at restart');
  assert.ok(h.device().revision > before, 'the revision rises across the restart');
  await core(h).set(asking({label: label('asks')}));
  await h.advance(9 * SECOND);
  await quiet();
  assert.equal(pushes(h), 1, 'the gate holds across the restart');
  await h.advance(SECOND);
  await until(() => pushes(h) === 2, 'the change after the gate');
  const [first = 0, second = 0] = shown(h, STATUS).pushedAtMs;
  assert.equal(second - first, 15 * SECOND);
  assert.deepEqual(h.problems(), []);
});

test('polling that changes nothing publishes nothing, and the device record offers no control', async context => {
  const h = await host(context, {sessions: [working()], section: STATUS_ONLY});
  await until(() => pushes(h) === 1 && h.device().availability === 'available', 'the first push');
  const published = h.devices().length;
  await h.advance(5 * MINUTE, SECOND);
  assert.equal(h.devices().length, published, 'no new revision');
  const device = h.device();
  assert.ok(Object.values(device.capabilities).every(capability => !capability.supported), 'every control unsupported');
  assert.deepEqual([device.pending, device.pendingKinds, device.observed, device.lastOutcome], [0, [], {status: 'unknown'}, {status: 'unknown'}]);
  const requester = h.bus.connect('bunny/parts/operator');
  context.after(() => requester.close());
  const draft = {type: 'org.bunny.power.set.requested', subject: 'tidbyt', dataschema: 'https://bunny.invalid/events/power-set/2.0', data: {on: true}};
  const refused = await requester.request('bunny.cmd.power-set.tidbyt', draft, {timeoutMs: 5000});
  assert.equal(refused.status === 'rejected' && refused.error.error.code, 'unsupported-capability');
  // A subject that is not the key's Tidbyt never reaches the module: the bus refuses it on every transport (Hub #835).
  await assert.rejects(requester.request('bunny.cmd.power-set.tidbyt', {...draft, subject: 'other'}, {timeoutMs: 5000}),
    (error: unknown) => error instanceof SdkError && error.body.error.code === 'invalid-message', 'a subject that is not the key\'s Tidbyt');
  // `device` is a family several modules serve, so a reader names this module as its owner (#967).
  const sync = await requester.sync(['device'], () => {}, {timeoutMs: 5000, owner: 'bunny/modules/tidbyt'});
  assert.equal(sync.status, 'synced');
  if (sync.status === 'synced') assert.deepEqual(sync.copy.states().map(state => state.data), [h.device()]);
  assert.ok(deviceFamilies.length > 0);
});

test('neither the API key nor the cloud device ID appears in any message, record or span', async context => {
  const h = await host(context, {sessions: [asking(), working()], playback: playback('playing')});
  await until(() => pushes(h) === 1 && pushes(h, NOW_PLAYING) === 1, 'both tiles');
  const text = JSON.stringify([h.published, h.logs(), h.spans.spans]);
  assert.ok(!text.includes(SIMULATED_API_KEY), 'no API key');
  assert.ok(!text.includes(SIMULATED_DEVICE), 'no cloud device ID');
});

test('a second writer for the same cloud device cannot open the module\'s database or take its lease, and writes nothing', async context => {
  const h = await host(context, {sessions: [working()], section: STATUS_ONLY});
  await until(() => pushes(h) === 1, 'the first writer\'s push');
  const cloud = new SimulatedCloud();
  const second = new ModuleHarness(createTidbytModule({transport: cloud.fetch}), {
    bus: new InProcessBus(), stateDir: h.stateDir, section: SECTION, secrets: {token: SIMULATED_API_KEY},
  });
  context.after(() => second.stop());
  // The first keeps the module's database to itself (Hub #972), so the second's start is refused before its lease.
  await assert.rejects(second.start(), (error: unknown) => error instanceof Error && 'errcode' in error && error.errcode === 5, 'SQLITE_BUSY');
  await quiet();
  assert.deepEqual(cloud.state().calls, [], 'the second writer reached no cloud');
  // The lease behind it still holds: a second take of the cloud device's lease is refused while the first runs.
  assert.deepEqual(acquireLease(join(h.stateDir, 'tidbyt', 'leases'), SIMULATED_DEVICE), {status: 'refused', reason: 'busy'});
});

test('a module whose lease another holder has logs one busy startup warning, reports the Tidbyt unavailable and writes nothing', async context => {
  // The cloud device's lease, taken in the test's process before the module starts, as another writer would hold it.
  let held: Lease | undefined;
  context.after(() => { held?.release(); });
  const h = await host(context, {sessions: [working()], section: STATUS_ONLY, before: (_cloud, stateDir) => {
    const taken = acquireLease(join(stateDir, 'tidbyt', 'leases'), SIMULATED_DEVICE);
    assert.equal(taken.status, 'held');
    if (taken.status === 'held') held = taken.lease;
  }});
  await h.advance(60 * SECOND, SECOND);
  assert.deepEqual(h.logs().filter(entry => entry.event === 'operation.failed' && entry.fields['bunny.operation'] === 'startup')
    .map(entry => [entry.level, entry.fields['bunny.reason']]), [['warn', 'busy']], 'one startup warning names the refused lease');
  assert.equal(h.device().availability, 'unavailable');
  assert.deepEqual(calls(h), [], 'nothing reached the cloud');
  assert.deepEqual(h.problems(), []);
});

test('a database that refuses commits is logged once per run, and the device record is published once it works again', async context => {
  const h = await host(context, {sessions: [working()], section: STATUS_ONLY});
  await until(() => pushes(h) === 1 && h.device().availability === 'available', 'the first push');
  const revision = h.device().revision;
  const release = refuseWrites(h);
  await core(h).set(asking());
  await h.advance(15 * SECOND);
  await until(() => pushes(h) === 2, 'the push while the database refuses writes');
  await until(() => records(h, 'operation.failed').length === 1, 'the refused commit');
  assert.deepEqual(records(h, 'operation.failed'), ['error storage internal'], 'a database that refuses writes is an internal fault');
  assert.equal(h.device().revision, revision, 'nothing was published that did not commit');
  release();
  await h.advance(30 * SECOND, SECOND);
  await until(() => h.device().revision > revision, 'the record once the database works');
  assert.deepEqual(records(h, 'operation.completed').filter(entry => entry.includes('storage')), ['info storage']);
  assert.deepEqual(h.problems(), []);
});

test('session records the copy does not show are left out: a child session, and one with nothing outstanding', async context => {
  const parent = working({label: label('parent')});
  const h = await host(context, {sessions: [parent, working({identity: identity(), parent: {status: 'known', identity: {...parent.identity, sessionId: 'child'}}}), session()], section: STATUS_ONLY});
  await until(() => pushes(h) === 1, 'the push');
  assert.deepEqual(shown(h, STATUS).picture, statusPicture([parent]));
});
