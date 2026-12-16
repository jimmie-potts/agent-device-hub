import {lstatSync} from 'node:fs';
import {join} from 'node:path';
import {Worker} from 'node:worker_threads';
import {freshModule} from '../state.js';
import {takeLock} from './lock.js';
import {assertRuntimeOwnership, type CoreOwnership} from '../runtime-ownership.js';

/** Before the module start deadlines, with the runtime's lag check already active.
 * An installed container retains its early owner. Standalone starts acquire the
 * same lease as CoreStore for the duration of this offline operation. */
export async function prepareHistoryIndexes(root: string, owner?: CoreOwnership): Promise<void> {
  const file = join(root, 'modules', 'core.sqlite');
  if (await freshModule(root, 'core') || lstatSync(file, {throwIfNoEntry: false}) === undefined) return;
  if (owner !== undefined) assertRuntimeOwnership(owner);
  const lock = owner === undefined ? await takeLock(file, AbortSignal.timeout(3000)) : undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      const worker = new Worker(new URL('./history-migration-worker.js', import.meta.url), {workerData: root});
      let failure: Error | undefined;
      worker.once('error', (error: Error) => { failure = error; });
      worker.once('exit', code => {
        if (failure !== undefined || code !== 0) reject(failure ?? new Error('history migration failed'));
        else resolve();
      });
    });
  } finally {
    lock?.release();
  }
}
