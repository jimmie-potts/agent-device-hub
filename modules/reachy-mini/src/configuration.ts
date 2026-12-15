import {Ajv2020} from 'ajv/dist/2020.js';
import {compileOnFirstUse} from './compile-on-first-use.js';
import {errorBody} from '@jimmie-potts/event-contracts/v2';
import type {Configure} from '@jimmie-potts/sdk';
type Owned = {configurationRevision: number; ownership: 'exclusive'};
export type UsbConfig = Owned & {id: 'mini-lite-usb'; backend: 'mac-usb'};
export type ReachyConfig = UsbConfig | Owned & {id: string; endpoint: string};
const usb = compileOnFirstUse(() => new Ajv2020().compile<UsbConfig>({
  type: 'object', additionalProperties: false, required: ['id','backend','configurationRevision','ownership'],
  properties: {id: {const:'mini-lite-usb'}, backend:{const:'mac-usb'}, configurationRevision:{type:'integer',minimum:1,maximum:Number.MAX_SAFE_INTEGER}, ownership:{const:'exclusive'}},
}));
const check = compileOnFirstUse(() => new Ajv2020().compile<Extract<ReachyConfig, {endpoint:string}>>({
  type: 'object', additionalProperties: false, required: ['id', 'endpoint', 'configurationRevision', 'ownership'],
  properties: {id: {type: 'string', pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$', maxLength: 128},
    endpoint: {type: 'string', maxLength: 256}, configurationRevision: {type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER}, ownership: {const: 'exclusive'}},
}));
export const configureReachy: Configure<ReachyConfig> = section => {
  if (usb(section)) return {config:{...section},devices:[section.id]};
  if (!check(section) || section.id === 'mini-lite-usb') return errorBody('invalid-request', {detail: 'Reachy requires the owned Mini Lite USB section or an explicit simulator endpoint, routing ID and revision'});
  try {
    const url = new URL(section.endpoint);
    if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) || url.port === '' || url.pathname !== '/' || url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '')
      return errorBody('invalid-request', {detail: 'Reachy simulator endpoint must be a numeric loopback HTTP origin with an explicit port'});
    return {config: {...section, endpoint: url.origin}, devices: [section.id]};
  } catch {return errorBody('invalid-request', {detail: 'Reachy simulator endpoint is invalid'});}
};
