/**
 * Hashing and seeded randomness. Everything here is integer arithmetic
 * (`Math.imul`, shifts, xor), which is exact in every JavaScript engine.
 */

/** MurmurHash3's 32-bit finaliser: a fast, well-mixed integer hash. */
export function mix32(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Hash two to four integers into one 32-bit value. */
export function hashInts(a: number, b = 0, c = 0, d = 0): number {
  let h = mix32(a ^ 0x9e3779b9);
  h = mix32(h ^ Math.imul(b | 0, 0x27d4eb2f));
  h = mix32(h ^ Math.imul(c | 0, 0x165667b1));
  h = mix32(h ^ Math.imul(d | 0, 0x9e3779b1));
  return h;
}

/**
 * MurmurHash3 (x86, 32-bit) over the bytes of a 16-bit PCM buffer, so the
 * fingerprint of a recording does not depend on the platform's byte order.
 */
export function murmur3Int16(samples: Int16Array, seed: number): number {
  let h = seed >>> 0;
  const c1 = 0xcc9e2d51;
  const c2 = 0x1b873593;
  const n = samples.length;
  let i = 0;
  // Two little-endian 16-bit samples make one 32-bit block.
  for (; i + 1 < n; i += 2) {
    let k = (samples[i]! & 0xffff) | ((samples[i + 1]! & 0xffff) << 16);
    k = Math.imul(k, c1);
    k = (k << 15) | (k >>> 17);
    k = Math.imul(k, c2);
    h ^= k;
    h = (h << 13) | (h >>> 19);
    h = (Math.imul(h, 5) + 0xe6546b64) | 0;
  }
  if (i < n) {
    let k = samples[i]! & 0xffff;
    k = Math.imul(k, c1);
    k = (k << 15) | (k >>> 17);
    k = Math.imul(k, c2);
    h ^= k;
  }
  h ^= n * 2;
  return mix32(h);
}

/** A 64-bit fingerprint as 16 lowercase hex digits (two independent 32-bit hashes). */
export function fingerprint(samples: Int16Array, sampleRate: number): string {
  const a = murmur3Int16(samples, sampleRate >>> 0);
  const b = murmur3Int16(samples, mix32(sampleRate ^ 0x5bd1e995));
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

/** sfc32: small, fast, and passes PractRand to 2^40 bytes. Returns values in [0, 1). */
export class Random {
  private a: number;
  private b: number;
  private c: number;
  private d: number;

  constructor(seed: number) {
    this.a = mix32(seed ^ 0xdeadbeef);
    this.b = mix32(seed ^ 0x41c64e6d);
    this.c = mix32(seed ^ 0x6c078965);
    this.d = 1;
    for (let i = 0; i < 12; i++) this.nextUint32();
  }

  nextUint32(): number {
    const t = (((this.a + this.b) | 0) + this.d) | 0;
    this.d = (this.d + 1) | 0;
    this.a = this.b ^ (this.b >>> 9);
    this.b = (this.c + (this.c << 3)) | 0;
    this.c = (this.c << 21) | (this.c >>> 11);
    this.c = (this.c + t) | 0;
    return t >>> 0;
  }

  /** Uniform in [0, 1). Exact: a 32-bit integer divided by 2^32. */
  next(): number {
    return this.nextUint32() / 4294967296;
  }

  range(lo: number, hi: number): number {
    return lo + (hi - lo) * this.next();
  }

  /** Integer in [lo, hi]. */
  int(lo: number, hi: number): number {
    return lo + Math.floor(this.next() * (hi - lo + 1));
  }

  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length)]!;
  }
}

/** MurmurHash3 (x86, 32-bit) over 32-bit words, e.g. the bits of a Float32Array. */
export function murmur3Words(words: Uint32Array, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < words.length; i++) {
    let k = Math.imul(words[i]!, 0xcc9e2d51);
    k = (k << 15) | (k >>> 17);
    k = Math.imul(k, 0x1b873593);
    h ^= k;
    h = (h << 13) | (h >>> 19);
    h = (Math.imul(h, 5) + 0xe6546b64) | 0;
  }
  h ^= words.length * 4;
  return mix32(h);
}
