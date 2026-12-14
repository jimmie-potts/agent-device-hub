// The existing player through authenticated content and tracked commands, with fresh synthetic media only (Hub #932).
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium, type Browser} from 'playwright';
import {openJourneyContext} from './browser-context.ts';
import sharp from 'sharp';
import {REQUEST_HEADER} from '@jimmie-potts/sdk/remote';
import {SIMULATED_SECTION} from '@jimmie-potts/pixoo';
import {changes, feed, startWorld} from './harness.ts';

const world = await startWorld({pixooPages: true});
let browser: Browser | undefined;
try {
  browser = await chromium.launch({headless: true});
  const context = await openJourneyContext(browser, {viewport: {width: 1440, height: 900}, reducedMotion: 'reduce'});
  try {
    const errors: string[] = []; context.on('weberror', error => {errors.push(error.error().name);});
    const page = await context.newPage(); page.setDefaultTimeout(8000);
    const sent = changes(page);
    const requestCount = (): number => sent.length;
    // The Player is Advanced playback, linked from Pixoo's Display view (Hub #1950).
    const openPlayer = async (): Promise<void> => {
      await page.getByRole('navigation', {name: 'pixoo pages', exact: true}).getByRole('link', {name: 'Display', exact: true}).click();
      await page.getByRole('navigation', {name: 'Display links', exact: true}).getByRole('link', {name: 'Advanced playback', exact: true}).click();
    };
    await page.goto(`${world.url}/#/module/pixoo/playlists`); await feed(page, 'connected');
    await openPlayer();
    await page.getByText('Advanced player', {exact: true}).click();
    await page.getByRole('heading', {name: 'Player', exact: true, level: 2}).waitFor();
    await page.getByText('No active session.', {exact: true}).waitFor();
    assert.equal(sent.length, 0, 'opening and reading the player sends nothing');
    assert.equal(world.pixooState().sent, 0);
    await world.createPlaylist('Synthetic player');
    // Library is under Pixoo's Media view (Hub #1950).
    await page.getByRole('navigation', {name: 'pixoo pages', exact: true}).getByRole('link', {name: 'Media', exact: true}).click();
    const png = await sharp({create: {width: 64, height: 64, channels: 3, background: {r: 45, g: 120, b: 70}}}).png().toBuffer();
    await page.getByLabel('Media file', {exact: true}).setInputFiles({name: 'Player still.png', mimeType: 'image/png', buffer: png});
    await page.getByRole('button', {name: 'Add media', exact: true}).click();
    for (let attempt = 0; (await world.pixooMedia()).items.length === 0 && attempt < 100; attempt++) await delay(20);
    const media = await page.evaluate(async () => {
      const response = await fetch('/modules/pixoo/content/catalog-media');
      return await response.json() as {items: {renditionId: string}[]};
    });
    const rendition = media.items[0]; assert.ok(rendition);
    const playlist = (await world.pixooPlaylists())[0]; assert.ok(playlist);
    const setupCommand = async (data: object): Promise<void> => {
      const reply = await page.evaluate(async ({target, header, data}) => {
        const response = await fetch('/api/v2/commands/pixoo-playlist-change', {method: 'POST',
          headers: {'content-type': 'application/json', [header]: '1'},
          body: JSON.stringify({target, requestId: crypto.randomUUID(), data})});
        return {status: response.status, body: await response.json() as {status?: string}};
      }, {target: SIMULATED_SECTION.config.device.id, header: REQUEST_HEADER, data});
      assert.equal(reply.status, 200); assert.equal(reply.body.status, 'accepted');
    };
    await setupCommand({change: {operation: 'items', playlistId: playlist.id, revision: playlist.playlistRevision,
      items: [1, 2].map(() => ({renditionId: rendition.renditionId, playback: {mode: 'duration', durationMs: 120000}}))}});
    for (let attempt = 0; (await world.pixooPlaylists())[0]?.items.length !== 2 && attempt < 100; attempt++) await delay(20);
    const saved = (await world.pixooPlaylists())[0]; assert.ok(saved); assert.equal(saved.items.length, 2);
    const setupRequests = requestCount(); assert.equal(setupRequests, 2);
    type Reading = {state: {state: string; intent: string; itemId: string | null}; session: {id: string; playlist: {name: string; revision: number}} | null;
      sampledAtMs: number; simulated: boolean};
    const readPlayer = (): Promise<Reading> => page.evaluate(async () => {
      const response = await fetch('/modules/pixoo/content/player');
      const text = await response.text();
      if (response.status !== 200 || new TextEncoder().encode(text).byteLength > 256 * 1024) throw new Error('invalid bounded player response');
      return JSON.parse(text) as Reading;
    });
    const waitState = async (state: string): Promise<Reading> => {
      let reading = await readPlayer();
      for (let attempt = 0; reading.state.state !== state && attempt < 100; attempt++) { await delay(20); reading = await readPlayer(); }
      assert.equal(reading.state.state, state); return reading;
    };
    await openPlayer();
    await page.getByText('Advanced player', {exact: true}).click();
    await page.getByRole('combobox', {name: 'Playlist to play', exact: true}).selectOption(saved.id);
    assert.equal(sent.length, setupRequests, 'player selection sends no command');
    assert.equal(world.pixooState().sent, 0, 'synthetic setup and reads do not paint');
    const advanced = page.getByRole('region', {name: 'Pixoo player', exact: true});
    const play = advanced.getByRole('button', {name: 'Play playlist', exact: true});
    await play.focus(); await play.press('Enter');
    const started = await waitState('playing'); assert.ok(started.session);
    assert.equal(started.simulated, true); assert.ok(Number.isFinite(started.sampledAtMs));
    assert.equal(started.session.playlist.revision, saved.playlistRevision); assert.equal(sent.length, setupRequests + 1);
    await page.getByText(/^Estimated remaining: [0-9.]+ seconds$/).waitFor();
    await page.getByRole('img', {name: 'Effective preview', exact: true}).waitFor();
    // The page is on the glass layer (#1950). Playback status that changes no box draws no glass frame: without a GPU
    // every frame holds the page's main thread, and a frame per status tick starved this journey's clicks on slow hosts.
    const glassFrames = (): Promise<number> => page.locator('#main > .glass-layer').evaluate(node => Number((node as HTMLElement).dataset['glassFrames'] ?? 0));
    if (await page.locator('#main').getAttribute('data-glass') === 'webgl') {
      let resting = await glassFrames();
      for (let attempt = 0; attempt < 40; attempt++) { await delay(250); const now = await glassFrames(); if (now === resting) break; resting = now; }
      const remaining = page.getByText(/^Estimated remaining: [0-9.]+ seconds$/), shown = await remaining.textContent();
      await page.waitForFunction(text => [...document.querySelectorAll('p, span, div')].some(node => /^Estimated remaining: [0-9.]+ seconds$/.test(node.textContent ?? '') && node.textContent !== text), shown);
      await delay(1500);
      assert.equal(await glassFrames(), resting, 'playback status ticks draw no glass frame');
    }
    const afterStart = world.pixooState().sent; assert.ok(afterStart > 0);
    await page.getByRole('button', {name: 'Pause playlist', exact: true}).click();
    await waitState('paused'); assert.equal(world.pixooState().sent, afterStart);
    await advanced.getByRole('button', {name: 'Resume', exact: true}).click();
    await waitState('playing');
    await advanced.getByRole('button', {name: 'Next', exact: true}).click();
    let second = await waitState('playing');
    for (let attempt = 0; second.state.itemId === started.state.itemId && attempt < 100; attempt++) { await delay(20); second = await readPlayer(); }
    assert.notEqual(second.state.itemId, started.state.itemId);
    await advanced.getByRole('button', {name: 'Previous', exact: true}).click();
    let previous = await waitState('playing');
    for (let attempt = 0; previous.state.itemId !== started.state.itemId && attempt < 100; attempt++) { await delay(20); previous = await readPlayer(); }
    assert.equal(previous.state.itemId, started.state.itemId); assert.equal(sent.length, setupRequests + 5);
    await setupCommand({change: {operation: 'rename', playlistId: saved.id, revision: saved.playlistRevision, name: 'Saved player changes'}});
    for (let attempt = 0; (await world.pixooPlaylists())[0]?.name !== 'Saved player changes' && attempt < 100; attempt++) await delay(20);
    assert.equal((await readPlayer()).session?.playlist.name, 'Synthetic player', 'the session retains its frozen saved snapshot');
    await page.getByText('Saved changes are waiting for the next session. Restart with changes applies them now.', {exact: true}).waitFor();
    // Restart while already playing keeps the coarse display fields unchanged. Detailed frozen metadata must still refresh.
    await advanced.getByRole('button', {name: 'Restart with changes', exact: true}).click();
    let liveRestart = await waitState('playing');
    for (let attempt = 0; liveRestart.session?.id === started.session.id && attempt < 100; attempt++) { await delay(20); liveRestart = await readPlayer(); }
    assert.ok(liveRestart.session); assert.notEqual(liveRestart.session.id, started.session.id);
    assert.equal(liveRestart.session.playlist.name, 'Saved player changes');
    await page.getByRole('heading', {name: 'Saved player changes', exact: true, level: 3}).waitFor();
    await page.getByText(`Session revision ${saved.playlistRevision + 1} · Saved revision ${saved.playlistRevision + 1}`, {exact: true}).waitFor();
    // Stop and Clear return the display to its status dashboard (ADR 0014). That paint triggers another
    // player read, which temporarily disables the controls. Let the browser see it before acting again.
    const returnToStatus = async (name: 'Stop' | 'Clear session'): Promise<Reading> => {
      const before = world.pixooState().sent;
      await Promise.all([
        page.waitForRequest(request => new URL(request.url()).pathname === '/modules/pixoo/content/player'
          && world.pixooState().sent > before),
        advanced.getByRole('button', {name, exact: true}).click(),
      ]);
      await advanced.getByText('Current', {exact: true}).waitFor();
      return waitState('idle');
    };
    const stopped = await returnToStatus('Stop'); assert.equal(stopped.state.intent, 'stopped'); assert.ok(stopped.session);
    const afterStop = world.pixooState().sent;
    await page.reload(); await feed(page, 'connected');
    await page.getByText('Advanced player', {exact: true}).click();
    await page.getByRole('heading', {name: 'Player', exact: true, level: 2}).waitFor();
    assert.equal(sent.length, setupRequests + 8, 'reload never resends'); assert.equal(world.pixooState().sent, afterStop);
    await advanced.getByRole('button', {name: 'Restart with changes', exact: true}).click();
    const restarted = await waitState('playing'); assert.ok(restarted.session);
    assert.notEqual(restarted.session.id, started.session.id);
    assert.equal(restarted.session.playlist.name, 'Saved player changes'); assert.equal(restarted.session.playlist.revision, saved.playlistRevision + 1);
    await advanced.getByText(/^Estimated remaining: [0-9.]+ seconds$/).waitFor();
    await advanced.getByRole('img', {name: 'Effective preview', exact: true}).waitFor();
    const cleared = await returnToStatus('Clear session'); assert.equal(cleared.session, null);
    await page.getByText('No active session.', {exact: true}).waitFor();
    // The Pixoo takes the Hub's modes as its own (ADR 0014); the native setting is still sent directly.
    await page.getByRole('combobox', {name: 'Display mode', exact: true}).selectOption('work');
    const beforeMode = requestCount();
    await page.getByRole('button', {name: 'Set display mode', exact: true}).click();
    await page.getByText('work', {exact: true}).waitFor();
    assert.equal(sent.length, beforeMode + 1);
    await page.getByRole('combobox', {name: 'Display mode', exact: true}).selectOption('free');
    await page.getByRole('button', {name: 'Set display mode', exact: true}).click();
    await page.getByText('free', {exact: true}).waitFor();
    assert.equal(sent.length, beforeMode + 2);
    await advanced.getByRole('status').filter({hasText: 'Completed: succeeded.'}).waitFor();
    await page.route('**/api/v2/authority?scope=control', route => route.fulfill({status: 403, contentType: 'application/json', body: '{"error":{"code":"forbidden","retryable":false}}'}));
    await page.reload(); await feed(page, 'connected');
    await page.getByText('Advanced player', {exact: true}).click(); await advanced.getByText('Read-only access.', {exact: true}).waitFor();
    assert.equal(await play.count(), 0);
    const readerRequests = sent.length; await readPlayer(); assert.equal(sent.length, readerRequests);
    assert.equal(sent.length, 14); assert.deepEqual(errors, []);
    process.stdout.write(`${JSON.stringify({passed: true, journey: 'pixoo-player-controls', requests: sent.length, simulatedWrites: world.pixooState().sent,
      frozenSession: true, restartWithChanges: true, noReplay: true, readOnlyControls: true})}\n`);
  } finally {await context.close();}
} finally {try {await browser?.close();} finally {await world.close();}}
