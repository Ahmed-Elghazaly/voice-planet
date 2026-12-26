import { toInt16, type Clip } from '../src/audio/clip';
import { rosenberg } from '../src/demo/voice';

/** A sine at `hz`, peak amplitude `amp`, as doubles. */
export function sine(hz: number, rate: number, seconds: number, amp = 0.5, phase = 0): Float64Array {
  const n = Math.round(rate * seconds);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * hz * i) / rate + phase);
  return out;
}

/** Concatenate signals. */
export function concat(...parts: Float64Array[]): Float64Array {
  const out = new Float64Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export function silence(rate: number, seconds: number): Float64Array {
  return new Float64Array(Math.round(rate * seconds));
}

/**
 * A steady, vowel-like tone: Rosenberg glottal pulses through two formant
 * resonances (F1 700 Hz, F2 1200 Hz). Its true pitch is exactly `hz`.
 */
export function steadyVowel(hz: number, rate: number, seconds: number, amp = 0.5): Float64Array {
  const n = Math.round(rate * seconds);
  const out = new Float64Array(n);
  const coeffs = [700, 1200].map((f, k) => {
    const bw = k === 0 ? 90 : 110;
    const r = Math.exp((-Math.PI * bw) / rate);
    const c = -(r * r);
    const b = 2 * r * Math.cos((2 * Math.PI * f) / rate);
    return { a: 1 - b - c, b, c, y1: 0, y2: 0 };
  });
  let prev = 0;
  let peak = 0;
  for (let i = 0; i < n; i++) {
    const phi = ((i * hz) / rate) % 1;
    const p = rosenberg(phi, 0.6);
    let x = (p - prev) * 10;
    prev = p;
    for (const r of coeffs) {
      const y = r.a * x + r.b * r.y1 + r.c * r.y2;
      r.y2 = r.y1;
      r.y1 = y;
      x = y;
    }
    out[i] = x;
    peak = Math.max(peak, Math.abs(x));
  }
  for (let i = 0; i < n; i++) out[i] = (out[i]! / peak) * amp;
  return out;
}

/** Deterministic white noise (xorshift), standard deviation `sd`. */
export function noise(rate: number, seconds: number, sd: number, seed = 1): Float64Array {
  const n = Math.round(rate * seconds);
  const out = new Float64Array(n);
  let s = seed >>> 0 || 1;
  const next = (): number => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
  for (let i = 0; i < n; i++) out[i] = (next() + next() + next() - 1.5) * 2 * sd;
  return out;
}

export function add(a: Float64Array, b: Float64Array): Float64Array {
  return a.map((v, i) => v + (b[i] ?? 0));
}

export function toClip(signal: Float64Array, rate: number): Clip {
  return { sampleRate: rate, samples: Int16Array.from(signal, (v) => toInt16(v)) };
}

export function rms(x: ArrayLike<number>, from = 0, to = x.length): number {
  let s = 0;
  for (let i = from; i < to; i++) s += x[i]! * x[i]!;
  return Math.sqrt(s / Math.max(1, to - from));
}

export function cents(a: number, b: number): number {
  return 1200 * Math.log2(a / b);
}
