// Telink framing per vik-pfqld/blisslights-telink-ha, revision 4469d77. See apps/blisslights-mac/NOTICE.
import {createCipheriv, randomBytes, randomInt, timingSafeEqual} from 'node:crypto';

export type Enrollment = {id: string; field: string};
export function selectTarget<T extends {id: string; data: Buffer}>(seen: T[], enrolled: Enrollment): T {
  const candidates = seen.filter(({data}) => [8,35].includes(data.length) && data.readUInt32BE() === 0x11021102);
  const match = candidates[0];
  if (!match || candidates.some(({id, data}) => id !== enrolled.id || data.toString('hex', 4, 8) !== enrolled.field))
    throw new Error('No unique enrolled projector');
  return match;
}

export function sequence(seed = randomInt(1, 0x1000000)): () => number {
  let value = seed;
  return () => {
    const current = value;
    value = value === 0xffffff ? 1 : value + 1;
    return current;
  };
}

function block(key: Buffer, value: Buffer): Buffer {
  const cipher = createCipheriv('aes-128-ecb', Buffer.from(key).reverse(), null);
  cipher.setAutoPadding(false);
  return Buffer.concat([cipher.update(Buffer.from(value).reverse()), cipher.final()]).reverse();
}
function pad(data: Buffer): Buffer {
  const result = Buffer.alloc(16);
  data.copy(result);
  return result;
}
function xor(left: Buffer, right: Buffer): Buffer {
  const out = Buffer.from(left);
  for (let i = 0; i < out.length; i++) out[i] = left.readUInt8(i) ^ right.readUInt8(i);
  return out;
}
export function login(name: string, password: string, nonce = randomBytes(8)) {
  const base = xor(pad(Buffer.from(name)), pad(Buffer.from(password)));
  const proof = (challenge: Buffer) => block(pad(challenge), base).subarray(0, 8);
  return {
    request: Buffer.concat([Buffer.of(12), nonce, proof(nonce)]),
    verify(reply: Buffer): Buffer {
      const challenge = reply.subarray(1, 9);
      if (reply.length < 17 || reply[0] !== 13 || !timingSafeEqual(proof(challenge), reply.subarray(9, 17)))
        throw new Error('Session refused');
      return block(base, Buffer.concat([nonce, challenge]));
    },
  };
}

export class Frames {
  readonly #seen = new Set<string>();
  constructor(private readonly key: Buffer, private readonly field: Buffer, private readonly next = sequence()) {}
  #tag(iv: Buffer, data: Buffer): Buffer {
    const start = block(this.key, pad(Buffer.concat([iv, Buffer.of(data.length)])));
    return block(this.key, xor(start, pad(data))).subarray(0, 2);
  }
  #mask(iv: Buffer, data: Buffer): Buffer {
    return xor(data, block(this.key, pad(Buffer.concat([Buffer.of(0), iv]))));
  }
  encode(request: Buffer): Buffer {
    const seq = Buffer.alloc(3);
    seq.writeUIntLE(this.next(), 0, 3);
    const iv = Buffer.concat([this.field, Buffer.of(1), seq]);
    const data = Buffer.concat([Buffer.of(0,0,0xf0,0x11,2), request], 15);
    return Buffer.concat([seq, this.#tag(iv, data), this.#mask(iv, data)]);
  }
  decode(packet: Buffer): Buffer | undefined {
    if (packet.length !== 20) return;
    const header = packet.subarray(0, 5);
    const id = header.toString('hex');
    if (this.#seen.has(id)) return;
    const iv = Buffer.concat([this.field.subarray(0, 3), header]);
    const body = this.#mask(iv, packet.subarray(7));
    if (!timingSafeEqual(this.#tag(iv, body), packet.subarray(5, 7)) || body.readUIntBE(0, 3) !== 0xea1102) return;
    this.#seen.add(id);
    return body.subarray(3);
  }
}
