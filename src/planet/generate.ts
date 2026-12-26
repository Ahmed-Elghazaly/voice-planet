import { exp, pow, smoothstep } from '../math/detmath';
import { murmur3Words } from '../math/random';
import { clampRgb, labToLinear, mixLab, oklch, type Lab } from './color';
import { buildIcosphere, weightedQuantile } from './icosphere';
import { fbm, ridged } from './noise';
import type { PlanetTraits } from './traits';

/**
 * Traits → a finished planet mesh: positions, normals, colours, and for each
 * vertex the moment of the sentence at which it grows (for the animation).
 * Pure and deterministic: the same traits always give the same bytes.
 */

/** Highest land, as a fraction of the planet's radius (exaggerated, as on globes). */
export const LAND_RELIEF = 0.07;
/** Deepest sea floor, as a fraction of the radius. */
export const SEA_DEPTH = 0.035;
/** Ice sheets float just above the water. */
const ICE_LIFT = 0.0015;

export interface PlanetMesh {
  readonly vertexCount: number;
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  /** Linear-light sRGB per vertex. */
  readonly colors: Float32Array;
  /** Height relative to sea level, −1 (deepest) … 1 (highest). */
  readonly heights: Float32Array;
  /** Progress through the sentence (0..1) at which each vertex grows. */
  readonly birth: Float32Array;
  readonly indices: Uint32Array;
  /** The voice track lifted just above the ground, for drawing. */
  readonly trackLine: Float32Array;
  /** Measured share of the surface under water (should equal traits.oceanShare). */
  readonly oceanCoverage: number;
  /** 16 hex digits identifying these exact bytes. */
  readonly code: string;
}

interface Biomes {
  readonly soil: Lab;
  readonly highland: Lab;
  readonly lush: Lab;
  readonly dry: Lab;
  readonly sand: Lab;
  readonly rock: Lab;
  readonly snow: Lab;
  readonly ice: Lab;
  readonly shallow: Lab;
  readonly deep: Lab;
}

export function biomes(t: PlanetTraits): Biomes {
  return {
    soil: oklch(0.56, 0.055, 62),
    highland: oklch(0.6, 0.06, t.landHue + 25),
    lush: oklch(0.5, 0.12, t.landHue),
    dry: oklch(0.7, 0.08, t.landHue - 30),
    sand: oklch(0.8, 0.055, 80),
    rock: oklch(0.47, 0.03, t.landHue + 40),
    snow: oklch(0.97, 0.008, 250),
    ice: oklch(0.93, 0.025, 220),
    shallow: oklch(0.55, 0.08, t.waterHue - 15),
    deep: oklch(0.26, 0.06, t.waterHue),
  };
}

