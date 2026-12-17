import {bytes, freshMs, type Settings} from '../contract.js';
import type {Enrollment, Frames} from './protocol.js';

// Offline only. No transport, enrollment lookup or runtime entry point.
// A scene selection also starts with 0x41 but has a final byte of 0.
export function powerCandidate(enabled: boolean): Buffer {
  if (typeof enabled !== 'boolean') throw new TypeError('Explicit power target required');
  return Buffer.of(0x41, Number(enabled), 1);
}

type Capture = {
  device: Enrollment;
  type: number;
  firmware: string;
  frames: Frames;
  replies: readonly {packet: Buffer; requestedAtMs: number; receivedAtMs: number}[];
};

type Assessment = {power: 'unknown'} & (
  | {confidence: 'none'}
  | {confidence: 'scene-only'; sceneZero: boolean; matchesBaseline: boolean}
);

// A complete observation uses two alternating lighting and global configuration
// replies. Configuration byte 7 may be a remembered scene, even when it is zero.
export function assessPower(enrolled: Enrollment, capture: Capture, baseline: Settings, now: number): Assessment {
  const unavailable = {power: 'unknown', confidence: 'none'} as const;
  const {device, type, firmware, replies} = capture;
  if (!enrolled.id || !/^[a-f0-9]{8}$/.test(enrolled.field) || device.id !== enrolled.id ||
      device.field !== enrolled.field || type !== 0x68 || firmware !== 'v001.13' ||
      replies.length !== 4 || !Number.isSafeInteger(now)) return unavailable;

  let previous = -1;
  for (const {packet, requestedAtMs, receivedAtMs} of replies) {
    if (!Buffer.isBuffer(packet) || !Number.isSafeInteger(requestedAtMs) || !Number.isSafeInteger(receivedAtMs) ||
        requestedAtMs <= previous || receivedAtMs < requestedAtMs || receivedAtMs > now ||
        now - requestedAtMs >= freshMs || receivedAtMs - requestedAtMs >= 3000) return unavailable;
    previous = receivedAtMs;
  }

  // Use one session decoder for the whole window, including its duplicate protection.
  const [led, config, nextLed, nextConfig] = replies.map(reply => capture.frames.decode(reply.packet));
  if (!led || led[0] !== 0x48 || !config || config[0] !== 0x44 || config[1] !== 0xff ||
      !nextLed || !nextConfig || !led.equals(nextLed) || !config.equals(nextConfig)) return unavailable;
  return {power: 'unknown', confidence: 'scene-only', sceneZero: config[7] === 0,
    matchesBaseline: bytes(baseline).every((value, i) => led[i + 1] === value)};
}
