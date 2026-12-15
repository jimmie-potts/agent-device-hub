import {constants} from 'node:fs';
import {lstat, open, unlink, writeFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {dirname, isAbsolute, join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {Ajv2020} from 'ajv/dist/2020.js';
import {connectRemote} from '@jimmie-potts/sdk/remote';
import {gestures} from './contracts.js';
import {LiteDaemon, macIdentity} from './mac-usb.js';
import {MAC_SOURCE} from './usb-route.js';
import {serveUsb, type PilotStep} from './usb-helper.js';

type Pilot = {handoff:'exclusive'; deviceDigest:string; token:string; configurationRevision:number; expiresAtMs:number; sequence:PilotStep[]};
export function parsePilot(value:unknown, now:number):Pilot {
  const check = new Ajv2020().compile<Pilot>({
    type:'object',additionalProperties:false,required:['handoff','deviceDigest','token','configurationRevision','expiresAtMs','sequence'],
    properties:{
      handoff:{const:'exclusive'},deviceDigest:{type:'string',pattern:'^[0-9a-f]{64}$'},
      token:{type:'string',minLength:32,maxLength:256,pattern:'^[a-zA-Z0-9_-]+$'},
      configurationRevision:{type:'integer',minimum:1,maximum:Number.MAX_SAFE_INTEGER},
      expiresAtMs:{type:'integer',minimum:now+1,maximum:now+900000},
      sequence:{type:'array',minItems:1,maxItems:16,items:{type:'object',additionalProperties:false,required:['gesture','automatic'],
        properties:{gesture:{enum:gestures},automatic:{type:'boolean'}}}},
    },
  });
  if (!check(value)) throw new Error('invalid pilot');
  return value;
}

async function readPilot(path:string):Promise<Pilot> {
  if (!isAbsolute(path) || !process.getuid) throw new Error('local file required');
  const parent = await lstat(dirname(path));
  if (!parent.isDirectory() || parent.uid !== process.getuid() || (parent.mode & 0o777) !== 0o700) throw new Error('private directory required');
  const file = await open(path,constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.uid !== process.getuid() || (info.mode & 0o777) !== 0o600 || info.nlink !== 1 || info.size > 8192)
      throw new Error('private file required');
    return parsePilot(JSON.parse(await file.readFile('utf8')), Date.now());
  } finally {await file.close();}
}

async function main(args:string[]):Promise<void> {
  const lifetime = new AbortController();
  const {signal} = lifetime;
  const stop = ():void => lifetime.abort();
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
  const identity = await macIdentity(signal);
  const path = args[1];
  if (args.length !== 2 || path === undefined || !isAbsolute(path)) throw new Error('private path required');
  if (args[0] === '--identify') {
    const directory = await lstat(dirname(path));
    if (!directory.isDirectory() || directory.uid !== process.getuid?.() || (directory.mode & 0o777) !== 0o700) throw new Error('private directory required');
    await writeFile(path,identity.digest+'\n',{flag:'wx',mode:0o600});
    return;
  }
  if (args[0] !== '--supervised') throw new Error('pilot required');
  const pilot = await readPilot(path);
  if (pilot.deviceDigest !== identity.digest) throw new Error('wrong target');
  const vendor = new LiteDaemon(identity);
  await vendor.check(signal);
  const lockPath = join(homedir(),'.bunny-mini-lite-pilot.lock');
  const lock = await open(lockPath,'wx',0o600);
  const timer = setTimeout(stop,Math.max(0,pilot.expiresAtMs-Date.now()));
  try {
    // A crash leaves both the owner lock and the consumed permit in place.
    await (await open(path+'.used','wx',0o600)).close();
    const client = await connectRemote({url:'http://127.0.0.1:18788',source:MAC_SOURCE,token:pilot.token,lifetime:{signal,onLost:stop}});
    try {
      await serveUsb(client,vendor,pilot.configurationRevision,pilot.sequence,lifetime,pilot.expiresAtMs);
      if (!signal.aborted) await new Promise<void>(resolve => signal.addEventListener('abort',()=>resolve(),{once:true}));
    } finally {stop();await client.close();}
  } finally {
    clearTimeout(timer);
    await lock.close();
    await unlink(lockPath);
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main(process.argv.slice(2)).catch(() => {
    process.exitCode = 1;
  });
}