export function generatePlanet(traits: PlanetTraits, level = 7): PlanetMesh {
  const sphere = buildIcosphere(level);
  const p = sphere.positions;
  const n = p.length / 3;
  const seed = traits.seed;
  const elevation = new Float64Array(n);
  const birth = new Float32Array(n);
  const track = traits.track;
  const basins = traits.basins;

  for (let v = 0; v < n; v++) {
    const x = p[v * 3]!;
    const y = p[v * 3 + 1]!;
    const z = p[v * 3 + 2]!;

    // Continents and fine detail.
    let e = 0.32 * fbm(seed, x * 1.1, y * 1.1, z * 1.1, 5);
    const d = traits.detail;
    e += (0.05 + 0.08 * traits.roughness) * fbm(seed + 17, x * d, y * d, z * d, 4);

    // Mountains along the voice track: the ridge's height follows the pitch.
    // Taking the maximum (not the sum) of the knots keeps the crest line
    // exactly the shape of the pitch contour.
    let mountain = 0;
    let nearest = -2;
    let nearestU = 0;
    for (let k = 0; k < track.length; k++) {
      const knot = track[k]!;
      const dot = x * knot.dir[0] + y * knot.dir[1] + z * knot.dir[2];
      if (dot > nearest) {
        nearest = dot;
        nearestU = knot.u;
      }
      const chord2 = 2 - 2 * dot;
      const w = knot.width;
      if (chord2 > 9 * w * w) continue;
      const m = knot.height * exp(-chord2 / (2 * w * w));
      if (m > mountain) mountain = m;
    }
    if (mountain > 0) e += 0.9 * mountain * (0.6 + 0.55 * ridged(seed + 3, x * 3.1, y * 3.1, z * 3.1, 4));

    // Basins where the pauses were, with ragged coasts.
    let basin = 0;
    for (const b of basins) {
      const dot = x * b.dir[0] + y * b.dir[1] + z * b.dir[2];
      if (dot > nearest) {
        nearest = dot;
        nearestU = b.u;
      }
      const chord = Math.sqrt(Math.max(0, 2 - 2 * dot));
      const warp = 1 + 0.28 * fbm(seed + 41, x * 2.6, y * 2.6, z * 2.6, 3);
      const q = (chord * warp) / b.radius;
      if (q < 1) {
        const bowl = (1 - q * q) * (1 - q * q);
        if (bowl > basin) basin = bowl;
      }
    }
    e -= 1.1 * basin;
    elevation[v] = e;

    // The ground near where the voice was at moment u grows at u, with a
    // front that spreads outwards from the track.
    // A little noise breaks up the bands between knots.
    const distance = Math.sqrt(Math.max(0, 2 - 2 * nearest));
    const ragged = 0.02 * fbm(seed + 61, x * 6, y * 6, z * 6, 2);
    birth[v] = Math.min(1, Math.max(0, nearestU + 0.05 * distance + ragged));
  }

  const sea = weightedQuantile(elevation, sphere.areas, traits.oceanShare);
  let maxLand = 1e-9;
  let maxDepth = 1e-9;
  let coverage = 0;
  for (let v = 0; v < n; v++) {
    const h = elevation[v]! - sea;
    if (h > maxLand) maxLand = h;
    if (-h > maxDepth) maxDepth = -h;
    if (h <= 0) coverage += sphere.areas[v]!;
  }

  const colours = biomes(traits);
  const positions = new Float32Array(n * 3);
  const colors = new Float32Array(n * 3);
  const heights = new Float32Array(n);
  const snowLine = 0.82 - 0.35 * traits.ice;
  const capEdge = 1 - 0.42 * traits.ice; // |sin(latitude)| where the polar ice starts

  // First the shape: radius per vertex, including ice sheets floating on the sea.
  for (let v = 0; v < n; v++) {
    const y = p[v * 3 + 1]!;
    const h = elevation[v]! - sea;
    const hn = h > 0 ? h / maxLand : h / maxDepth;
    heights[v] = hn;
    let r = hn > 0 ? 1 + LAND_RELIEF * pow(hn, 1.3) : 1 + SEA_DEPTH * hn;
    if (traits.ice > 0.02 && hn <= 0) {
      const x = p[v * 3]!;
      const z = p[v * 3 + 2]!;
      const edge = capEdge + 0.05 * fbm(seed + 7, x * 4, y * 4, z * 4, 3);
      if (smoothstep(edge, edge + 0.03, Math.abs(y)) > 0.5) r = 1 + ICE_LIFT;
    }
    positions[v * 3] = p[v * 3]! * r;
    positions[v * 3 + 1] = y * r;
    positions[v * 3 + 2] = p[v * 3 + 2]! * r;
  }
  const normals = vertexNormals(positions, sphere.indices);

  // Then the colours: biome by height, moisture, slope and latitude.
  for (let v = 0; v < n; v++) {
    const x = p[v * 3]!;
    const y = p[v * 3 + 1]!;
    const z = p[v * 3 + 2]!;
    const hn = heights[v]!;
    let c: Lab;
    if (hn <= 0) {
      c = mixLab(colours.shallow, colours.deep, smoothstep(0, 0.6, -hn));
    } else {
      const moisture = 0.5 + 0.5 * fbm(seed + 99, x * 2.2, y * 2.2, z * 2.2, 3);
      const dryness = Math.min(1, Math.max(0, traits.aridity * 1.1 + (0.5 - moisture) * 0.9));
      // Steepness: 0 where the ground faces straight up, 1 on a cliff.
      const slope = 1 - (normals[v * 3]! * x + normals[v * 3 + 1]! * y + normals[v * 3 + 2]! * z);
      c = mixLab(colours.lush, colours.dry, dryness);
      c = mixLab(c, colours.soil, 0.35 * smoothstep(0.35, 0.75, moisture) * (1 - dryness));
      c = mixLab(colours.sand, c, smoothstep(0, 0.02, hn));
      c = mixLab(c, colours.highland, smoothstep(0.12, 0.35, hn));
      c = mixLab(c, colours.rock, Math.max(smoothstep(0.35, 0.7, hn), smoothstep(0.004, 0.02, slope)));
      c = mixLab(
        c,
        colours.snow,
        smoothstep(snowLine, snowLine + 0.08, hn) * (1 - 0.6 * smoothstep(0.01, 0.03, slope)),
      );
      // Fine variation in lightness, like vegetation and soil patches.
      const grain = fbm(seed + 123, x * 18, y * 18, z * 18, 3);
      c = [c[0] * (1 + 0.06 * grain), c[1], c[2]];
    }
    // Polar ice, over land and sea alike, with a wavy edge.
    if (traits.ice > 0.02) {
      const edge = capEdge + 0.05 * fbm(seed + 7, x * 4, y * 4, z * 4, 3);
      const cover = smoothstep(edge, edge + 0.03, Math.abs(y));
      if (cover > 0) c = mixLab(c, colours.ice, cover);
    }
    const rgb = clampRgb(labToLinear(c));
    colors[v * 3] = rgb[0];
    colors[v * 3 + 1] = rgb[1];
    colors[v * 3 + 2] = rgb[2];
  }

  const trackLine = new Float32Array(track.length * 3);
  track.forEach((k, i) => {
    const lift = 1 + LAND_RELIEF * 1.1;
    trackLine[i * 3] = k.dir[0] * lift;
    trackLine[i * 3 + 1] = k.dir[1] * lift;
    trackLine[i * 3 + 2] = k.dir[2] * lift;
  });

  const words = new Uint32Array(positions.length * 2 + n);
  words.set(new Uint32Array(positions.buffer), 0);
  words.set(new Uint32Array(colors.buffer), positions.length);
  words.set(new Uint32Array(birth.buffer), positions.length * 2);
  const code =
    murmur3Words(words, 0x9e3779b9).toString(16).padStart(8, '0') +
    murmur3Words(words, 0x85ebca6b).toString(16).padStart(8, '0');

  return {
    vertexCount: n,
    positions,
    normals,
    colors,
    heights,
    birth,
    indices: sphere.indices,
    trackLine,
    oceanCoverage: coverage,
    code,
  };
}

