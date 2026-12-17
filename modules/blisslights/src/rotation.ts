import {changedPower, isTimer, samePower, type Power, type PowerEdit} from './timers.js';
import {createHash} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {bytes, intended, freshMs, rotationOf, sameEffect, type EditWork, type Action, type Result, type Settings} from './contract.js';

export interface Session {
  identify(): Promise<{type: number; firmware: string}>;
  read(): Promise<number[]>;
  write(fields: readonly number[]): Promise<void>;
  close(): Promise<void>;
}
export interface Projector {
  connect(deadline: number): Promise<Session>;
  // Only disposable devices implement this independent observation and actuator.
  simulatedPower?: {read(): Promise<Power>; change(before: Power, edit: PowerEdit, at: number, expected: readonly number[]): Promise<void>};
}

function complete(fields: number[]): fields is [number, number, number, number, number, number, number] {
  if (fields.length !== 7) return false;
  for (const byte of fields) if (!Number.isInteger(byte) || byte < 0 || byte > 255) return false;
  return true;
}
function settingsOf(fields: number[]): Settings | undefined {
  if (!complete(fields)) return undefined;
  const [red, green, blue, stars, motor, brightness, breathing] = fields;
  return {red, green, blue, stars, motor, brightness, breathing};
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

  async run(id: string, action: Action | EditWork, deadline: number): Promise<Result> {
    if (this.#busy) return {code: 'unavailable'};
    const power = this.projector.simulatedPower;
    const timerEdit = typeof action === 'object' && 'expectedPower' in action ? action : undefined;
    if (typeof action === 'object' && isTimer(action) && (!power || !timerEdit ||
        timerEdit.effectiveAtMs < action.observedAtMs || timerEdit.effectiveAtMs > this.now() ||
        !changedPower(timerEdit.expectedPower, timerEdit, timerEdit.effectiveAtMs))) return {code: 'invalid-state'};
    const powerEdit = typeof action === 'object' && action.action === 'set-power' ? action : undefined;
    if (powerEdit && (!power || typeof powerEdit.enabled !== 'boolean')) return {code: 'invalid-state'};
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
      const breathingEdit = typeof action === 'object' && action.action === 'set-breathing';
      const fields = await session.read();
      let observed = await power?.read();
      const powered = observed?.powered;
      if (timerEdit && !samePower(timerEdit.expectedPower, observed)) return {code: 'invalid-state'};
      if (action !== 'refresh' && !timerEdit && (powerEdit ? powered === powerEdit.enabled : powered === false))
        return {code: 'invalid-state'};
      let settings = settingsOf(fields);
      if (!settings || rotationOf(settings) === 'unknown') {
        this.db.exec('UPDATE rotation SET motor=NULL, fingerprint=NULL');
        if (!settings || (action !== 'refresh' && !breathingEdit && !powerEdit && !timerEdit)) return {code: 'invalid-state'};
      }
      const prior = this.#prior(fields);
      if (action !== 'refresh') {
        const fresh = await session.read();
        if (!complete(fresh) || !same(fields, fresh) || !samePower(await power?.read(), observed)) {
          this.db.exec('UPDATE rotation SET motor=NULL, fingerprint=NULL');
          return {code: 'invalid-state'};
        }
        const next = {...settings};
        if (typeof action === 'object') {
          if (!sameEffect(settings, action.expected)) return {code: 'invalid-state'};
          const change = intended(settings, action);
          if (!change) return {code: 'invalid-state'};
          Object.assign(next, change);
        } else {
          const motor = action === 'pause' ? 0 : prior;
          if (motor === undefined || motor === settings.motor) return {code: 'invalid-state'};
          next.motor = motor;
        }
        const desired = bytes(next);
        const stale = () => typeof action === 'object' &&
          (!Number.isSafeInteger(action.observedAtMs) || action.observedAtMs < 0 ||
            action.observedAtMs > this.now() || this.now() - action.observedAtMs >= freshMs);
        if (expired() || stale()) return {code: 'expired'};
        // Commit the uncertainty fence before the only possible control write.
        if (action === 'pause') {
          this.db.prepare('UPDATE rotation SET motor=?, fingerprint=?, interrupted=1').run(settings.motor, this.#digest(fresh));
        } else this.db.exec('UPDATE rotation SET interrupted=1');
        if (expired() || stale()) return {code: 'expired'};
        possible = true;
        const powerChange = timerEdit ?? powerEdit;
        if (powerChange && power && observed) {
          const at = timerEdit?.effectiveAtMs ?? this.now();
          await power.change(observed, powerChange, at, fresh);
          observed = changedPower(observed, powerChange, at);
          if (!observed) return {code: 'uncertain-result'};
        } else await session.write([...desired]);
        const verified = await session.read();
        if (!complete(verified) || !same(desired, verified) || !samePower(await power?.read(), observed)) {
          this.db.exec('UPDATE rotation SET motor=NULL, fingerprint=NULL');
          return {code: 'uncertain-result'};
        }
        if (expired()) return {code: 'uncertain-result'};
        if (typeof action === 'object' && action.action !== 'apply') {
          const confirmed = await session.read();
          if (expired() || !complete(confirmed) || !same(desired, confirmed) || !samePower(await power?.read(), observed)) return {code: 'uncertain-result'};
        }
        // Keep the private resume speed only for a verified edit of our own paused effect.
        if (typeof action === 'object' && prior !== undefined)
          this.db.prepare('UPDATE rotation SET fingerprint=?').run(this.#digest(verified));
        settings = next;
      }
      if (expired()) return {code: possible ? 'uncertain-result' : 'expired'};
      const resumable = this.#prior(bytes(settings)) !== undefined && observed?.powered !== false;
      this.db.exec('UPDATE rotation SET interrupted=0');
      return {...observed, rotation: rotationOf(settings, observed?.powered), settings, resumable, observedAtMs: this.now()};
    } catch {
      return {code: possible ? 'uncertain-result' : expired() ? 'expired' : 'unavailable'};
    } finally {
      try {await session?.close();} finally {this.#busy = false;}
    }
  }
}
