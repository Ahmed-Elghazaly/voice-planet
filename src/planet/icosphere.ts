/**
 * A geodesic sphere: an icosahedron whose triangles are split into four,
 * `level` times, with every new vertex pushed out onto the unit sphere.
 * Vertices are spread almost evenly (unlike a latitude/longitude sphere,
 * which crowds them at the poles), so terrain looks the same everywhere.
 *
 * Level n has 10·4ⁿ + 2 vertices and 20·4ⁿ triangles.
 */

export interface Icosphere {
  /** x, y, z per vertex, on the unit sphere. */
  readonly positions: Float64Array;
  /** Three vertex indices per triangle, counter-clockwise seen from outside. */
  readonly indices: Uint32Array;
  /** Share of the sphere's surface each vertex stands for (sums to 1). */
  readonly areas: Float64Array;
}

export function vertexCount(level: number): number {
  return 10 * 4 ** level + 2;
}

export function buildIcosphere(level: number): Icosphere {
  if (!Number.isInteger(level) || level < 0 || level > 8) throw new RangeError('level must be 0…8');
  const t = (1 + Math.sqrt(5)) / 2;
  const verts: number[] = [];
  const push = (x: number, y: number, z: number): number => {
    const len = Math.sqrt(x * x + y * y + z * z);
    verts.push(x / len, y / len, z / len);
    return verts.length / 3 - 1;
  };
  for (const [x, y, z] of [
    [-1, t, 0],
    [1, t, 0],
    [-1, -t, 0],
    [1, -t, 0],
    [0, -1, t],
    [0, 1, t],
    [0, -1, -t],
    [0, 1, -t],
    [t, 0, -1],
    [t, 0, 1],
    [-t, 0, -1],
    [-t, 0, 1],
  ] as const) {
    push(x, y, z);
  }
  let faces: number[] = [
    0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8, 3, 9, 4, 3, 4, 2,
    3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1,
  ];

  for (let l = 0; l < level; l++) {
    const cache = new Map<number, number>();
    const midpoint = (a: number, b: number): number => {
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      const key = lo * 4194304 + hi;
      const hit = cache.get(key);
      if (hit !== undefined) return hit;
      const index = push(
        verts[lo * 3]! + verts[hi * 3]!,
        verts[lo * 3 + 1]! + verts[hi * 3 + 1]!,
        verts[lo * 3 + 2]! + verts[hi * 3 + 2]!,
      );
      cache.set(key, index);
      return index;
    };
    const next: number[] = [];
    for (let i = 0; i < faces.length; i += 3) {
      const a = faces[i]!;
      const b = faces[i + 1]!;
      const c = faces[i + 2]!;
      const ab = midpoint(a, b);
      const bc = midpoint(b, c);
      const ca = midpoint(c, a);
      next.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca);
    }
    faces = next;
  }

  const positions = Float64Array.from(verts);
  const indices = Uint32Array.from(faces);
  const areas = new Float64Array(positions.length / 3);
  let total = 0;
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
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    const area = Math.sqrt(cx * cx + cy * cy + cz * cz) / 2;
    total += area;
    areas[indices[i]!] = areas[indices[i]!]! + area / 3;
    areas[indices[i + 1]!] = areas[indices[i + 1]!]! + area / 3;
    areas[indices[i + 2]!] = areas[indices[i + 2]!]! + area / 3;
  }
  for (let i = 0; i < areas.length; i++) areas[i] = areas[i]! / total;
  return { positions, indices, areas };
}

/**
 * The value below which a share `fraction` of the surface lies, weighting
 * each vertex by its area. This is how sea level is set so that the oceans
 * cover exactly the intended share of the planet.
 */
export function weightedQuantile(values: Float64Array, weights: Float64Array, fraction: number): number {
  const n = values.length;
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  // Sort by value, then index, so ties break the same way everywhere.
  order.sort((a, b) => values[a]! - values[b]! || a - b);
  const target = Math.min(1, Math.max(0, fraction));
  let acc = 0;
  for (let k = 0; k < n; k++) {
    const i = order[k]!;
    const next = acc + weights[i]!;
    if (next >= target) {
      // Between this vertex and the next one up.
      const j = order[Math.min(n - 1, k + 1)]!;
      return (values[i]! + values[j]!) / 2;
    }
    acc = next;
  }
  return values[order[n - 1]!]!;
}
