// Only the admission worker opens the existing file here. The parent retains
// the core lease until this thread exits and its connection is closed.
import {parentPort, workerData} from 'node:worker_threads';
import {fullDisk} from '@jimmie-potts/sdk';
import {openModuleDatabase} from '../state.js';
import {indexHistory} from './history-indexes.js';

if (typeof workerData !== 'string') throw new TypeError('missing state directory');
// Worker exceptions lose SQLite's numeric result code when cloned.
try {
  migrate(workerData);
} catch (error) {
  if (!fullDisk(error)) throw error;
  parentPort?.postMessage('capacity');
}

function migrate(root: string): void {
  const db = openModuleDatabase(root, 'core');
  try {
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'core_history'").get()) {
      // A separate, short-lived connection keeps sort scratch off the Mac's 256 MiB tmpfs.
      db.exec('PRAGMA temp_store = MEMORY; BEGIN IMMEDIATE');
      try {
        indexHistory(db);
        db.exec('COMMIT');
      } catch (error) {
        if (db.isTransaction) db.exec('ROLLBACK');
        throw error;
      }
    }
  } finally {
    db.close();
  }
}
