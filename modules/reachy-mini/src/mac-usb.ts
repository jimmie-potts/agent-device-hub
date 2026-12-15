import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {promisify} from 'node:util';
import type {Observation} from './contracts.js';
import {BeforeSendError, VendorHttp} from './transport.js';

const run = promisify(execFile);
const record = (value:unknown):value is Record<string,unknown> => typeof value === 'object' && value !== null;
const refused = ():never => {throw new BeforeSendError('unverified Mini Lite');};

export function liteReady(status:unknown, lock:unknown, running:unknown, now:number, owned?:string):boolean {
  if (!record(status) || !record(lock) || lock.state !== 'free' || !Array.isArray(running) ||
      running.some((task:unknown) => owned === undefined || !record(task) || task.uuid !== owned)) return false;
  const backend = status.backend_status;
  return status.version === '1.16.0' && status.state === 'running' && status.wireless_version === false &&
    status.simulation_enabled === false && status.mockup_sim_enabled === false && status.no_media === true &&
    status.error == null && record(backend) && backend.ready === true && backend.error === null &&
    backend.motor_control_mode === 'enabled' && typeof backend.last_alive === 'number' &&
    now >= backend.last_alive*1000 && now-backend.last_alive*1000 < 500;
}

// IOUSB reports device records in tree order. Only siblings with a common direct parent qualify.
export function parseUsb(tree:string, serialTree:string) {
  const nodes = [...tree.matchAll(/^([ |]*)\+-o ([^@\n]+)@.*$/gm)];
  const stack:number[] = [];
  const devices = nodes.map((match,index) => {
    const depth = match[1]?.length ?? 0;
    stack.length = depth;
    const parent = stack.at(-2);
    stack[depth] = index;
    const body = tree.slice(match.index,nodes[index+1]?.index);
    return {name:match[2], parent, registry:/, id (0x[0-9a-f]+),/.exec(body)?.[1],
      vendor:Number(/"idVendor" = (\d+)/.exec(body)?.[1]), product:Number(/"idProduct" = (\d+)/.exec(body)?.[1]),
      serial:/"USB Serial Number" = "([^"\n]+)"/.exec(body)?.[1]};
  });
  const select = (name:string,vendor:number,product:number) => {
    const matches = devices.filter(item => item.name === name);
    const item = matches[0];
    if (matches.length !== 1 || item?.serial === undefined || item.registry === undefined || item.parent === undefined || item.vendor !== vendor || item.product !== product) return refused();
    return item;
  };
  const adapter = select('USB Single Serial',6790,21971);
  const audio = select('Reachy Mini Audio',14587,4097);
  const camera = select('Reachy Mini Camera',14587,4098);
  const ports = [...serialTree.matchAll(/"IOCalloutDevice" = "(\/dev\/cu\.usbmodem[a-zA-Z0-9_-]+)"/g)];
  const port = ports[0]?.[1];
  if (audio.parent !== adapter.parent || camera.parent !== adapter.parent || ports.length !== 1 || port === undefined ||
      !serialTree.trimStart().startsWith('+-o USB Single Serial@') ||
      /, id (0x[0-9a-f]+),/.exec(serialTree)?.[1] !== adapter.registry) return refused();
  const digest = createHash('sha256').update(JSON.stringify([adapter.serial,audio.serial,camera.serial])).digest('hex');
  return {digest, port, registry:adapter.registry};
}

export async function macIdentity(signal:AbortSignal) {
  if (process.platform !== 'darwin') return refused();
  const read = async (tool:string, args:string[]):Promise<string> =>
    (await run('/usr/sbin/'+tool,args,{signal,timeout:1500,maxBuffer:4*1024*1024})).stdout;
  const [tree,serial,listener] = await Promise.all([
    read('ioreg',['-p','IOUSB','-l','-w0']),
    read('ioreg',['-r','-c','IOUSBHostDevice','-l','-w0','-n','USB Single Serial']),
    read('lsof',['-nP','-iTCP:8000','-sTCP:LISTEN','-Fpn']),
  ]);
  const usb = parseUsb(tree,serial);
  const pid = /^p([1-9]\d*)\nf\d+\nn127\.0\.0\.1:8000$/.exec(listener.trim())?.[1];
  if (pid === undefined) return refused();
  const holder = await read('lsof',['-nP','-Fp',usb.port]);
  if (holder.trim().split('\n').filter(line => line.startsWith('p')).join() !== 'p'+pid) return refused();
  return {...usb,pid};
}

export function sampleTime(frame:unknown, previous:number, now:number):number {
  if (!record(frame) || typeof frame.timestamp !== 'string') return refused();
  const time = Date.parse(frame.timestamp);
  if (!Number.isFinite(time) || time <= previous || time > now || now-time >= 500) return refused();
  return time;
}

export class LiteDaemon extends VendorHttp {
  #previous = 0;
  protected override sample(value:Observation, frame:unknown):Observation {
    this.#previous = sampleTime(frame,this.#previous,Date.now());
    return {...value,observedAtMs:this.#previous};
  }
  readonly #identity:Awaited<ReturnType<typeof macIdentity>>;
  constructor(identity:Awaited<ReturnType<typeof macIdentity>>) {
    super('http://127.0.0.1:8000');
    this.#identity = identity;
  }
  protected async identity(signal:AbortSignal, owned?:string):Promise<void> {
    const current = await macIdentity(signal);
    if (JSON.stringify(current) !== JSON.stringify(this.#identity)) return refused();
    await this.check(signal,owned);
  }
  async check(signal:AbortSignal, owned?:string):Promise<void> {
    const [status,lock,running] = await Promise.all(['/api/daemon/status','/api/daemon/robot-app-lock-status','/api/move/running'].map(path => this.json(path,signal)));
    if (!liteReady(status,lock,running,Date.now(),owned)) return refused();
  }
}
