import type {DatabaseSync} from 'node:sqlite';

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

/** Part of the caller's transaction. The fact log and every existing row stay intact. */
export function indexHistory(db: DatabaseSync): void {
  db.exec('CREATE INDEX IF NOT EXISTS core_history_time ON core_history(at_ms)');
  // Wide ranges in sequence order can reject a candidate without fetching its JSON.
  db.exec('CREATE INDEX IF NOT EXISTS core_history_filter ON core_history(seq, at_ms, kind, source)');
  for (const {index, key} of sessionKeys) {
    db.exec(`CREATE INDEX IF NOT EXISTS ${index} ON core_history(${key}) WHERE ${sessionPredicate(key)}`);
  }
}
