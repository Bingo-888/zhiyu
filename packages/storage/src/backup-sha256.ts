// Pure TypeScript SHA-256 and strict UTF-8 helpers shared by Web, Node and RN Hermes.
// No WebCrypto / Node crypto dependency: backup integrity must work in every runtime.

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const INITIAL = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

/** Incremental SHA-256. Feed arbitrary chunks with update(), then call digest once. */
export class Sha256 {
  private readonly state = new Uint32Array(INITIAL);
  private readonly block = new Uint8Array(64);
  private readonly words = new Uint32Array(64);
  private blockLength = 0;
  private bytesHashed = 0;
  private finished = false;

  update(data: Uint8Array): this {
    if (this.finished) throw new Error('SHA-256 digest already finalized');
    if (!(data instanceof Uint8Array)) throw new TypeError('SHA-256 input must be Uint8Array');
    let offset = 0;
    this.bytesHashed += data.length;
    if (this.blockLength > 0) {
      const take = Math.min(64 - this.blockLength, data.length);
      this.block.set(data.subarray(0, take), this.blockLength);
      this.blockLength += take;
      offset += take;
      if (this.blockLength === 64) {
        this.compress(this.block, 0);
        this.blockLength = 0;
      }
    }
    while (offset + 64 <= data.length) {
      this.compress(data, offset);
      offset += 64;
    }
    if (offset < data.length) {
      this.block.set(data.subarray(offset), 0);
      this.blockLength = data.length - offset;
    }
    return this;
  }

  digestBytes(): Uint8Array {
    if (this.finished) throw new Error('SHA-256 digest already finalized');
    this.finished = true;
    const bitHigh = Math.floor(this.bytesHashed / 0x20000000) >>> 0;
    const bitLow = (this.bytesHashed << 3) >>> 0;
    const tail = new Uint8Array(this.blockLength < 56 ? 64 : 128);
    tail.set(this.block.subarray(0, this.blockLength), 0);
    tail[this.blockLength] = 0x80;
    const lengthAt = tail.length - 8;
    tail[lengthAt] = (bitHigh >>> 24) & 0xff;
    tail[lengthAt + 1] = (bitHigh >>> 16) & 0xff;
    tail[lengthAt + 2] = (bitHigh >>> 8) & 0xff;
    tail[lengthAt + 3] = bitHigh & 0xff;
    tail[lengthAt + 4] = (bitLow >>> 24) & 0xff;
    tail[lengthAt + 5] = (bitLow >>> 16) & 0xff;
    tail[lengthAt + 6] = (bitLow >>> 8) & 0xff;
    tail[lengthAt + 7] = bitLow & 0xff;
    for (let offset = 0; offset < tail.length; offset += 64) this.compress(tail, offset);
    const out = new Uint8Array(32);
    for (let i = 0; i < 8; i += 1) {
      const word = this.state[i];
      out[i * 4] = (word >>> 24) & 0xff;
      out[i * 4 + 1] = (word >>> 16) & 0xff;
      out[i * 4 + 2] = (word >>> 8) & 0xff;
      out[i * 4 + 3] = word & 0xff;
    }
    return out;
  }

  digestHex(): string {
    return bytesToHex(this.digestBytes());
  }

