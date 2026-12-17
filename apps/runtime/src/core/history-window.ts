import type {DatabaseSync, StatementSync} from 'node:sqlite';
import type {HistoryFilter, HistoryRow} from './history.js';
import {receiptSequences} from './signal-receipts.js';
import {sessionKeys, sessionPredicate} from './history-indexes.js';

const BATCH = 1024;
const COLUMNS = 'seq, at_ms AS atMs, revision, kind, source, message_id AS messageId, type, subject, request_id AS requestId, record';
type Key = {seq: number};
type Stored = Omit<HistoryRow, 'record'> & {record: string};

/**
 * Return disjoint sets of candidate keys, newest first. No statement or transaction
 * stays open across a yield. Concurrent inserts have higher sequences.
 */
function* candidates(db: DatabaseSync, filter: HistoryFilter): Generator<{where: string; args: (number | string)[]}> {
  let high = filter.beforeSeq === undefined ? Number.MAX_SAFE_INTEGER : filter.beforeSeq - 1;
  if (filter.signalWindows !== undefined) {
    const ids = receiptSequences(db, filter.signalWindows).filter(seq => seq <= high);
    for (let i = 0; i < ids.length; i += BATCH) {
      yield {where: 'seq IN (SELECT value FROM json_each(?))', args: [JSON.stringify(ids.slice(i, i + BATCH))]};
    }
    return;
  }
  const session = filter.session;
  if (session !== undefined) {
    // Each equality range is already in rowid order. Fetching BATCH from each
    // suffices for the newest BATCH distinct keys, even when all three overlap.
    const statements = sessionKeys.map(({index, key}) => db.prepare(
      `SELECT seq FROM core_history INDEXED BY ${index} WHERE ${sessionPredicate(key)} AND (${key}) = ? AND seq <= ? ORDER BY seq DESC LIMIT ?`));
    while (high > 0) {
      const hits = statements.flatMap(stmt => (stmt.all(session, high, BATCH) as Key[]).map(row => row.seq));
      const ids = [...new Set(hits)].sort((a, b) => b - a).slice(0, BATCH);
      if (ids.length === 0) return;
      yield {where: 'seq IN (SELECT value FROM json_each(?))', args: [JSON.stringify(ids)]};
      const oldest = ids.at(-1);
      if (ids.length < BATCH || oldest === undefined) return;
      high = oldest - 1;
    }
    return;
  }
  if (filter.fromAtMs !== undefined || filter.toAtMs !== undefined) {
    // Narrow intervals need just one range seek. Never sort a wide interval
    // by commit order or walk all the older pages to answer a recent query.
    const hits = db.prepare('SELECT seq FROM core_history INDEXED BY core_history_time WHERE at_ms BETWEEN ? AND ? LIMIT ?')
      .all(filter.fromAtMs ?? 0, filter.toAtMs ?? Number.MAX_SAFE_INTEGER, BATCH + 1) as Key[];
    if (hits.length <= BATCH) {
      yield {where: 'seq IN (SELECT value FROM json_each(?)) AND seq <= ?', args: [JSON.stringify(hits.map(row => row.seq)), high]};
      return;
    }
  }
  const previous = db.prepare('SELECT seq FROM core_history INDEXED BY core_history_filter WHERE seq <= ? ORDER BY seq DESC LIMIT 1');
  for (;;) {
    const last = previous.get(high) as Key | undefined;
    if (last === undefined) return;
    high = last.seq - BATCH;
    yield {where: 'seq > ? AND seq <= ?', args: [high, last.seq]};
  }
}

/** A bounded page, with a suspension point after each incomplete batch. */
export function* historyWindow(db: DatabaseSync, filter: HistoryFilter): Generator<void, HistoryRow[]> {
  const limit = filter.limit ?? 200;
  const conditions: string[] = [];
  const values: (string | number)[] = [];
  const add = (sql: string, value?: string | number): void => {
    if (value !== undefined) { conditions.push(sql); values.push(value); }
  };
  add('at_ms >= ?', filter.fromAtMs);
  add('at_ms <= ?', filter.toAtMs);
  add('kind = ?', filter.kind);
  add('source = ?', filter.source);
  const rows: Stored[] = [];
  let select: StatementSync | undefined;
  for (const {where, args} of candidates(db, filter)) {
    // One candidate strategy per query. Materialize only the selected keys, then
    // read their records in rowid order. A batch never sorts record payloads.
    select ??= db.prepare(`SELECT ${COLUMNS} FROM core_history NOT INDEXED WHERE seq IN (
      SELECT seq FROM core_history INDEXED BY core_history_filter
      WHERE ${[where, ...conditions].join(' AND ')} ORDER BY seq DESC LIMIT ?
    ) ORDER BY seq DESC`);
    rows.push(...select.all(...args, ...values, limit - rows.length) as Stored[]);
    if (rows.length === limit) break;
    yield;
  }
  return rows.reverse().map(row => ({...row, record: JSON.parse(row.record) as Record<string, unknown>}));
}
