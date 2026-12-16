import type {DatabaseSync} from 'node:sqlite';
import type {BunnyModule, DeviceAction, DeviceLink, DeviceSimulation} from '@jimmie-potts/sdk';
import {changedPower, elapsed, samePower, validPower, type Power, type PowerEdit} from './timers.js';
import type {Projector} from './rotation.js';

class SimulatedProjector implements Projector {
  #effect = [44, 20, 0, 7, 135, 2, 0];
  #writes = 0;
  #power: Power;
  readonly simulatedPower = {
    read: () => Promise.resolve(structuredClone(this.#current())),
    change: (before: Power, edit: PowerEdit, at: number, expected: readonly number[]) => Promise.resolve().then(() => {
      const now = this.now();
      const next = changedPower(before, edit, at);
      if (!next || !samePower(this.#current(), before) || elapsed(next, now) !== next ||
          expected.length !== this.#effect.length || !this.#effect.every((value, i) => value === expected[i]))
        throw new Error('Simulated power changed');
      this.#commit(this.#effect, next);
    }),
  };
  #pending = false;
  constructor(private loseNext = false, dark = false, private readonly db?: DatabaseSync,
      private readonly now: () => number = Date.now) {
    this.#power = {powered: true, timers: {enabled: false, minutes: 240, startedAtMs: now(), wakeAtMs: null}};
    if (dark) this.#effect.fill(0, 0, 4);
    // The shipped simulator restarts with the runtime. Keep its device state independent
    // of the owner's last observation, which can predate a lost reply.
    if (!db) return;
    // The previous version created the table at startup but saved its first row only on a write.
    const existed = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='simulated_projector'").get();
    db.exec(`CREATE TABLE IF NOT EXISTS simulated_projector(slot INTEGER PRIMARY KEY CHECK(slot=1),
      effect BLOB NOT NULL CHECK(length(effect)=7), powered INTEGER NOT NULL CHECK(powered IN (0,1))) STRICT`);
    if (!db.prepare("SELECT 1 FROM pragma_table_info('simulated_projector') WHERE name='timers'").get())
      db.exec('ALTER TABLE simulated_projector ADD COLUMN timers TEXT');
    const saved = db.prepare('SELECT effect, powered, timers FROM simulated_projector WHERE slot=1').get();
    if (saved) {
      if (!(saved.effect instanceof Uint8Array) || saved.effect.length !== 7 ||
          (saved.powered !== 1 && saved.powered !== 0)) throw new Error('Invalid simulated projector state');
      this.#effect = [...saved.effect];
      const timers: unknown = saved.timers === null ? {...this.#power.timers, startedAtMs: null} : JSON.parse(String(saved.timers));
      const power = {powered: saved.powered === 1, timers};
      if (!validPower(power)) throw new Error('Invalid simulated timer state');
      this.#power = power;
    } else {
      if (existed) this.#power.timers.startedAtMs = null;
      this.#persist(this.#effect, this.#power);
    }
  }

  #persist(fields: readonly number[], power: Power): void {
    this.db?.prepare('INSERT OR REPLACE INTO simulated_projector(slot,effect,powered,timers) VALUES(1,?,?,?)')
      .run(Buffer.from(fields), Number(power.powered), JSON.stringify(power.timers));
    this.#effect = [...fields];
    this.#power = power;
  }

  #current(): Power {
    const next = elapsed(this.#power, this.now());
    if (next !== this.#power) this.#persist(this.#effect, next);
    return this.#power;
  }

  #commit(fields: readonly number[], power: Power): void {
    this.#persist(fields, power);
    this.#writes++;
    this.#pending = true;
  }

  act(action: DeviceAction): void {
    if (action.action === 'lose-readback') this.loseNext = true;
    if (action.action === 'manual-change') this.#effect[0] = this.#effect[0] === 44 ? 12 : 44;
  }
  state() {return {rotating: this.#current().powered && this.#effect[4] !== 0, writes: this.#writes};}
  read(): number[] {
    if (this.#pending && this.loseNext) {
      this.loseNext = false;
      throw new Error('Synthetic disconnect');
    }
    this.#pending = false;
    return [...this.#effect];
  }
  write(fields: readonly number[]): void {
    if (!this.#current().powered) throw new Error('Simulated standby');
    this.#commit(fields, this.#power);
  }
  connect() {
    return Promise.resolve({...session,
      read: () => Promise.resolve(this.read()),
      write: (fields: readonly number[]) => Promise.resolve(this.write(fields)),
    });
  }
}

const session = {
  identify: () => Promise.resolve({type: 104, firmware: 'v001.13'}),
  close: () => Promise.resolve(),
};
export const shippedProjector = (db: DatabaseSync, now = Date.now):
  Projector & Required<Pick<Projector, 'simulatedPower'>> => new SimulatedProjector(false, false, db, now);
export const simulatedProjector = (loseFirstReadback = false, dark = false, now = Date.now): Projector & Pick<SimulatedProjector, 'act' | 'state'> =>
  new SimulatedProjector(loseFirstReadback, dark, undefined, now);

function remote(link: DeviceLink): Projector {
  const call = async (method: string, args?: unknown) => {
    const answer = await link.call(method, args);
    if (answer.status !== 'answered') throw new Error('Synthetic link unavailable');
    return answer.value;
  };
  return {simulatedPower: {
    async read() {
      const power = await call('power');
      if (!validPower(power)) throw new Error('Invalid simulated power');
      return power;
    },
    async change(before, edit, at, expected) {await call('change-power', {before, edit, at, expected});},
  }, connect: () => Promise.resolve({...session,
    async read() {
      const fields = await call('read');
      if (!Array.isArray(fields) || !fields.every(Number.isInteger)) throw new Error('Invalid simulated effect');
      return fields as number[];
    },
    async write(fields: readonly number[]) {await call('write', fields);},
  })};
}

/** The supervisor retains the simulated effect when a disposable runtime restarts. */
export function simulation(build: (device: Projector) => BunnyModule): DeviceSimulation<SimulatedProjector, SimulatedProjector> {
  const device = {
    create: () => new SimulatedProjector(),
    state: (light: SimulatedProjector) => light.state(),
    act: (light: SimulatedProjector, action: DeviceAction) => light.act(action),
  };
  return {
    actions: ['lose-readback', 'manual-change'],
    memory: {...device, build},
    run: {...device,
      serve(light, {method, args}) {
        if (method === 'power') return light.simulatedPower.read();
        if (method === 'change-power') {
          const request = args as {before: Power; edit: PowerEdit; at: number; expected: number[]};
          if (!validPower(request?.before) || !Array.isArray(request.expected)) throw new Error('Invalid simulated power');
          return light.simulatedPower.change(request.before, request.edit, request.at, request.expected).then(() => true);
        }
        if (method === 'read') return light.read();
        if (method !== 'write' || !Array.isArray(args) || args.length !== 7 || !args.every(Number.isInteger))
          throw new Error('Invalid simulated operation');
        light.write(args as number[]);
        return true;
      },
      remote: link => build(remote(link)),
    },
  };
}