  private compress(data: Uint8Array, offset: number): void {
    const w = this.words;
    for (let i = 0; i < 16; i += 1) {
      const j = offset + i * 4;
      w[i] = ((data[j] << 24) | (data[j + 1] << 16) | (data[j + 2] << 8) | data[j + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i += 1) {
      const x = w[i - 15];
      const y = w[i - 2];
      const s0 = (rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3)) >>> 0;
      const s1 = (rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10)) >>> 0;
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = this.state[0];
    let b = this.state[1];
    let c = this.state[2];
    let d = this.state[3];
    let e = this.state[4];
    let f = this.state[5];
    let g = this.state[6];
    let h = this.state[7];
    for (let i = 0; i < 64; i += 1) {
      const s1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const t1 = (h + s1 + ch + K[i] + w[i]) >>> 0;
      const s0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const t2 = (s0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    this.state[0] = (this.state[0] + a) >>> 0;
    this.state[1] = (this.state[1] + b) >>> 0;
    this.state[2] = (this.state[2] + c) >>> 0;
    this.state[3] = (this.state[3] + d) >>> 0;
    this.state[4] = (this.state[4] + e) >>> 0;
    this.state[5] = (this.state[5] + f) >>> 0;
    this.state[6] = (this.state[6] + g) >>> 0;
    this.state[7] = (this.state[7] + h) >>> 0;
  }
}

export function sha256Bytes(data: Uint8Array): Uint8Array {
  return new Sha256().update(data).digestBytes();
}

export function sha256Hex(data: Uint8Array): string {
  return new Sha256().update(data).digestHex();
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  if (typeof hex !== 'string' || hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) {
    throw new Error('Invalid hexadecimal data');
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** Strict UTF-8 encoder (throws on lone UTF-16 surrogates instead of silently replacing). */
export function utf8Encode(value: string): Uint8Array {
  if (typeof value !== 'string') throw new TypeError('UTF-8 input must be a string');
  const out: number[] = [];
  for (let i = 0; i < value.length; i += 1) {
    let code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) throw new Error('Invalid lone UTF-16 surrogate');
      code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      throw new Error('Invalid lone UTF-16 surrogate');
    }
    if (code < 0x80) out.push(code);
    else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    else if (code < 0x10000) out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    else {
      out.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return Uint8Array.from(out);
}

/** Strict UTF-8 decoder: rejects overlong forms, surrogates, out-of-range scalars and truncation. */
export function utf8Decode(bytes: Uint8Array): string {
  if (!(bytes instanceof Uint8Array)) throw new TypeError('UTF-8 input must be Uint8Array');
  let out = '';
  let pending: number[] = [];
  const flush = () => {
    if (pending.length) {
      out += String.fromCharCode(...pending);
      pending = [];
    }
  };
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i];
    let code: number;
    if (b0 <= 0x7f) {
      code = b0;
      i += 1;
    } else if (b0 >= 0xc2 && b0 <= 0xdf) {
      if (i + 1 >= bytes.length) throw new Error('Truncated UTF-8 sequence');
      const b1 = bytes[i + 1];
      if ((b1 & 0xc0) !== 0x80) throw new Error('Invalid UTF-8 continuation byte');
      code = ((b0 & 0x1f) << 6) | (b1 & 0x3f);
      i += 2;
    } else if (b0 >= 0xe0 && b0 <= 0xef) {
      if (i + 2 >= bytes.length) throw new Error('Truncated UTF-8 sequence');
      const b1 = bytes[i + 1];
      const b2 = bytes[i + 2];
      if ((b1 & 0xc0) !== 0x80 || (b2 & 0xc0) !== 0x80) throw new Error('Invalid UTF-8 continuation byte');
      if (b0 === 0xe0 && b1 < 0xa0) throw new Error('Overlong UTF-8 sequence');
      if (b0 === 0xed && b1 >= 0xa0) throw new Error('UTF-8 surrogate code point');
      code = ((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f);
      i += 3;
    } else if (b0 >= 0xf0 && b0 <= 0xf4) {
      if (i + 3 >= bytes.length) throw new Error('Truncated UTF-8 sequence');
      const b1 = bytes[i + 1];
      const b2 = bytes[i + 2];
      const b3 = bytes[i + 3];
      if ((b1 & 0xc0) !== 0x80 || (b2 & 0xc0) !== 0x80 || (b3 & 0xc0) !== 0x80) {
        throw new Error('Invalid UTF-8 continuation byte');
      }
      if (b0 === 0xf0 && b1 < 0x90) throw new Error('Overlong UTF-8 sequence');
      if (b0 === 0xf4 && b1 >= 0x90) throw new Error('UTF-8 code point out of range');
      code = ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f);
      i += 4;
    } else {
      throw new Error('Invalid UTF-8 leading byte');
    }
    if (code <= 0xffff) pending.push(code);
    else {
      code -= 0x10000;
      pending.push(0xd800 + (code >> 10), 0xdc00 + (code & 0x3ff));
    }
    if (pending.length >= 4096) flush();
  }
  flush();
  return out;
}
