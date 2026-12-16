import {lstatSync} from 'node:fs';
import {join} from 'node:path';
import {Worker} from 'node:worker_threads';
import {fullDisk} from '@jimmie-potts/sdk';
import {freshModule} from '../state.js';
import {takeLock} from './lock.js';
import {assertRuntimeOwnership, type CoreOwnership} from '../runtime-ownership.js';

export type PendingHistory = {file: string; prepare: () => Promise<void>};

/** Before the module start deadlines, with the runtime's lag check already active.
 * An installed container retains its early owner. Standalone starts acquire the
 * same lease as CoreStore for the duration of this offline operation. */
export async function prepareHistoryIndexes(root: string, owner?: CoreOwnership): Promise<PendingHistory | undefined> {
  const file = join(root, 'modules', 'core.sqlite');
  if (await freshModule(root, 'core') || lstatSync(file, {throwIfNoEntry: false}) === undefined) return;
  if (owner !== undefined) assertRuntimeOwnership(owner);
  try {
    const lock = owner === undefined ? await takeLock(file, AbortSignal.timeout(3000)) : undefined;
    try {
      await migrate(root);
      return undefined;
    } finally {
      lock?.release();
    }
  } catch (error) {
    if (!fullDisk(error)) throw error;
    // Deliver this attempt to CoreStore.open once. Subsequent calls already
    // hold the store's lease and follow the core's normal capped backoff.
    let first = true;
    return {file, prepare: async () => {
      if (first) { first = false; throw error; }
      await migrate(root);
    }};
  }
}

async function migrate(root: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const worker = new Worker(new URL('./history-migration-worker.js', import.meta.url), {workerData: root});
    let failure: Error | undefined;
    worker.once('message', (message: unknown) => {
      if (message === 'capacity') failure = Object.assign(new Error('history storage full'), {code: 'ENOSPC'});
    });
    worker.once('error', (error: Error) => { failure = error; });
    worker.once('exit', code => {
      if (failure !== undefined || code !== 0) reject(failure ?? new Error('history migration failed'));
      else resolve();
    });
  });
}
