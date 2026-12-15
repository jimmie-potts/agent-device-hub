import assert from 'node:assert/strict';
import {join} from 'node:path';
import {expect} from 'playwright/test';
import {OpenAiImages} from '../../../../modules/art/dist/src/openai.js';
import {browserArtifactDirectory} from './browser-artifacts.ts';
import {runJourney, viewport} from './journey-runner.ts';
import {changes, feed} from './harness.ts';

/** A refused browser draw can still leave two real, locally rendered display GIFs in the catalog. */
export async function artPartialJourney(): Promise<void> {
  let calls = 0;
  const images = new OpenAiImages({key: 'synthetic', transport: () => {
    calls += 1;
    return Promise.resolve(new Response('{}', {status: 401}));
  }});
  await runJourney('artPartialJourney', {art: true, artImages: images}, async (run, world) => {
    const context = await run.newContext({viewport: viewport.tallDesktop});
    const page = await run.page(context, 'controls'), sent = changes(page);
    run.step('request all three compositions');
    await page.goto(`${world.url}/#/module/art/gallery`);await feed(page, 'connected');
    await page.getByRole('button', {name: 'Create art', exact: true}).click();
    const job = page.locator('[data-art-job]').first(), selected = page.getByRole('region', {name: 'Selected artwork'});
    const tile = page.locator('[data-gallery-art]');
    await expect(job).toContainText('Art request: partial');
    await expect(tile).toHaveCount(1);
    const artifacts = await browserArtifactDirectory();
    await expect(job).toContainText('Browser: failed (The image provider rejected the credentials)');
    for (const panel of ['Pixoo', 'Tidbyt']) await expect(job).toContainText(`${panel}: succeeded locally`);
    for (const region of [tile, selected]) {
      await expect(region.getByRole('img', {name: /Pixoo preview .*rendered locally/})).toBeVisible();
      await expect(region.locator('.art-image')).toHaveAttribute('data-art-image-state', 'preview');
      await expect(region).toContainText('No browser image was saved.');
    }
    await page.screenshot({path: join(artifacts, 'partial.png'), fullPage: true});
    await expect(selected.getByRole('button', {name: 'Show now', exact: true})).toBeDisabled();
    run.step('revisit the saved display preview');
    await page.getByRole('button', {name: 'Refresh gallery', exact: true}).click();
    await tile.getByRole('button', {name: /Open artwork from/}).click();
    await expect(selected.getByRole('img')).toBeVisible();
    await page.reload();await feed(page, 'connected');
    await expect(selected.getByRole('img', {name: /Pixoo preview/})).toBeVisible();
    run.step('keep display previews off Home');
    await page.goto(`${world.url}/#/`);await feed(page, 'connected');
    await expect(page.locator('[data-art-backdrop]')).toHaveAttribute('data-art-backdrop', 'none');
    run.step('reject broken preview bytes');
    await page.route('**/modules/art/content/rendition.*', route => route.fulfill({contentType: 'image/gif', body: 'broken'}));
    await page.goto(`${world.url}/#/module/art/gallery`);await feed(page, 'connected');
    await expect(tile.locator('.art-image')).toHaveAttribute('data-art-image-state', 'unavailable');
    await expect(selected.locator('.art-image')).toHaveAttribute('data-art-image-state', 'unavailable');
    await expect(selected.getByRole('img')).toHaveCount(0);
    assert.equal(calls, 3);
    assert.deepEqual(sent, ['/api/v2/commands/art-request']);
  });
}
