import type {DatabaseSync} from 'node:sqlite';
import {PRESENCE_SOURCE, SIGNAL_TYPE} from '@jimmie-potts/event-contracts/v2/presence-data';

/** A commit can be late and a single batch can straddle an arbitrary number of
 * clock boundaries. Keep one key per distinct receipt, never a second payload. */
export const receiptTable = 'CREATE TABLE core_history_signal_receipts (received_ms INTEGER NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY(received_ms,seq)) STRICT, WITHOUT ROWID';
const filter = (row: string) => `${row}.source='${PRESENCE_SOURCE}' AND ${row}.kind='occurrence' AND ${row}.type='${SIGNAL_TYPE}'`;
const insert = (row: 'NEW' | 'h') => `INSERT INTO core_history_signal_receipts(received_ms,seq)
  SELECT json_extract(item.value, '$.receivedAtMs'), ${row}.seq
  FROM ${row === 'h' ? 'core_history AS h CROSS JOIN ' : ''}json_each(${row}.record, '$.data.readings') AS item
  WHERE ${row === 'h' ? filter(row) + ' AND ' : ''}item.type='object' AND json_type(item.value, '$.receivedAtMs')='integer'
  ON CONFLICT(received_ms,seq) DO NOTHING`;
export const receiptTrigger = `CREATE TRIGGER core_history_index_signals AFTER INSERT ON core_history
  WHEN ${filter('NEW')} BEGIN ${insert('NEW')}; END`;
export function signalBatchCount(db: DatabaseSync): number {
  return Number(db.prepare(`SELECT count(*) AS n FROM core_history AS h WHERE ${filter('h')}`).get()?.n);
}
export const prepareReceipts = `${receiptTable}; ${insert('h')}; ${receiptTrigger}`;

export type ReceiptWindow = {fromAtMs: number; toAtMs: number};
export class ReceiptCapacity extends Error {}
export const maxSignalBatches = 8192;

/** Only the private Companions read supplies windows. Seek the primary key for
 * each window. Limit distinct batches before sorting or decoding any payload. */
export function receiptSequences(db: DatabaseSync, windows: readonly ReceiptWindow[]): number[] {
  const rows = db.prepare(`SELECT DISTINCT r.seq FROM json_each(?) AS w
    CROSS JOIN core_history_signal_receipts AS r
    WHERE r.received_ms >= json_extract(w.value,'$.fromAtMs')
      AND r.received_ms < json_extract(w.value,'$.toAtMs') LIMIT ?`)
    .all(JSON.stringify(windows), maxSignalBatches + 1) as {seq: number}[];
  if (rows.length > maxSignalBatches) throw new ReceiptCapacity();
  return rows.map(row => row.seq).sort((a, b) => b - a);
}
