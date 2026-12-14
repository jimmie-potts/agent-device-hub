import {createHash} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import type {Action, Result} from './contract.js';

export interface Session {
  identify(): Promise<{type: number; firmware: string}>;
  read(): Promise<number[]>;
  write(fields: readonly number[]): Promise<void>;
  close(): Promise<void>;
}
export interface Projector {connect(deadline: number): Promise<Session>}

function active(fields: number[]): boolean {
  return fields.length === 7 && fields.every(n => Number.isInteger(n) && n >= 0 && n <= 255)
    && fields.slice(0, 4).some(Boolean) && Boolean(fields[5]) && fields[6] === 0;
}
const same = (a: number[], b: number[]) => a.length === b.length && a.every((n, i) => n === b[i]);

/** Local to the writer. Only the motor can be restored. Never store a replayable effect. */
export class Rotation {
  #busy = false;
  constructor(private readonly db: DatabaseSync, private readonly projector: Projector,
      private readonly identity: string, private readonly now: () => number) {
    db.exec(`CREATE TABLE IF NOT EXISTS consumed(id TEXT PRIMARY KEY) STRICT;
      CREATE TABLE IF NOT EXISTS rotation(slot INTEGER PRIMARY KEY CHECK(slot=1), motor INTEGER,
        fingerprint TEXT, interrupted INTEGER NOT NULL) STRICT;
      INSERT OR IGNORE INTO rotation VALUES(1,NULL,NULL,0)`);
  }

  #digest(fields: number[]): string {
    const rest = fields.filter((_, i) => i !== 4);
    return createHash('sha256').update(this.identity).update(Buffer.from(rest)).digest('hex');
  }

  #prior(fields: number[]): number | undefined {
    const saved = this.db.prepare('SELECT * FROM rotation WHERE slot=1').get();
    if (fields[4] === 0 && saved?.fingerprint === this.#digest(fields) &&
        typeof saved.motor === 'number' && saved.motor > 0 && saved.motor <= 255) return saved.motor;
    this.db.exec('UPDATE rotation SET motor=NULL, fingerprint=NULL');
    return undefined;
  }

  async run(id: string, action: Action, deadline: number): Promise<Result> {
    if (this.#busy) return {code: 'unavailable'};
    this.#busy = true;
    let session: Session | undefined;
    let possible = false;
    const expired = () => !Number.isSafeInteger(deadline) || this.now() >= deadline;
    try {
      if (expired()) return {code: 'expired'};
      if (this.db.prepare('INSERT OR IGNORE INTO consumed VALUES(?)').run(id).changes === 0) return {code: 'duplicate-conflict'};
      if (action !== 'refresh' && this.db.prepare('SELECT interrupted FROM rotation').get()?.interrupted !== 0)
        return {code: 'invalid-state'};
      session = await this.projector.connect(deadline);
      const model = await session.identify();
      if (model.type !== 0x68 || model.firmware !== 'v001.13') return {code: 'invalid-state'};
      const fields = await session.read();
      if (!active(fields)) {
        this.db.exec('UPDATE rotation SET motor=NULL, fingerprint=NULL');
        return {code: 'invalid-state'};
      }
      const prior = this.#prior(fields);
      if (action !== 'refresh') {
        const fresh = await session.read();
        if (!same(fields, fresh)) {
          this.db.exec('UPDATE rotation SET motor=NULL, fingerprint=NULL');
          return {code: 'invalid-state'};
        }
        const motor = fresh[4];
        const desired = action === 'pause' ? 0 : prior;
        if (desired === undefined || motor === undefined || (action === 'pause' && motor === 0)) return {code: 'invalid-state'};
        if (expired()) return {code: 'expired'};
        // Commit the uncertainty fence before the only possible control write.
        if (action === 'pause') {
          this.db.prepare('UPDATE rotation SET motor=?, fingerprint=?, interrupted=1').run(motor, this.#digest(fresh));
        } else this.db.exec('UPDATE rotation SET interrupted=1');
        fresh[4] = desired;
        if (expired()) return {code: 'expired'};
        possible = true;
        await session.write(fresh);
        const verified = await session.read();
        if (!same(verified, fresh)) {
          this.db.exec('UPDATE rotation SET motor=NULL, fingerprint=NULL');
          return {code: 'uncertain-result'};
        }
        if (expired()) return {code: 'uncertain-result'};
        fields[4] = fresh[4];
      }
      if (expired()) return {code: possible ? 'uncertain-result' : 'expired'};
      const resumable = this.#prior(fields) !== undefined;
      this.db.exec('UPDATE rotation SET interrupted=0');
      return {rotation: fields[4] === 0 ? 'paused' : 'rotating', resumable, observedAtMs: this.now()};
    } catch {
      return {code: possible ? 'uncertain-result' : expired() ? 'expired' : 'unavailable'};
    } finally {
      try {await session?.close();} finally {this.#busy = false;}
    }
  }
}
