import {destinationLink, directoryLink} from './navigation-helpers.ts';
// Synthetic integration proof: the runtime owns metadata and real module queues control only in-memory lamps.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {openJourneyContext} from './browser-context.ts';
import {changes, feed, startWorld, holdDashboardStream} from './harness.ts';
import {cardOptions} from './home-editor.ts';
import {dialJourney} from './light-dial-journey.ts';
import {fuseJourney} from './fuse-journey.ts';
const world = await startWorld({lighting: true, nanoleaf: true});
const browser = await chromium.launch({headless: true});
try {
  const context = await openJourneyContext(browser, {viewport: {width: 1440, height: 1000}});
  const page = await context.newPage(); page.setDefaultTimeout(15_000);
  const errors: string[] = []; context.on('weberror', error => { errors.push(error.error().message); });
  const sent = changes(page);
  await page.goto(world.url); await feed(page, 'connected');
  const lights = page.getByRole('region', {name: 'Home', exact: true});
  const a = lights.locator('[data-light-card="lamp-a"]');
  await a.getByRole('button', {name: 'Off', exact: true}).waitFor();
  await page.waitForFunction(() => document.querySelector<HTMLButtonElement>('[data-light-card="lamp-a"] .light-power button')?.disabled === false);
  assert.equal(sent.length, 0);
  const art = a.locator('[data-light-artwork]'); const image = await art.elementHandle(); const cardHeight = await a.evaluate(node => (node as HTMLElement).offsetHeight);
  const box = await art.evaluate(node => ({top: (node as HTMLElement).offsetTop, height: (node as HTMLElement).offsetHeight}));
  for (const name of ['Color', 'Scenes', 'Timer', 'Power']) await a.getByRole('tab', {name, exact: true}).click();
  assert.equal(await art.evaluate((node, previous) => node === previous, image), true, 'tabs retain the actual artwork node');
  assert.deepEqual(await art.evaluate(node => ({top: (node as HTMLElement).offsetTop, height: (node as HTMLElement).offsetHeight})), box, 'tabs keep artwork stationary');
  await a.getByRole('tab', {name: 'Power', exact: true}).focus(); await page.keyboard.press('ArrowRight');
  assert.equal(await a.getByRole('tab', {name: 'Color', exact: true}).getAttribute('aria-selected'), 'true');
  await page.keyboard.press('End'); assert.equal(await a.getByRole('tab', {name: 'Timer', exact: true}).getAttribute('aria-selected'), 'true');
  assert.equal(await a.evaluate(node => (node as HTMLElement).offsetHeight), cardHeight, 'control faces keep a stable card height');
  assert.equal(sent.length, 0, 'tab clicks and keys send nothing');
  await a.evaluate(node => { node.scrollIntoView({block: 'start'}); });
  // On Home the handle groups by pointer drag (#1933, fuse-journey.ts covers it in full).
  const grip = await a.locator('[data-fuse-handle]').boundingBox(), onto = await lights.locator('[data-light-card="lamp-b"]').boundingBox(); assert.ok(grip !== null && onto !== null);
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2); await page.mouse.down();
  await page.mouse.move(onto.x + 100, onto.y + 60, {steps: 8}); await page.mouse.up();
  // A group is a light card until the core gives it the Wide group panel once Home has a saved layout.
  const group = lights.locator('.light-card, .group-panel').filter({has: page.getByRole('heading', {name: 'Light group', exact: true})});
  await group.waitFor();
  assert.equal(await a.count(), 0, 'group replaces individual controls');
  assert.equal(sent.filter(value => !value.includes('lighting-layout-set')).length, 0, 'group save sends only metadata');
  // Edit Home replaces the old Home-only Arrange checklist; group metadata remains retained.
  await page.getByRole('button', {name: 'Edit Home', exact: true}).click();
  await cardOptions(page, 'Light group');await page.getByRole('button', {name: 'Remove Light group', exact: true}).click();
  await page.getByRole('button', {name: 'Add card', exact: true}).click();
  await page.getByRole('button', {name: 'Lights', exact: true}).click();
  await page.getByRole('button', {name: 'Add lamp-a', exact: true}).click();
  await page.getByRole('button', {name: 'Add lamp-b', exact: true}).click();
  await page.getByRole('button', {name: 'Close', exact: true}).click();
  await page.getByRole('button', {name: 'Done', exact: true}).click();
  await page.getByRole('button', {name: 'Edit Home', exact: true}).waitFor();
  await a.getByLabel('Options for lamp-a', {exact: true}).click();
  await a.getByLabel('Group lamp-a with', {exact: true}).selectOption('light:device:lamp-b');
  await group.waitFor();
  assert.equal(await a.count(), 0, 'regrouping previously hidden members succeeds');
  await group.getByLabel('Options for Light group', {exact: true}).click();
  await group.getByLabel('Group Light group with', {exact: true}).selectOption('light:device:lamp-c');
  // The regrouped card is the Wide group panel: All on or All off sends each member its own guarded command.
  await group.getByText('3 lights', {exact: true}).waitFor();
  const groupId = await group.getAttribute('data-group-panel'); assert.ok(groupId !== null && groupId !== '');
  await page.waitForFunction(id => Array.from(document.querySelectorAll<HTMLButtonElement>(`[data-group-panel="${id}"] .group-member`)).every(button => !button.disabled), groupId);
  const before = sent.length;
  world.holdDeviceWrites(true);
  await group.getByRole('button', {name: 'All off', exact: true}).click();
  await group.locator('.group-panel-result p').first().waitFor();
  assert.equal(sent.length - before, 3, 'one guarded request per group member');
  assert.equal(await group.getByRole('button', {name: 'lamp-a power', exact: true}).isDisabled(), true);
  world.holdDeviceWrites(false);
  await page.waitForFunction(() => !Array.from(document.querySelectorAll('.group-panel-result')).some(node => /Waiting/.test(node.textContent ?? '')));
  assert.ok(['192.0.2.42', '192.0.2.43', '192.0.2.44'].every(address => world.lifxState().bulbs[address]?.power === false), 'all three actual simulated bulbs applied the group command');
  assert.equal(world.lifxState().packets.some(packet => packet.address === '192.0.2.41'), false, 'the unqualified Beam receives no packet');
  await (await directoryLink(page, 'Lighting', 'LIFX overview')).click();
  const brand = page.getByRole('region', {name: 'LIFX lights', exact: true});
  assert.equal(await brand.locator('.light-card').count(), 4, 'brand layout remains independent');
  const beam = brand.locator('[data-light-card="beam"]');
  assert.equal(await beam.getByRole('button', {name: 'On', exact: true}).isDisabled(), true, 'Beam remains unsupported');
  // Lose an actual committed layout reply while the SDK stream is unavailable, then reconcile by reading.
  const faultContext = await openJourneyContext(browser);
  try {
    const faultPage = await faultContext.newPage(); faultPage.setDefaultTimeout(15_000);
    const layoutSends = changes(faultPage); let forwarded = 0;
    await faultPage.goto(`${world.url}/#/rooms`); await feed(faultPage, 'connected');
    await faultPage.getByText('Manage rooms', {exact: true}).click();
    await faultPage.getByLabel('New room name', {exact: true}).fill('Reading room');
    const releaseFaultStream = await holdDashboardStream(faultPage);
    await faultPage.route('**/api/v2/commands/lighting-layout-set', async route => {
      world.dropDashboardStreams();
      const response = await route.fetch(); forwarded += 1; assert.equal(response.status(), 200); await response.dispose();
      await route.abort();
    });
    await faultPage.getByRole('button', {name: 'Create room', exact: true}).click();
    await faultPage.getByRole('status').filter({hasText: /Layout: Uncertain result/}).waitFor();
    assert.equal(await faultPage.getByRole('button', {name: 'Create room', exact: true}).isDisabled(), true);
    await faultPage.getByText('Manage rooms', {exact: true}).click();
    await faultPage.getByRole('button', {name: 'Refresh records', exact: true}).click();
    assert.equal(layoutSends.filter(url => url.includes('/commands/')).length, 1, 'refresh never repeats an uncertain layout save');
    releaseFaultStream(); await feed(faultPage, 'connected');
    await faultPage.getByRole('heading', {name: 'Reading room', exact: true}).waitFor();
    await faultPage.reload(); await feed(faultPage, 'connected');
    await faultPage.getByRole('heading', {name: 'Reading room', exact: true}).waitFor();
    assert.equal(forwarded, 1); assert.equal(layoutSends.filter(url => url.includes('/commands/')).length, 1, 'committed layout survives reload without replay');
  } finally { await faultContext.close(); }
  await (await destinationLink(page, 'Rooms')).click();
  const rooms = page.getByRole('region', {name: 'Rooms', exact: true});
  await rooms.getByText('Manage rooms', {exact: true}).click();
  await rooms.getByLabel('New room name', {exact: true}).fill('Studio');
  await rooms.getByRole('button', {name: 'Create room', exact: true}).click();
  const studio = rooms.locator('.light-card').filter({has: page.getByRole('heading', {name: 'Studio', exact: true})});
  await studio.getByText('0 lights · room', {exact: false}).waitFor();
  const assign = rooms.getByLabel('Assign lamp-a to room', {exact: true});
  await assign.selectOption({label: 'Studio'});
  await studio.getByText('1 lights · room', {exact: false}).waitFor();
  await rooms.getByText('Manage rooms', {exact: true}).click();
  await studio.getByLabel('Options for Studio', {exact: true}).click();
  await studio.getByRole('button', {name: 'Add to Home', exact: true}).click();
  await studio.getByRole('button', {name: 'Remove from Home', exact: true}).waitFor();
  const context2 = await openJourneyContext(browser);
  try {
    const other = await context2.newPage(); await other.goto(`${world.url}/#/rooms`); await feed(other, 'connected');
    await other.getByRole('heading', {name: 'Studio', exact: true}).waitFor();
    await other.locator('.light-card').filter({has: other.getByRole('heading', {name: 'Studio', exact: true})}).getByText('1 lights · room', {exact: false}).waitFor();
  } finally { await context2.close(); }
  await page.reload(); await feed(page, 'connected'); await studio.getByText('1 lights · room', {exact: false}).waitFor();
  await world.restart(); await page.reload(); await feed(page, 'connected'); await studio.getByText('1 lights · room', {exact: false}).waitFor();
  await (await destinationLink(page, /^Home/)).click();
  await lights.getByRole('heading', {name: 'Studio', exact: true}).waitFor();
  const restored = lights.locator(`[data-group-panel="${groupId}"]`); await restored.waitFor();
  await restored.getByRole('button', {name: 'Ungroup', exact: true}).click();
  // Ungrouping gives each light a Small square; lamp-a takes Tall again for its full controls.
  await a.waitFor(); await page.locator('[data-home-card="light:device:lamp-a"]').getByRole('switch', {name: 'lamp-a power', exact: true}).waitFor();
  assert.equal(await page.evaluate(async () => {
    const record = (await (await fetch('/api/v2/snapshot?families=home-layout&owner=bunny/core')).json() as {records: {'home-layout': {revision: number; layouts: {desktop: {widget: string; size: string; shape?: string}[]; phone: {widget: string; size: string; shape?: string}[]}}[]}}).records['home-layout'][0];
    if (record === undefined) return 0;
    for (const entry of [...record.layouts.desktop, ...record.layouts.phone]) if (entry.widget === 'light:device:lamp-a') {entry.shape = 'tall'; entry.size = 'small';}
    return (await fetch('/api/v2/commands/home-layout-set', {method: 'POST', headers: {'content-type': 'application/json', 'bunny-request': '1'},
      body: JSON.stringify({target: 'home', requestId: crypto.randomUUID(), data: {expectedRevision: record.revision, layouts: record.layouts}})})).status;
  }), 200);
  await a.getByRole('tab', {name: 'Color', exact: true}).click();
  await a.getByLabel('Hue', {exact: true}).fill('120'); await a.getByLabel('Saturation', {exact: true}).fill('70');
  await a.getByRole('button', {name: 'Apply color', exact: true}).click();
  await page.waitForFunction(() => !Array.from(document.querySelectorAll('[data-light-card="lamp-a"] .light-attention')).some(node => /Waiting/.test(node.textContent ?? '')));
  assert.ok(sent.some(value => value.endsWith('/lifx-color-set')));
  await a.getByRole('tab', {name: 'Power', exact: true}).click();
  await page.waitForFunction(() => document.querySelector<HTMLButtonElement>('[data-light-card="lamp-a"] .light-power button')?.disabled === false);
  const brightness = a.getByRole('slider', {name: 'Brightness · observed', exact: true});
  const beforeKeyboard = sent.length;
  const initialBrightness = Number(await brightness.inputValue());
  await brightness.focus(); await page.keyboard.down('ArrowLeft');
  assert.equal(Number(await brightness.inputValue()), initialBrightness - 1, 'keyboard changes the local draft');
  assert.equal(sent.length, beforeKeyboard, 'holding a slider key sends nothing');
  const brightnessRequest = page.waitForRequest(request => request.url().endsWith('/brightness-set'));
  await page.keyboard.up('ArrowLeft');
  const brightnessData = JSON.parse((await brightnessRequest).postData() ?? '{}') as {data: {percent: number}};
  assert.equal(brightnessData.data.percent, initialBrightness - 1);
  await page.waitForFunction(() => document.querySelector<HTMLButtonElement>('[data-light-card="lamp-a"] .light-power button')?.disabled === false);
  assert.equal(sent.length, beforeKeyboard + 1, 'key release sends exactly one brightness request');
  await a.getByRole('tab', {name: 'Color', exact: true}).click();
  const temperature = a.getByRole('slider', {name: 'Temperature', exact: true});
  await temperature.scrollIntoViewIfNeeded();
  const range = await temperature.boundingBox(); assert.ok(range);
  const beforePointer = sent.length;
  await page.mouse.move(range.x + range.width * 0.6, range.y + range.height / 2); await page.mouse.down();
  const draftTemperature = Number(await temperature.inputValue());
  assert.equal(sent.length, beforePointer, 'pointer adjustment stays local until release');
  assert.equal(await a.getByRole('slider', {name: 'Temperature', exact: true}).count(), 1, 'the name stays independent of its value');
  const temperatureRequest = page.waitForRequest(request => request.url().endsWith('/lifx-temperature-set'));
  await page.mouse.up();
  const temperatureData = JSON.parse((await temperatureRequest).postData() ?? '{}') as {data: {kelvin: number}};
  assert.equal(temperatureData.data.kelvin, draftTemperature);
  await a.getByRole('tab', {name: 'Power', exact: true}).click();
  await page.waitForFunction(() => document.querySelector<HTMLButtonElement>('[data-light-card="lamp-a"] .light-power button')?.disabled === false);
  assert.equal(sent.length, beforePointer + 1, 'pointer release sends exactly one temperature request');
  world.loseDeviceReply(); await a.getByRole('button', {name: 'On', exact: true}).click();
  await a.getByRole('status').filter({hasText: /Uncertain/}).waitFor(); const uncertainCount = sent.length;
  await page.reload(); await feed(page, 'connected'); await a.getByRole('status').filter({hasText: /Uncertain/}).waitFor();
  await (await directoryLink(page, 'Lighting', 'LIFX overview')).click();
  await brand.locator('[data-light-card="lamp-a"]').getByRole('status').filter({hasText: /Uncertain/}).waitFor();
  assert.equal(await brand.locator('[data-light-card="lamp-a"]').getByRole('button', {name: 'Off', exact: true}).isDisabled(), true);
  assert.equal(await brand.locator('[data-light-card="lamp-a"]').getByRole('slider', {name: /^Brightness · (observed|requested)$/}).isDisabled(), true, 'a locked slider keeps its name');
  assert.equal(sent.length, uncertainCount, 'reload and navigation preserve uncertainty without replay');
  await page.emulateMedia({reducedMotion: 'reduce'});
  await brand.locator('[data-light-card="lamp-b"]').getByRole('tab', {name: 'Timer', exact: true}).click();
  await page.setViewportSize({width: 390, height: 844});
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  if (process.env.DASHBOARD_RECEIPTS !== undefined) await page.screenshot({path: `${process.env.DASHBOARD_RECEIPTS}/lighting-phone.png`, fullPage: true});
  await page.route('**/api/v2/authority?scope=control', route => route.fulfill({status: 403, contentType: 'application/json', body: '{"error":{"code":"forbidden","retryable":false}}'}));
  const readOnlyCount = sent.length; await page.reload(); await feed(page, 'connected');
  assert.equal(await brand.locator('[data-light-card="lamp-b"]').getByRole('button', {name: 'On', exact: true}).isDisabled(), true);
  assert.equal(await brand.locator('[data-light-card="lamp-b"]').getByRole('slider', {name: /^Brightness · (observed|requested)$/}).isDisabled(), true, 'read-only sliders keep their names');
  await brand.getByText('Arrange', {exact: true}).click();
  assert.equal(await brand.getByRole('button', {name: 'Create room', exact: true}).isDisabled(), true);
  assert.equal(sent.length, readOnlyCount);
  await context.setOffline(true); world.dropDashboardStreams();
  await feed(page, 'reconnecting');
  assert.equal(await brand.locator('[data-light-card="lamp-b"]').getByRole('slider', {name: /^Brightness · (observed|requested)$/}).isDisabled(), true, 'stale sliders keep their names');
  assert.equal(sent.length, readOnlyCount, 'read-only and stale inspection send no command');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({journey: 'reusable-lighting', stationaryArtwork: true, keyboard: true, groupSends: 3, roomReloadSecondBrowserRestart: true, uncertainNoReplay: true, layoutLostReplyNoReplay: true, hiddenRegroup: true, physical: false}));
  await context.close();
} catch (error) { await browser.close(); throw error; } finally { await world.close(); }
// Keep the unqualified Beam above as a negative control. This section uses the qualified firmware.
const beamWorld = await startWorld({lighting: true, qualifiedBeam: true});
try {
  const context = await openJourneyContext(browser, {viewport: {width: 1440, height: 1000}});
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  await page.goto(beamWorld.url);
  await feed(page, 'connected');
  await (await directoryLink(page, 'Lighting', 'LIFX overview')).click();
  const card = page.getByRole('region', {name: 'LIFX lights', exact: true}).locator('[data-light-card="beam"]');
  await card.getByRole('tab', {name: 'Color', exact: true}).click();
  assert.ok(await card.getByLabel('Hue', {exact: true}).isEnabled());
  assert.ok(await card.getByLabel('Saturation', {exact: true}).isEnabled());
  const temperature = card.getByRole('slider', {name: 'Temperature', exact: true});
  assert.ok(await temperature.isEnabled());
  assert.equal(await temperature.getAttribute('min'), '1500');
  assert.equal(await temperature.getAttribute('max'), '9000');
  await card.getByRole('tab', {name: 'Power', exact: true}).click();
  assert.ok(await card.getByRole('button', {name: 'Off', exact: true}).isEnabled());
  const slider = card.getByRole('slider', {name: 'Brightness · observed', exact: true});
  const request = page.waitForResponse(response => response.url().endsWith('/brightness-set'));
  await slider.press('ArrowLeft');
  assert.ok((await request).ok());
  await page.waitForFunction(() => document.querySelector<HTMLButtonElement>('[data-light-card="beam"] .light-power button')?.disabled === false);
  const writes = beamWorld.lifxState().packets.filter(packet => [21, 102, 510].includes(packet.type));
  assert.deepEqual(writes, [{address: '192.0.2.41', type: 510}]);
  console.log(JSON.stringify({journey: 'qualified-beam', zoneWrites: writes.length, physical: false}));
  const writesAfterSetup = () => beamWorld.lifxState().packets.filter(packet => [21, 102, 510].includes(packet.type)).length;
  const baseline = writesAfterSetup();
  for (const [width, height] of [[1440, 1000], [390, 844]] as const) {
    await page.setViewportSize({width, height});
    await card.getByRole('button', {name: 'Patterns', exact: true}).click();
    const editor = page.getByRole('dialog', {name: 'Beam patterns'});
    const button = (name: string) => editor.getByRole('button', {name, exact: true});
    await editor.waitFor();
    assert.ok(await editor.evaluate(e => e.scrollWidth <= e.clientWidth + 1), 'editor fits its viewport');
    if (width === 390) {
      await editor.getByLabel('Saved patterns', {exact: true}).selectOption({label: 'Sunset 1440'});
      assert.equal(await editor.getByLabel('Pattern name').inputValue(), 'Sunset 1440');
      assert.equal(await button('Chase').getAttribute('aria-pressed'), 'true');
    }
    await button('Bands').click();
    const zone = button('Paint zone 4');
    const background = () => zone.evaluate(el => getComputedStyle(el).backgroundColor);
    const before = await background();
    await zone.click();
    assert.notEqual(await background(), before);
    await button('Undo').click();
    assert.equal(await background(), before);
    await button('Redo').click();
    await zone.scrollIntoViewIfNeeded();
    const first = await button('Paint zone 5').boundingBox();
    const last = await button('Paint zone 8').boundingBox();
    assert.ok(first && last);
    await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2);
    await page.mouse.down();
    await page.mouse.move(last.x + last.width / 2, last.y + last.height / 2, {steps: 3});
    await page.mouse.up();
    const middle = button('Paint zone 6');
    assert.equal(await middle.evaluate(el => getComputedStyle(el).backgroundColor), await background());
    await button('Undo').click();
    assert.notEqual(await middle.evaluate(el => getComputedStyle(el).backgroundColor), await background());
    await editor.getByLabel('From', {exact: true}).selectOption({value: '12'});
    await editor.getByLabel('To', {exact: true}).selectOption({value: '37'});
    await button('Fill range').click();
    assert.equal(await button('Paint zone 24').evaluate(el => getComputedStyle(el).backgroundColor), await background());
    await button('Chase').click();
    await button('Preview motion').click();
    await button('End preview').click();
    await editor.getByLabel('Pattern name').fill('Sunset ' + String(width));
    await button('Save copy').click();
    await editor.getByText('Pattern saved.').waitFor();
    await button('Close').click();
    await page.reload();
    await feed(page, 'connected');
    await card.getByRole('button', {name: 'Patterns', exact: true}).click();
    await editor.getByLabel('Saved patterns', {exact: true}).selectOption({label: 'Sunset ' + String(width)});
    assert.equal(await editor.getByLabel('From', {exact: true}).inputValue(), '12');
    assert.equal(await editor.getByLabel('To', {exact: true}).inputValue(), '37');
    assert.equal(await button('Chase').getAttribute('aria-pressed'), 'true');
    assert.equal(writesAfterSetup(), baseline, 'draft and library operations sent no device writes');
    if (width === 390) {
      await button('Apply').click();
      await editor.getByText('Static', {exact: true}).waitFor();
      assert.equal(writesAfterSetup(), baseline + 1);
      await button('Play').click();
      await editor.getByText('Playing', {exact: true}).waitFor();
      await button('Stop').click();
      await editor.getByText('Static', {exact: true}).waitFor();
      await button('Restore').click();
      await editor.getByText('Ready', {exact: true}).waitFor();
      const sent = beamWorld.lifxState().packets.filter(p => [21, 102, 510].includes(p.type)).slice(baseline);
      assert.ok(sent.length >= 3 && sent.every(p => p.type === 510 && p.address === '192.0.2.41'));
    }
    await button('Close').click();
  }
  console.log(JSON.stringify({journey: 'beam-patterns', desktop: true, phone: true, previewWrites: 0, physical: false}));
  await context.close();
} catch (error) { await browser.close(); throw error; } finally { await beamWorld.close(); }

// The ring dial on Home's Small square (#1931), on a fresh world so earlier holds and requests do not carry over.
const dialWorld = await startWorld({lighting: true, nanoleaf: true});
try {
  console.log(JSON.stringify({journey: 'light-dial', ...await dialJourney(browser, dialWorld), physical: false}));
} catch (error) { await browser.close(); throw error; } finally { await dialWorld.close(); }
// Fuse (#1933): grouping lights and plugs by the handle, on a fresh world with simulated Wemo plugs.
const fuseWorld = await startWorld({lighting: true, wemo: true});
try {
  console.log(JSON.stringify({journey: 'fuse', ...await fuseJourney(browser, fuseWorld), physical: false}));
} finally { await browser.close(); await fuseWorld.close(); }
