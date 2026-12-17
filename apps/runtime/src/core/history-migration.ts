// Only a stopped maintenance process may run the sort. Runtime callers import
// the schema check in history-indexes, never this module.
import {lstatSync, statfsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {DatabaseSync} from 'node:sqlite';
import {checkStateDirectory, freshModule, openModuleDatabase} from '../state.js';
import {assertUnboundRuntimeOwnership, type RuntimeOwnership} from '../runtime-ownership.js';
import {takeLock} from './lock.js';
import {prepareReceipts, signalBatchCount} from './signal-receipts.js';
import {hasHistory, HistoryPreparationRequired, missingHistoryIndexes} from './history-indexes.js';

const MiB = 1024 ** 2;

function free(path: string): number {
  const {bavail, bsize} = statfsSync(path);
  return bavail * bsize;
}

// Allow for both index pages and their WAL. Free space is sampled after
// backup, with the current database, archive and any existing WAL still allocated.
// See the synthetic upper-width measurements in UPGRADE.md.
export function historyBudget(rows: number, signalBatches = 0) {
  return {
    diskBytes: 16 * MiB + (rows + signalBatches) * 2048,
    memoryBytes: 128 * MiB + rows * 384,
    scratchBytes: 8 * MiB,
    estimatedSortSeconds: Math.ceil(rows / 150_000),
  };
}

export class PreparationCapacity extends Error {
  constructor() {super('Insufficient disk, temporary space or memory for history preparation.');}
}

function prepare(db: DatabaseSync, folder: string, memoryBytes: number) {
  if (!hasHistory(db)) return {built: 0, history: false};
  const missing = missingHistoryIndexes(db);
  if (missing.length === 0) return {built: 0, history: true};
  const rows = Number(db.prepare('SELECT count(*) AS n FROM core_history').get()?.n);
  const budget = historyBudget(rows, missing.includes(prepareReceipts) ? signalBatchCount(db) : 0);
  // With SQLite temp_store=MEMORY, sort pages count against process memory.
  // Leave a separate reserve for the private temporary directory.
  if (!Number.isSafeInteger(rows) || !Number.isSafeInteger(budget.diskBytes)
    || free(folder) < budget.diskBytes || free(tmpdir()) < budget.scratchBytes
    || !Number.isFinite(memoryBytes) || memoryBytes < budget.memoryBytes) throw new PreparationCapacity();
  db.exec('PRAGMA temp_store = MEMORY; BEGIN IMMEDIATE');
  try {
    for (const sql of missing) db.exec(sql);
    if (missingHistoryIndexes(db).length !== 0) throw new HistoryPreparationRequired();
    db.exec('COMMIT');
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
  return {built: missing.length, history: true, rows, budget};
}

function validFiles(file: string): void {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const info = lstatSync(file + suffix, {throwIfNoEntry: false});
    if (info === undefined && suffix !== '') continue;
    if (info === undefined || !info.isFile() || info.nlink !== 1 || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0) {
      throw new HistoryPreparationRequired();
    }
  }
}

/** Container maintenance has already acquired and checked the stopped backup
 * under its early lease. Standalone callers acquire the same lock directly. */
export async function prepareHistoryIndexes(root: string, maintenance?: {owner: RuntimeOwnership; memoryBytes: number}) {
  const owner = maintenance?.owner;
  const memoryBytes = maintenance?.memoryBytes ?? process.availableMemory();
  const folder = join(root, 'modules'), file = join(folder, 'core.sqlite');
  if (await checkStateDirectory(root) !== root || await freshModule(root, 'core')) throw new HistoryPreparationRequired();
  const lock = owner === undefined ? await takeLock(file, AbortSignal.abort()) : undefined;
  try {
    if (owner !== undefined) await assertUnboundRuntimeOwnership(owner, root);
    if (lstatSync(join(root, '.restore-pending'), {throwIfNoEntry: false})) throw new HistoryPreparationRequired();
    validFiles(file);
    const identity = lstatSync(file);
    const db = openModuleDatabase(root, 'core');
    let result;
    try {result = prepare(db, folder, memoryBytes);} finally {db.close();}
    validFiles(file);
    const current = lstatSync(file);
    if (identity.dev !== current.dev || identity.ino !== current.ino) throw new HistoryPreparationRequired();
    const check = openModuleDatabase(root, 'core');
    try {
      if (hasHistory(check) !== result.history || result.history && missingHistoryIndexes(check).length !== 0) {
        throw new HistoryPreparationRequired();
      }
    } finally {check.close();}
    if (owner !== undefined) await assertUnboundRuntimeOwnership(owner, root);
    return result;
  } finally {lock?.release();}
}