/** Area-weighted vertex normals of an indexed triangle mesh. */
export function vertexNormals(positions: Float32Array, indices: Uint32Array): Float32Array {
  const acc = new Float64Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i]! * 3;
    const b = indices[i + 1]! * 3;
    const c = indices[i + 2]! * 3;
    const ux = positions[b]! - positions[a]!;
    const uy = positions[b + 1]! - positions[a + 1]!;
    const uz = positions[b + 2]! - positions[a + 2]!;
    const vx = positions[c]! - positions[a]!;
    const vy = positions[c + 1]! - positions[a + 1]!;
    const vz = positions[c + 2]! - positions[a + 2]!;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    for (const o of [a, b, c]) {
      acc[o] = acc[o]! + nx;
      acc[o + 1] = acc[o + 1]! + ny;
      acc[o + 2] = acc[o + 2]! + nz;
    }
  }
  const out = new Float32Array(positions.length);
  for (let i = 0; i < out.length; i += 3) {
    const len = Math.sqrt(acc[i]! * acc[i]! + acc[i + 1]! * acc[i + 1]! + acc[i + 2]! * acc[i + 2]!) || 1;
    out[i] = acc[i]! / len;
    out[i + 1] = acc[i + 1]! / len;
    out[i + 2] = acc[i + 2]! / len;
  }
  return out;
}
