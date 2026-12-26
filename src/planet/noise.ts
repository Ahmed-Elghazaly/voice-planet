import { hashInts } from '../math/random';

/**
 * Seeded 3D gradient noise (Perlin's "improved noise", 2002) and fractal
 * sums of it. Lattice gradients come from an integer hash instead of a
 * permutation table, so any seed gives an independent field, and only exact
 * arithmetic is used, so a seed draws the same terrain in every browser.
 */

// The 12 edge midpoints of a cube: Perlin's improved gradient set.
const GRADIENTS = [
  [1, 1, 0],
  [-1, 1, 0],
  [1, -1, 0],
  [-1, -1, 0],
  [1, 0, 1],
  [-1, 0, 1],
  [1, 0, -1],
  [-1, 0, -1],
  [0, 1, 1],
  [0, -1, 1],
  [0, 1, -1],
  [0, -1, -1],
] as const;

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function grad(seed: number, ix: number, iy: number, iz: number, x: number, y: number, z: number): number {
  const g = GRADIENTS[hashInts(ix, iy, iz, seed) % 12]!;
  return g[0] * x + g[1] * y + g[2] * z;
}

/** Gradient noise in roughly −1..1 (exactly 0 at lattice points). */
export function noise3(seed: number, x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const u = fade(fx);
  const v = fade(fy);
  const w = fade(fz);
  const n000 = grad(seed, ix, iy, iz, fx, fy, fz);
  const n100 = grad(seed, ix + 1, iy, iz, fx - 1, fy, fz);
  const n010 = grad(seed, ix, iy + 1, iz, fx, fy - 1, fz);
  const n110 = grad(seed, ix + 1, iy + 1, iz, fx - 1, fy - 1, fz);
  const n001 = grad(seed, ix, iy, iz + 1, fx, fy, fz - 1);
  const n101 = grad(seed, ix + 1, iy, iz + 1, fx - 1, fy, fz - 1);
  const n011 = grad(seed, ix, iy + 1, iz + 1, fx, fy - 1, fz - 1);
  const n111 = grad(seed, ix + 1, iy + 1, iz + 1, fx - 1, fy - 1, fz - 1);
  const x00 = n000 + u * (n100 - n000);
  const x10 = n010 + u * (n110 - n010);
  const x01 = n001 + u * (n101 - n001);
  const x11 = n011 + u * (n111 - n011);
  const y0 = x00 + v * (x10 - x00);
  const y1 = x01 + v * (x11 - x01);
  return y0 + w * (y1 - y0);
}

/**
 * Fractional Brownian motion: octaves of noise at doubling frequency and
 * `gain`-scaled amplitude, normalised to roughly −1..1.
 */
export function fbm(seed: number, x: number, y: number, z: number, octaves: number, gain = 0.5): number {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let f = 1;
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise3(seed + o * 1013, x * f, y * f, z * f);
    norm += amp;
    amp *= gain;
    f *= 2.03; // not exactly 2, so octaves don't line up on the lattice
  }
  return sum / norm;
}

/**
 * Ridged multifractal: sharp crests where the noise crosses zero, the
 * classic look of mountain ranges. Result in 0..1.
 */
export function ridged(seed: number, x: number, y: number, z: number, octaves: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let f = 1;
  let weight = 1;
  for (let o = 0; o < octaves; o++) {
    let n = 1 - Math.abs(noise3(seed + o * 7919, x * f, y * f, z * f));
    n *= n;
    n *= weight;
    weight = Math.min(1, Math.max(0, n * 2));
    sum += n * amp;
    norm += amp;
    amp *= 0.5;
    f *= 2.07;
  }
  return sum / norm;
}
