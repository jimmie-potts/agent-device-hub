import {setTimeout as delay} from 'node:timers/promises';
import type {Projector, Session} from '../rotation.js';
import {Frames, login, selectTarget, type Enrollment} from './protocol.js';

type Listener = (bytes: Buffer) => void;
type Characteristic = {
  uuid: string;
  readAsync(): Promise<Buffer>;
  subscribeAsync(): Promise<void>;
  writeAsync(bytes: Buffer, withoutResponse: boolean): Promise<void>;
  on(event: 'data', listener: Listener): void;
  removeListener(event: 'data', listener: Listener): void;
};
type Peripheral = {
  id: string;
  state: string;
  connectable: boolean;
  advertisement: {manufacturerData?: Buffer};
  connectAsync(): Promise<void>;
  disconnectAsync(): Promise<void>;
  discoverSomeServicesAndCharacteristicsAsync(services: string[], ids: string[]): Promise<{characteristics: Characteristic[]}>;
};
export type Radio = {
  waitForPoweredOnAsync(timeout: number): Promise<unknown>;
  startScanningAsync(services: string[], duplicates: boolean): Promise<void>;
  stopScanningAsync(): Promise<void>;
  on(event: 'discover', listener: (p: Peripheral) => void): void;
  removeListener(event: 'discover', listener: (p: Peripheral) => void): void;
};
export type Settings = Enrollment & {name: string; password: string};
const uuid = (suffix: string) => '000102030405060708090a0b0c0d' + suffix;

const scanWindowMs = 2500;
const maxScanWindows = 4;
// Leave room in the owner's 20 s deadline for login, reads, verification and release.
const sessionReserveMs = 8000;

async function discover(radio: Radio, settings: Settings, deadline: number) {
  const seen: {id: string; data: Buffer; device: Peripheral}[] = [];
  const collect = (device: Peripheral) => {
    const data = device.advertisement.manufacturerData;
    if (data && (data.length === 8 || data.length === 35) && data.readUInt32BE() === 0x11021102)
      seen.push({id: device.id, data: Buffer.from(data), device});
  };
  await radio.waitForPoweredOnAsync(1500);
  radio.on('discover', collect);
  try {
    await radio.startScanningAsync([], true);
    // Keep one uninterrupted scan. Finish the current window even after a
    // match so a competing advertisement still prevents a connection.
    for (let i = 0; i < maxScanWindows; i++) {
      if (deadline - Date.now() < scanWindowMs + sessionReserveMs) throw new Error('Unavailable');
      await delay(scanWindowMs);
      if (seen.length !== 0) break;
    }
  } finally {
    radio.removeListener('discover', collect);
    await radio.stopScanningAsync();
  }
  const {device, data} = selectTarget(seen, settings);
  if (deadline - Date.now() < sessionReserveMs || !device.connectable || device.state !== 'disconnected')
    throw new Error('Unavailable');
  return {device, field: data.subarray(4, 8)};
}

async function open(device: Peripheral, field: Buffer, settings: Settings, deadline: number): Promise<Session> {
  const check = () => {
    if (Date.now() >= deadline || device.state !== 'connected') throw new Error('Session unavailable');
  };
  await device.connectAsync();
  const ids = ['1911', '1912', '1914'].map(uuid);
  const {characteristics} = await device.discoverSomeServicesAndCharacteristicsAsync([uuid('1910')], ids);
  const [notify, command, auth] = ids.map(id => {
    const matches = characteristics.filter(item => item.uuid === id);
    if (matches.length !== 1) throw new Error('Ambiguous characteristic');
    return matches[0];
  });
  if (!notify || !command || !auth) throw new Error('Missing characteristic');
  const send = command;
  check();
  await notify.subscribeAsync();
  const challenge = login(settings.name, settings.password);
  await auth.writeAsync(challenge.request, false);
  const frames = new Frames(challenge.verify(await auth.readAsync()), field);
  let receive: Listener | undefined;
  const data = (packet: Buffer) => {
    const body = frames.decode(packet);
    if (body) receive?.(body);
  };
  notify.on('data', data);

  async function query(request: Buffer): Promise<Buffer> {
    check();
    let timer: NodeJS.Timeout | undefined;
    const reply = new Promise<Buffer>((resolve, reject) => {
      receive = body => {if (body.subarray(0, request.length).equals(request)) resolve(body);};
      timer = setTimeout(() => reject(new Error('Missing reply')), 3500);
    });
    try {
      const [answer] = await Promise.all([reply, send.writeAsync(frames.encode(request), false)]);
      return answer;
    } finally {
      clearTimeout(timer);
      receive = undefined;
    }
  }

  let previousRead = false;
  return {
    async identify() {
      const model = await query(Buffer.of(0x44, 0xfd));
      await delay(250);
      const version = await query(Buffer.of(0x44, 0xfb));
      await delay(250);
      return {type: model.readUInt8(2), firmware: version.subarray(2).toString('utf8').replace(/\0+$/, '')};
    },
    async read() {
      // Space consecutive queries without widening the interval from the final sample to the control write.
      if (previousRead) await delay(900);
      const value = await query(Buffer.of(0x48));
      previousRead = true;
      return [...value.subarray(1, 8)];
    },
    async write(fields) {
      check();
      await command.writeAsync(frames.encode(Buffer.of(0x47, ...fields)), false);
      previousRead = false;
      await delay(1100);
    },
    async close() {
      notify.removeListener('data', data);
      await device.disconnectAsync();
    },
  };
}

/** The standalone writer exits on a hung native call. Process exit releases CoreBluetooth and the lock.
 * The durable pre-write fence survives, and the owner will require observation before another change. */
export function bluetooth(radio: Radio, settings: Settings, terminate: () => never): Projector {
  return {async connect(deadline) {
    const watchdog = setTimeout(terminate, Math.max(1, deadline - Date.now()));
    let candidate: Peripheral | undefined;
    try {
      const {device, field} = await discover(radio, settings, deadline);
      candidate = device;
      const session = await open(device, field, settings, deadline);
      return {...session, async close() {
        try {await session.close();} catch {terminate();}
        clearTimeout(watchdog);
      }};
    } catch (error) {
      if (candidate && candidate.state !== 'disconnected') await candidate.disconnectAsync().catch(terminate);
      clearTimeout(watchdog);
      throw error;
    }
  }};
}
