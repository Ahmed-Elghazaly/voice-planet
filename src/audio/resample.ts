import { PI, sin } from '../math/detmath';

/**
 * Band-limited sample-rate conversion with a Kaiser-windowed sinc kernel.
 *
 * All analysis runs at one fixed rate ({@link ANALYSIS_RATE}), whatever rate
 * the recording was made at, so the same voice gives the same numbers on a
 * 44.1 kHz laptop and a 48 kHz phone. The kernel is tabulated once and read
 * with linear interpolation (error below −100 dB), and every step uses only
 * deterministic arithmetic.
 */

export const ANALYSIS_RATE = 16000;

/** Kernel half-width in zero crossings of the (cut-off) sinc. */
const ZERO_CROSSINGS = 48;
/** Table resolution: samples per zero crossing. */
const TABLE_RESOLUTION = 512;
/** Kaiser β; 8.0 gives about 80 dB of stop-band rejection. */
const KAISER_BETA = 8.0;
/** Pass band edge as a fraction of the lower Nyquist frequency. */
export const CUTOFF = 0.9;

/** Zeroth-order modified Bessel function of the first kind (power series). */
export function besselI0(x: number): number {
  const q = (x * x) / 4;
  let term = 1;
  let sum = 1;
  for (let k = 1; k < 200; k++) {
    term *= q / (k * k);
    sum += term;
    if (term < sum * 1e-17) break;
  }
  return sum;
}

let table: Float64Array | null = null;

/** sinc(x)·kaiser(x / Z) for x = i / TABLE_RESOLUTION, i = 0 … Z·RES (+1 guard). */
function kernelTable(): Float64Array {
  if (table) return table;
  const n = ZERO_CROSSINGS * TABLE_RESOLUTION;
  const t = new Float64Array(n + 2);
  const i0Beta = besselI0(KAISER_BETA);
  for (let i = 0; i <= n; i++) {
    const x = i / TABLE_RESOLUTION;
    const r = x / ZERO_CROSSINGS;
    const window = besselI0(KAISER_BETA * Math.sqrt(Math.max(0, 1 - r * r))) / i0Beta;
    const sinc = i === 0 ? 1 : sin(PI * x) / (PI * x);
    t[i] = sinc * window;
  }
  t[n + 1] = 0;
  table = t;
  return t;
}

/** Windowed sinc at |x| zero crossings, by table lookup. */
function kernel(t: Float64Array, x: number): number {
  const p = Math.abs(x) * TABLE_RESOLUTION;
  const i = Math.floor(p);
  if (i >= ZERO_CROSSINGS * TABLE_RESOLUTION) return 0;
  const f = p - i;
  return t[i]! + (t[i + 1]! - t[i]!) * f;
}

/**
 * Resample `input` (at `fromRate`) to `toRate`. Output sample n sits at time
 * n / toRate exactly; the output has round(length · toRate / fromRate) samples.
 */
export function resample(input: Float64Array, fromRate: number, toRate: number): Float64Array {
  if (!(fromRate > 0) || !(toRate > 0)) throw new RangeError('sample rates must be positive');
  if (fromRate === toRate) return input.slice();
  const t = kernelTable();
  const outLength = Math.round((input.length * toRate) / fromRate);
  const out = new Float64Array(outLength);
  // Cut-off relative to the input rate, and the kernel's reach in input samples.
  const scale = CUTOFF * Math.min(1, toRate / fromRate);
  const reach = ZERO_CROSSINGS / scale;
  const last = input.length - 1;
  for (let n = 0; n < outLength; n++) {
    const centre = (n * fromRate) / toRate;
    const lo = Math.max(0, Math.ceil(centre - reach));
    const hi = Math.min(last, Math.floor(centre + reach));
    let sum = 0;
    for (let k = lo; k <= hi; k++) sum += input[k]! * kernel(t, (centre - k) * scale);
    out[n] = sum * scale;
  }
  return out;
}
