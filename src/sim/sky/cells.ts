import { Vector3 } from 'three'

/**
 * Small patches of the sky for the simulated deep sky: a gnomonic cube,
 * each face cut into 1024 × 1024 cells (about 5′ on a side at a face's
 * centre). Everything faint is generated cell by cell from the universe's
 * seed, so a field holds the same objects whoever looks, in whatever order,
 * at whatever depth.
 */
export const CELL_LEVEL = 10

const FACES: [Vector3, Vector3, Vector3][] = ([[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const).map(c => {
  const n = new Vector3(...c)
  const u = Math.abs(n.z) > 0.5 ? new Vector3(1, 0, 0) : new Vector3(0, 0, 1)
  return [n, u, n.clone().cross(u)]
})

export interface DeepCell {
  key: string
  centre: Vector3
  solidAngle: number // sr
  /** A point of the cell, uniform in solid angle, from two uniform numbers a generator supplies. */
  place(rng: () => number): Vector3
}

/** Unit vector at (a, b) on a cube face; a and b run from −1 to 1. */
const dirOf = (face: number, a: number, b: number) => {
  const [n, u, v] = FACES[face]
  return n.clone().addScaledVector(u, a).addScaledVector(v, b).normalize()
}

/** The solid angle between the face's axes and (x, y): ∫∫ (1 + x² + y²)^(−3/2). */
const corner = (x: number, y: number) => Math.atan((x * y) / Math.sqrt(1 + x * x + y * y))

/** The cells that a cone (unit vector, radius in rad) touches. */
export function cellsInCone(centre: Vector3, radius: number, level = CELL_LEVEL): DeepCell[] {
  const out: DeepCell[] = []
  const visit = (face: number, i: number, j: number, l: number) => {
    const n = 2 ** l
    const a0 = -1 + (2 * i) / n, a1 = -1 + (2 * (i + 1)) / n, b0 = -1 + (2 * j) / n, b1 = -1 + (2 * (j + 1)) / n
    const c = dirOf(face, (a0 + a1) / 2, (b0 + b1) / 2)
    let reach = 0 // to the farthest corner
    for (const a of [a0, a1]) for (const b of [b0, b1]) reach = Math.max(reach, c.angleTo(dirOf(face, a, b)))
    if (c.angleTo(centre) > radius + reach) return
    if (l < level) {
      for (const di of [0, 1]) for (const dj of [0, 1]) visit(face, 2 * i + di, 2 * j + dj, l + 1)
      return
    }
    // Across a cell this small the area element varies by at most a few
    // parts in 1000: accept against its largest value, near the face's centre.
    const am = Math.max(a0, Math.min(0, a1)), bm = Math.max(b0, Math.min(0, b1))
    const most = (1 + am * am + bm * bm) ** -1.5
    out.push({
      key: `${face}.${i}.${j}`,
      centre: c,
      solidAngle: corner(a1, b1) - corner(a0, b1) - corner(a1, b0) + corner(a0, b0),
      place(rng) {
        for (;;) {
          const a = a0 + (a1 - a0) * rng(), b = b0 + (b1 - b0) * rng()
          if (rng() * most <= (1 + a * a + b * b) ** -1.5) return dirOf(face, a, b)
        }
      },
    })
  }
  for (let f = 0; f < 6; f++) visit(f, 0, 0, 0)
  return out
}
