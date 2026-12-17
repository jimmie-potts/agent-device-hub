import type {DatabaseSync} from 'node:sqlite';
import {prepareReceipts, receiptTable, receiptTrigger} from './signal-receipts.js';

// Keep these expressions identical on both sides of the SQLite planner. Old rows whose
// record is malformed can still be indexed without decoding an unrelated page.
const sessionField = (path: string): string => `CASE WHEN json_valid(record) THEN json_extract(record, '${path}') END`;
export const sessionKeys = [
  {index: 'core_history_subject', key: 'subject'},
  {index: 'core_history_data_session', key: sessionField('$.data.session')},
  {index: 'core_history_session', key: sessionField('$.session')},
];

// Qualified keys are ASCII. A blob length also counts bytes after an embedded NUL.
export const sessionPredicate = (key: string): string => `length(CAST((${key}) AS BLOB)) <= 128`;

const definitions = [
  {index: 'core_history_time', expression: '(at_ms)'},
  {index: 'core_history_filter', expression: '(seq, at_ms, kind, source)'},
  ...sessionKeys.map(({index, key}) => ({index, expression: `(${key}) WHERE ${sessionPredicate(key)}`})),
].map(({index, expression}) => ({index, sql: `CREATE INDEX ${index} ON core_history${expression}`}));

export class HistoryPreparationRequired extends Error {
  constructor() {super('Stop the runtime, back up the current store and run prepare-history with the selected release.');}
}

/** SQLite omits IF NOT EXISTS in sqlite_schema. Check the expression and partial
 * predicate too. A conflicting definition must never be dropped automatically. */
export function missingHistoryIndexes(db: DatabaseSync): string[] {
  const lookup = db.prepare('SELECT type, tbl_name, sql FROM sqlite_schema WHERE name = ? COLLATE NOCASE');
  // SQLite permits a trigger and a table or index to have the same name.
  const unique = (name: string) => {
    const rows = lookup.all(name);
    if (rows.length > 1) throw new HistoryPreparationRequired();
    return rows[0];
  };
  const missing: string[] = [];
  for (const {index, sql} of definitions) {
    const row = unique(index);
    if (row === undefined) missing.push(sql);
    else if (row.type !== 'index' || row.tbl_name !== 'core_history' || row.sql !== sql) throw new HistoryPreparationRequired();
  }
  const table = unique('core_history_signal_receipts'), trigger = unique('core_history_index_signals');
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='trigger' AND tbl_name='core_history_signal_receipts' COLLATE NOCASE LIMIT 1").get()) {
    throw new HistoryPreparationRequired();
  }
  if (table && db.prepare(`SELECT 1 FROM pragma_index_list('core_history_signal_receipts')
      WHERE "unique" = 1 AND origin <> 'pk' LIMIT 1`).get()) throw new HistoryPreparationRequired();
  if (table === undefined && trigger === undefined) missing.push(prepareReceipts);
  else if (table?.type !== 'table' || table.tbl_name !== 'core_history_signal_receipts' || table.sql !== receiptTable || trigger?.type !== 'trigger' ||
    trigger.tbl_name !== 'core_history' || trigger.sql !== receiptTrigger) throw new HistoryPreparationRequired();
  return missing;
}

export function hasHistory(db: DatabaseSync): boolean {
  return db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='core_history' COLLATE NOCASE").get() !== undefined;
}

/** Only empty initialization can create indexes inside ordinary startup. */
export function initializeHistoryIndexes(db: DatabaseSync): void {
  const missing = missingHistoryIndexes(db);
  if (missing.length === 0) return;
  if (db.prepare('SELECT 1 FROM core_history LIMIT 1').get()) throw new HistoryPreparationRequired();
  for (const sql of missing) db.exec(sql);
  if (missingHistoryIndexes(db).length !== 0) throw new HistoryPreparationRequired();
}
