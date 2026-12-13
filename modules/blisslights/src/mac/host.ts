import {lstatSync, readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {connectRemote} from '@jimmie-potts/sdk';
import {helper} from '../contract.js';
import {serveWriter} from '../link.js';
import {Rotation} from '../rotation.js';
import {bluetooth, type Radio, type Settings} from './bluetooth.js';

export function acquire(dir: string): DatabaseSync {
  const lock = new DatabaseSync(join(dir, 'writer.sqlite'));
  try {lock.exec('BEGIN EXCLUSIVE'); return lock;}
  catch (error) {lock.close(); throw error;}
}

type Config = Settings & {url: string; token: string};
function config(dir: string): Config {
  const file = join(dir, 'enrollment.json');
  for (const path of [dir, file]) {
    const info = lstatSync(path);
    if (!(path === dir ? info.isDirectory() : info.isFile()) || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0)
      throw new Error('Private enrollment required');
  }
  const input: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (typeof input !== 'object' || !input) throw new Error('Enrollment required');
  const fields = input as Record<string, unknown>;
  function text(key: string, max: number) {
    const value = fields[key];
    if (typeof value !== 'string' || value.length === 0 || Buffer.byteLength(value) > max) throw new Error('Invalid enrollment');
    return value;
  }
  const url = text('url', 256), field = text('field', 8);
  if (!/^https?:\/\/127\.0\.0\.1:\d{1,5}$/.test(url) || !/^[a-f0-9]{8}$/.test(field)) throw new Error('Invalid enrollment');
  return {id: text('id', 128), name: text('name', 16), password: text('password', 16), field, url, token: text('token', 2048)};
}

export async function run(load: () => Promise<Radio>): Promise<void> {
  if (process.platform !== 'darwin') throw new Error('Mac required');
  process.umask(0o077);
  const dir = join(homedir(), '.bunny-blisslights');
  const settings = config(dir);
  const lock = acquire(dir);
  const local = new DatabaseSync(join(dir, 'rotation.sqlite'));
  local.exec('PRAGMA synchronous=FULL');
  const terminate = (): never => process.exit(1);
  const lifetime = new AbortController();
  const sdk = await connectRemote({source: helper, url: settings.url, token: settings.token,
    lifetime: {signal: lifetime.signal, onLost: terminate}});
  const radio = await load();
  const writer = new Rotation(local, bluetooth(radio, settings, terminate), settings.id + ':' + settings.field, Date.now);
  await serveWriter(sdk, writer, Date.now);
  // Hold both handles for the process lifetime. Do not release the lock before the Bluetooth process ends.
  process.once('exit', () => {local.close(); lock.close();});
}
