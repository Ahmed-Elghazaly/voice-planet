import { cos, PI, sin, TAU } from '../math/detmath';

/**
 * In-place iterative radix-2 FFT with deterministic twiddle factors, plus the
 * helpers the spectral analysis needs. Sizes must be powers of two.
 */
export class FFT {
  readonly size: number;
  private readonly cosTable: Float64Array;
  private readonly sinTable: Float64Array;
  private readonly reversed: Uint32Array;
  private readonly re: Float64Array;
  private readonly im: Float64Array;

  constructor(size: number) {
    if (!Number.isInteger(size) || size < 2 || (size & (size - 1)) !== 0) {
      throw new RangeError('FFT size must be a power of two ≥ 2');
    }
    this.size = size;
    const half = size >> 1;
    this.cosTable = new Float64Array(half);
    this.sinTable = new Float64Array(half);
    for (let i = 0; i < half; i++) {
      this.cosTable[i] = cos((TAU * i) / size);
      this.sinTable[i] = -sin((TAU * i) / size);
    }
    let bits = 0;
    while (1 << bits < size) bits++;
    this.reversed = new Uint32Array(size);
    for (let i = 0; i < size; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      this.reversed[i] = r;
    }
    this.re = new Float64Array(size);
    this.im = new Float64Array(size);
  }

  /**
   * Power spectrum |X[k]|² for k = 0 … size/2 of a real frame (already
   * windowed). Returns a new array of size/2 + 1 values.
   */
  powerSpectrum(frame: ArrayLike<number>): Float64Array {
    const n = this.size;
    const re = this.re;
    const im = this.im;
    for (let i = 0; i < n; i++) {
      re[this.reversed[i]!] = i < frame.length ? frame[i]! : 0;
      im[i] = 0;
    }
    this.transform();
    const out = new Float64Array((n >> 1) + 1);
    for (let k = 0; k < out.length; k++) out[k] = re[k]! * re[k]! + im[k]! * im[k]!;
    return out;
  }

  private transform(): void {
    const n = this.size;
    const re = this.re;
    const im = this.im;
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1;
      const step = n / len;
      for (let start = 0; start < n; start += len) {
        for (let j = 0; j < half; j++) {
          const wr = this.cosTable[j * step]!;
          const wi = this.sinTable[j * step]!;
          const a = start + j;
          const b = a + half;
          const tr = re[b]! * wr - im[b]! * wi;
          const ti = re[b]! * wi + im[b]! * wr;
          re[b] = re[a]! - tr;
          im[b] = im[a]! - ti;
          re[a] = re[a]! + tr;
          im[a] = im[a]! + ti;
        }
      }
    }
  }
}

/** Periodic Hann window (the right choice for spectral analysis with overlap). */
export function hann(size: number): Float64Array {
  const w = new Float64Array(size);
  for (let i = 0; i < size; i++) w[i] = 0.5 - 0.5 * cos((2 * PI * i) / size);
  return w;
}
