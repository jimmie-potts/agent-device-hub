import {bytes, freshMs, type Settings} from '../contract.js';
import {Frames, type Enrollment} from './protocol.js';

// Offline only. No transport, enrollment lookup or runtime entry point.
// A scene selection also starts with 0x41 but has a final byte of 0.
export function powerCandidate(enabled: boolean): Buffer {
  if (typeof enabled !== 'boolean') throw new TypeError('Explicit power target required');
  return Buffer.of(0x41, Number(enabled), 1);
}

type Reply = {packet: Buffer; requestedAtMs: number; receivedAtMs: number};
type Identity = Enrollment & {type: number; firmware: string};

type Assessment = {power: 'unknown'} & (
  | {confidence: 'none'}
  | {confidence: 'scene-only'; sceneZero: boolean; matchesBaseline: boolean}
);

// Notifications authenticate only the first three field bytes. Bind the full
// discovered identity and decoder once, before comparing any reply.
export class PowerSession {
  readonly #device: Identity;
  readonly #frames: Frames | undefined;

  constructor(device: Identity, key: Buffer) {
    this.#device = {...device};
    if (typeof this.#device.id === 'string' && this.#device.id.length > 0 && /^[a-f0-9]{8}$/.test(this.#device.field) && this.#device.type === 0x68 &&
        this.#device.firmware === 'v001.13' && key.length === 16)
      this.#frames = new Frames(Buffer.from(key), Buffer.from(this.#device.field, 'hex'));
  }

  // Configuration byte 7 may be a remembered scene, even when it is zero.
  assess(enrolled: Enrollment, replies: readonly Reply[], baseline: Settings, now: number): Assessment {
    const unavailable = {power: 'unknown', confidence: 'none'} as const;
    const frames = this.#frames;
    if (!frames || this.#device.id !== enrolled.id || this.#device.field !== enrolled.field ||
        replies.length !== 4 || !Number.isSafeInteger(now)) return unavailable;

    let previous = -1;
    for (const {packet, requestedAtMs, receivedAtMs} of replies) {
      if (!Buffer.isBuffer(packet) || !Number.isSafeInteger(requestedAtMs) || !Number.isSafeInteger(receivedAtMs) ||
          requestedAtMs <= previous || receivedAtMs < requestedAtMs || receivedAtMs > now ||
          now - requestedAtMs >= freshMs || receivedAtMs - requestedAtMs >= 3000) return unavailable;
      previous = receivedAtMs;
    }

    // Use one session decoder for the whole window, including its duplicate protection.
    const [led, config, nextLed, nextConfig] = replies.map(reply => frames.decode(reply.packet));
    if (!led || led[0] !== 0x48 || !config || config[0] !== 0x44 || config[1] !== 0xff ||
        !nextLed || !nextConfig || !led.equals(nextLed) || !config.equals(nextConfig)) return unavailable;
    return {power: 'unknown', confidence: 'scene-only', sceneZero: config[7] === 0,
      matchesBaseline: bytes(baseline).every((value, i) => led[i + 1] === value)};
  }
}
