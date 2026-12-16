import type {DatabaseSync} from 'node:sqlite';

export type Stage<T> = {ref: string; requestId: string; input: T; expires: number};
export const parsed = <T>(row: {record: string} | undefined): T | undefined => row === undefined ? undefined : JSON.parse(row.record) as T;
// Each existing command target retains its own staged payloads and request receipts.
export class StagedInputs<T> {
  constructor(readonly database: DatabaseSync, readonly prefix: 'preference' | 'knowledge' | 'activity') {
    database.exec(`CREATE TABLE IF NOT EXISTS ${this.prefix}_inputs (ref TEXT PRIMARY KEY, request_id TEXT NOT NULL UNIQUE, record TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS ${this.prefix}_receipts (request_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL) STRICT;
      DELETE FROM ${this.prefix}_inputs;`);
  }
  stage(stage: Stage<T>): void {this.database.prepare(`INSERT INTO ${this.prefix}_inputs VALUES(?,?,?)`).run(stage.ref, stage.requestId, JSON.stringify(stage));}
  input(ref: string): Stage<T> | undefined {return parsed<Stage<T>>(this.database.prepare(`SELECT record FROM ${this.prefix}_inputs WHERE ref=?`).get(ref) as {record: string} | undefined);}
  inputFor(requestId: string): Stage<T> | undefined {return parsed<Stage<T>>(this.database.prepare(`SELECT record FROM ${this.prefix}_inputs WHERE request_id=?`).get(requestId) as {record: string} | undefined);}
  discard(ref: string): void {this.database.prepare(`DELETE FROM ${this.prefix}_inputs WHERE ref=?`).run(ref);}
  expireStages(now: number): void {this.database.prepare(`DELETE FROM ${this.prefix}_inputs WHERE json_extract(record,'$.expires')<=?`).run(now);}
  stagedCount(): number {return (this.database.prepare(`SELECT COUNT(*) AS count FROM ${this.prefix}_inputs`).get() as {count: number}).count;}
  receipt(requestId: string): string | undefined {return (this.database.prepare(`SELECT fingerprint FROM ${this.prefix}_receipts WHERE request_id=?`).get(requestId) as {fingerprint: string} | undefined)?.fingerprint;}
  remember(requestId: string, fingerprint: string): void {this.database.prepare(`INSERT INTO ${this.prefix}_receipts VALUES(?,?)`).run(requestId, fingerprint);}
}
