import assert from 'node:assert/strict';
import type {Locator, Page} from 'playwright';

// While the browser reads the file, the previous command's success can still be visible.
// Hold the new upload until its pending status replaces that receipt, then wait for its own result.
export async function importBeforeReload(page: Page, target: 'knowledge' | 'preferences', region: Locator, button: Locator, editing: Locator): Promise<void> {
  const upload = (url: URL): boolean => url.pathname === '/api/v2/modules/companions/upload' && url.searchParams.get('target') === target;
  let release!: () => void;
  const held = new Promise<void>(resolve => {release = resolve;});
  await page.route(upload, async route => {await held; await route.fallback();}, {times: 1});
  try {
    await Promise.all([
      page.waitForRequest(request => request.method() === 'POST' && upload(new URL(request.url()))),
      button.click(),
    ]);
    await region.getByText('Requested. Waiting for acceptance.', {exact: true}).waitFor();
    assert.equal(await editing.isDisabled(), true);
  } finally {release();}
  await region.getByText('Completed: succeeded.', {exact: false}).waitFor();
}
