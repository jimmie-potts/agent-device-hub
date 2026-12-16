import type {BunnyModule, DeviceAction, DeviceLink, DeviceSimulation} from '@jimmie-potts/sdk';
import type {Projector} from './rotation.js';

class SimulatedProjector implements Projector {
  #effect = [44, 20, 0, 7, 135, 2, 0];
  #writes = 0;
  #powered = true;
  readonly simulatedPower = {
    read: () => Promise.resolve(this.#powered),
    set: (enabled: boolean) => {
      this.#powered = enabled;
      this.#writes++;
      this.#pending = true;
      return Promise.resolve();
    },
  };
  #pending = false;
  constructor(private loseNext = false, dark = false) {
    if (dark) this.#effect.fill(0, 0, 4);
  }

  act(action: DeviceAction): void {
    if (action.action === 'lose-readback') this.loseNext = true;
    if (action.action === 'manual-change') this.#effect[0] = this.#effect[0] === 44 ? 12 : 44;
  }
  state() {return {rotating: this.#powered && this.#effect[4] !== 0, writes: this.#writes};}
  read(): number[] {
    if (this.#pending && this.loseNext) {
      this.loseNext = false;
      throw new Error('Synthetic disconnect');
    }
    this.#pending = false;
    return [...this.#effect];
  }
  write(fields: readonly number[]): void {
    if (!this.#powered) throw new Error('Simulated standby');
    this.#effect = [...fields];
    this.#writes++;
    this.#pending = true;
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
export const simulatedProjector = (loseFirstReadback = false, dark = false): Projector & Pick<SimulatedProjector, 'act' | 'state'> =>
  new SimulatedProjector(loseFirstReadback, dark);

function remote(link: DeviceLink): Projector {
  const call = async (method: string, args?: unknown) => {
    const answer = await link.call(method, args);
    if (answer.status !== 'answered') throw new Error('Synthetic link unavailable');
    return answer.value;
  };
  return {simulatedPower: {
    async read() {
      const power = await call('power');
      if (typeof power !== 'boolean') throw new Error('Invalid simulated power');
      return power;
    },
    async set(enabled) {await call('set-power', enabled);},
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
        if (method === 'set-power' && typeof args === 'boolean') return light.simulatedPower.set(args).then(() => true);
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
