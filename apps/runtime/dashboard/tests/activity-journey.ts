import assert from 'node:assert/strict';
import {join} from 'node:path';
import type {Browser} from 'playwright';
import {changes, feed, holdDashboardStream, startWorld} from './harness.ts';
import {openJourneyContext} from './browser-context.ts';

export async function activityJourney(browser: Browser): Promise<void> {
  const world = await startWorld({companions: true, activity: true});
  try {
    await world.selectActivityZones();
    for (const width of [1280, 390]) {
      const context = await openJourneyContext(browser, {viewport: {width, height: 900}, reducedMotion: 'reduce'});
      try {
        const page = await context.newPage(); page.setDefaultTimeout(8000);
        const writes = changes(page);
        const button = (name: string) => page.getByRole('button', {name, exact: true});
        const shot = async (name: string) => {
          await page.evaluate(() => window.scrollTo({top: 0, behavior: 'instant'}));
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
          if (process.env.DASHBOARD_RECEIPTS !== undefined) await page.screenshot({path: join(process.env.DASHBOARD_RECEIPTS, 'activity-' + name + '-' + String(width) + '.png'), fullPage: true});
        };
        await page.goto(world.url + '/#/companions'); await feed(page, 'connected');
        await page.getByRole('link', {name: 'Open Activity', exact: true}).click();
        await button('Start timer').waitFor();
        await page.getByRole('combobox', {name: 'Place', exact: true}).selectOption('work');
        await page.getByRole('combobox', {name: 'Posture', exact: true}).selectOption('sitting');
        await page.getByRole('combobox', {name: 'Person', exact: true}).selectOption('confirmed-owner');
        await shot('start');
        await button('Start timer').click();
        await button('Cancel').click();
        assert.deepEqual(writes, []);
        assert.equal(await page.getByRole('combobox', {name: 'Posture', exact: true}).inputValue(), 'unknown');
        await page.getByRole('combobox', {name: 'Place', exact: true}).selectOption('work');
        await page.getByRole('combobox', {name: 'Posture', exact: true}).selectOption('sitting');
        await page.getByRole('combobox', {name: 'Person', exact: true}).selectOption('confirmed-owner');
        await button('Start timer').click();
        await page.locator('.activity-timer').filter({hasText: /^[1-9]\d*s$/}).waitFor();
        await button('Stop timer').click();
        await page.getByText('No sensor coverage', {exact: true}).waitFor();
        await shot('review');
        await button('Save observation').click();
        await page.getByText('Observation saved.', {exact: true}).waitFor();
        const sitting = page.getByRole('region', {name: 'Sitting by place'});
        await button('Show totals').click();
        const desk = sitting.locator('div').filter({has: page.getByText('Desk', {exact: true})});
        await desk.getByText(/Marked as me · (?:<1|[1-9])/).waitFor();
        assert.equal(await sitting.getByText('Unconfirmed', {exact: true}).count(), 2);
        await shot('sitting');
        await button('Edit').click();
        await page.getByRole('combobox', {name: 'Posture', exact: true}).selectOption('standing');
        await button('Review').click();
        await button('Save changes').click();
        await page.getByText('Changes saved.', {exact: true}).waitFor();
        assert.equal(await sitting.count(), 0);
        await button('Show totals').click();
        await desk.getByText('Unconfirmed', {exact: true}).waitFor();
        await shot('saved');
        const download = page.waitForEvent('download');
        await button('Export').click();
        const file = await download;
        assert.equal(file.suggestedFilename(), 'activity.json');
        await file.delete();
        await button('Delete').click();
        await button('Confirm deletion').click();
        await page.getByText('Observation removed.', {exact: true}).waitFor();
        assert.equal(writes.length, 3);

        // A gap cancels the timer. Reconnecting cannot fill the missing end or send a draft.
        await button('Start timer').click(); await button('Stop timer').waitFor();
        const resume = await holdDashboardStream(page);
        world.dropDashboardStreams();
        await page.getByText(/Timer interrupted/).waitFor();
        resume(); await feed(page, 'connected');
        assert.equal(await page.getByLabel('End time').inputValue(), '');
        await button('Cancel').click();
        assert.equal(writes.length, 3);
        await button('Add past visit').click();
        const option = (name: string) => page.getByRole('combobox', {name, exact: true});
        await option('Place').selectOption('counter');
        await option('Activity').selectOption('cooking');
        await option('Person').selectOption('confirmed-owner');
        await option('Posture').selectOption('standing');
        await option('Use for').selectOption('evaluation');
        await page.getByLabel('Start time').fill('2026-01-02T16:00');
        await page.getByLabel('End time').fill('2026-01-02T15:50');
        await button('Review').click();
        await page.getByText(/Enter valid, unambiguous/).waitFor();
        await page.getByLabel('End time').fill('2026-01-02T16:10');
        await page.getByLabel('Timing uncertainty').fill('1.001');
        await button('Review').click();
        await page.getByText('10m 0s', {exact: true}).waitFor();
        await world.selectActivityZones();
        await button('Refresh').click();
        await button('Use current map').click();
        await option('Place').selectOption('counter');
        assert.equal(await option('Activity').inputValue(), 'cooking');
        assert.equal(await page.getByLabel('Start time').inputValue(), '2026-01-02T16:00');
        assert.equal(await page.getByLabel('Timing uncertainty').inputValue(), '1.001');
        assert.equal(await button('Save observation').count(), 0);
        await page.getByLabel('Timing uncertainty').fill('30');
        await button('Review').click();
        await page.getByText('10m 0s', {exact: true}).waitFor();
        await page.getByLabel('End time').fill('2026-01-02T16:11');
        assert.equal(await button('Save observation').count(), 0);
        await button('Review').click();
        await page.getByText('11m 0s', {exact: true}).waitFor();

        // Deliver the upload but discard the reply. A current operation and label copy settle it.
        const upload = (url: URL) => url.pathname === '/api/v2/modules/companions/upload' && url.searchParams.get('target') === 'activity';
        await page.route(upload, async route => {
          const response = await route.fetch();
          assert.equal(response.status(), 200);
          await route.abort();
        }, {times: 1});
        await button('Save observation').click();
        await page.getByText('Observation saved.', {exact: true}).waitFor();
        assert.equal(writes.length, 4);
        await page.reload(); await feed(page, 'connected');
        await page.getByText('Cooking · Standing · Me', {exact: true}).waitFor();
        await page.getByText('Approximate · ±30s', {exact: true}).waitFor();
        await button('Edit').click();
        assert.equal(await option('Use for').isDisabled(), true);
        assert.equal(await option('Use for').inputValue(), 'evaluation');
        await option('Activity').selectOption('waiting');
        await button('Cancel').click();
        assert.equal(writes.length, 4);
        await shot('past');
        await button('Delete').click();
        await button('Add past visit').click();
        assert.equal(await button('Confirm deletion').count(), 0);
        await button('Cancel').click();
        await button('Delete').click();
        await button('Confirm deletion').waitFor();
        const other = await context.newPage();
        try {
          other.setDefaultTimeout(8000);
          await other.goto(page.url()); await feed(other, 'connected');
          const edit = (name: string) => other.getByRole('button', {name, exact: true});
          await edit('Edit').click();
          await other.getByRole('combobox', {name: 'Activity', exact: true}).selectOption('cleaning');
          await edit('Review').click(); await edit('Save changes').click();
          await other.getByText('Changes saved.', {exact: true}).waitFor();
          await page.getByText('Cleaning · Standing · Me', {exact: true}).waitFor();
          assert.equal(await button('Confirm deletion').count(), 0, 'a replacement must cancel the earlier deletion');
          assert.equal(writes.length, 4);
        } finally {await other.close();}
        await page.route('**/api/v2/authority?scope=control', route => route.fulfill({status: 403,
          contentType: 'application/json', body: '{"error":{"code":"forbidden","retryable":false}}'}));
        await page.reload(); await feed(page, 'connected');
        await page.getByText('Read-only access. An operator can record observations.', {exact: true}).waitFor();
        await button('Export').waitFor();
        for (const name of ['Edit', 'Delete', 'Start timer', 'Add past visit']) assert.equal(await button(name).count(), 0);
        assert.equal(writes.length, 4);
        await page.unroute('**/api/v2/authority?scope=control');
        await page.reload(); await feed(page, 'connected');
        await world.selectActivityZones();
        await page.reload(); await feed(page, 'connected');
        await page.getByText(/Earlier map/).waitFor();
        assert.equal(await button('Edit').isEnabled(), true, 'a saved observation can be corrected after a map change');
        await button('Edit').click();
        assert.equal(await option('Activity').inputValue(), 'cleaning');
        assert.equal(await button('Review').isDisabled(), true);
        await button('Use current map').click();
        assert.equal(await option('Place').inputValue(), '');
        assert.equal(await button('Review').isDisabled(), true);
        await option('Place').selectOption('counter');
        await option('Posture').selectOption('sitting');
        await button('Review').click(); await button('Save changes').click();
        await page.getByText('Changes saved.', {exact: true}).waitFor();
        await page.getByText('Cleaning · Sitting · Me', {exact: true}).waitFor();
        assert.equal(await page.locator('.activity-entry').count(), 1);
        await button('Delete').click(); await button('Confirm deletion').click();
        await page.getByText('Observation removed.', {exact: true}).waitFor();
        assert.equal(writes.length, 6);
        await button('Add past visit').click();
        await option('Place').selectOption('counter');
        await option('Activity').selectOption('cooking-wait');
        await option('Person').selectOption('confirmed-owner');
        await option('Use for').selectOption('calibration');
        await page.getByLabel('Start time').fill('2026-01-02T16:00');
        await page.getByLabel('End time').fill('2026-01-02T16:35');
        await button('Review').click();
        await button('Save observation').click();
        await page.getByText('Observation saved.', {exact: true}).waitFor();
        await page.getByText(/Waiting for food to cook ·/).waitFor();
        await button('Edit').click();
        assert.equal(await option('Activity').inputValue(), 'cooking-wait');
        await button('Cancel').click();
        await page.getByLabel('Activity date').fill('2026-01-02');
        await button('Show totals').click();
        const daily = page.getByRole('region', {name: 'Daily activity'});
        const total = (name: string) => daily.locator('.activity-totals > div').filter({has: page.getByText(name, {exact: true})}).locator('dd');
        assert.equal(await total('Kitchen presence').innerText(), '35m 0s');
        assert.equal(await total('Hands-on cooking').innerText(), '0s');
        assert.equal(await total('Cooking including waits').innerText(), '35m 0s');
        assert.equal(await total('Estimated pacing').innerText(), 'Unknown');
        await daily.getByText(/Pacing coverage · 0s/).waitFor();
        assert.equal(writes.length, 7);
        await shot('measures');
        await button('Delete').click(); await button('Confirm deletion').click();
        await page.getByText('Observation removed.', {exact: true}).waitFor();
        assert.equal(await daily.getByText('35m 0s', {exact: true}).count(), 0);
        assert.equal(writes.length, 8);
        if (width === 390) {
          const activityUrl = page.url();
          await page.goto('about:blank');
          await world.addActivityPage();
          await page.goto(activityUrl); await feed(page, 'connected');
          for (const control of ['Older', 'Latest']) {
            await button(control).waitFor();
            await button('Start timer').click(); await button('Stop timer').waitFor();
            assert.equal(await button(control).isDisabled(), true, 'paging cannot interrupt a timer');
            await page.locator('.activity-timer').filter({hasText: /^[1-9]\d*s$/}).waitFor();
            await button('Stop timer').click(); await button('Save observation').waitFor();
            await button('Cancel').click(); await button(control).click();
          }
          await button('Older').waitFor();
          assert.equal(writes.length, 8);
        }
      } finally {await context.close();}
    }
  } finally {await world.close();}
}
