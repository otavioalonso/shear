import { Vector3 } from 'three'
import { createNoise } from './noise'
import { seedRandom } from './random'

/**
 * Impact craters on a small body.
 *
 * Sizes: on small airless bodies the cumulative number of craters wider than
 * D per unit area follows a power law close to N(>D) = c·D⁻² (crater
 * equilibrium, Gault 1970; e.g. Eros, Itokawa, the lunar highlands at small
 * sizes). Positions are uniform on the sphere; overlaps are allowed, as on
 * real surfaces.
 *
 * Shape: a fresh simple crater is a bowl about 0.2 D deep with a raised rim
 * about 0.04 D high (Pike 1977); the ejecta blanket thins as (r/R)⁻³ outside
 * the rim (McGetchin et al. 1973), cut off at two radii; the rim crest is
 * rounded over ±20 % of the radius. Craters soften with age (diffusive
 * degradation): each has a freshness f in (0, 1] that scales its depth and
 * rim. Diffusion erases a crater in a time proportional to D², so small
 * craters are almost all old and shallow, and fresh ones are mostly large
 * (Fassett & Thomson 2014). Craters add to the noise terrain (superposition: a new
 * crater does not erase an old one, a simplification).
 *
 * Fresh craters also expose unweathered regolith, brighter and less red than
 * the space-weathered surface (e.g. Itokawa, Eros), or the ice beneath the
 * soil: on the walls, where slides keep it bare, and in rays outside, thrown
 * out in clumps, not evenly (Melosh 1989, ch. 6): see `freshness`.
 */

export interface CraterParams {
  density: number        // c in N(>D) = c·D⁻², per m² (dimensionless with D in m)
  minDiameter: number    // m
  maxDiameter: number    // m
  /**
   * Simple-to-complex transition diameter (m). Above it craters collapse into
   * shallow complex craters whose depth grows only as D^0.3 (Pike 1980;
   * icy bodies: Schenk 2002). It scales as 1/g: about 18 km on the Moon,
   * about 10 km on a Pluto-sized icy world. Absent: every crater is simple.
   */
  transitionDiameter?: number
}

export interface Crater {
  x: number, y: number, z: number   // unit vector of the centre
  radius: number                    // m (rim radius, D / 2)
  depth: number                     // m below the surroundings at the centre
  rim: number                       // m above the surroundings at the rim
  fresh: number                     // 0..1
}

const DEPTH_RATIO = 0.2
const RIM_RATIO = 0.04
const REACH = 2 // ejecta extends to 2 rim radii

// Cube-sphere cells (gnomonic) for fast lookup of the craters near a point.
const N = 48
function cellOf(x: number, y: number, z: number): number {
  const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z)
  let face: number, a: number, b: number
  if (ax >= ay && ax >= az) { face = x > 0 ? 0 : 1; a = y / ax; b = z / ax }
  else if (ay >= az) { face = y > 0 ? 2 : 3; a = x / ay; b = z / ay }
  else { face = z > 0 ? 4 : 5; a = x / az; b = y / az }
  const i = Math.min(N - 1, Math.floor(((a + 1) / 2) * N))
  const j = Math.min(N - 1, Math.floor(((b + 1) / 2) * N))
  return (face * N + i) * N + j
}

export interface CraterField {
  count: number
  /** Every crater (unit-vector centre, sizes in m). */
  craters: readonly Crater[]
  /** Height (m) the craters add at a unit direction. */
  height(x: number, y: number, z: number): number
  /** Freshness of the surface (0 weathered, 1 fresh) at a unit direction. */
  freshness(x: number, y: number, z: number): number
  /** Upper bound on the height the craters can add. */
  maxRise: number
}

export function createCraters(bodyRadius: number, seed: string, p: CraterParams): CraterField {
  const rng = seedRandom(`${seed}:craters`)
  const area = 4 * Math.PI * bodyRadius * bodyRadius
  const count = Math.round(p.density * area * (p.minDiameter ** -2 - p.maxDiameter ** -2))
  const craters: Crater[] = []
  const cells: number[][] = Array.from({ length: 6 * N * N }, () => [])
  const cellAngle = (Math.PI / 2) / N
  const v = new Vector3()
  const e1 = new Vector3()
  const e2 = new Vector3()
  for (let k = 0; k < count; k++) {
    // Truncated power law: N(>D) ∝ D⁻² − Dmax⁻², inverted.
    const u = rng()
    const D = 1 / Math.sqrt(p.minDiameter ** -2 - u * (p.minDiameter ** -2 - p.maxDiameter ** -2))
    // Uniform on the sphere.
    const zz = 2 * rng() - 1
    const phi = 2 * Math.PI * rng()
    const s = Math.sqrt(1 - zz * zz)
    const c: Crater = { x: s * Math.cos(phi), y: zz, z: s * Math.sin(phi), radius: D / 2, depth: 0, rim: 0, fresh: 0 }
    // Degradation time ∝ D²: below ~30 m almost every crater is degraded.
    c.fresh = 0.1 + 0.9 * rng() ** (2 * Math.max(1, (30 / D) ** 2))
    // Complex craters: depth and rim grow as D^0.3 above the transition.
    const Dt = p.transitionDiameter ?? Infinity
    const scale = D <= Dt ? D : Dt * (D / Dt) ** 0.3
    c.depth = DEPTH_RATIO * scale * c.fresh
    c.rim = RIM_RATIO * scale * c.fresh
    craters.push(c)
    // Register in every cell the crater can reach, by sampling its cap.
    const reach = (REACH * c.radius) / bodyRadius // rad
    v.set(c.x, c.y, c.z)
    e1.set(Math.abs(c.y) < 0.9 ? 0 : 1, Math.abs(c.y) < 0.9 ? 1 : 0, 0).cross(v).normalize()
    e2.crossVectors(v, e1)
    // The gnomonic cells shrink towards a cube face's edges (to a half) and corners (to a third): step finer than the
    // smallest, or a crater is missing from some of the cells it reaches and ends there in a cliff.
    const step = cellAngle / 4
    const n = Math.ceil(reach / step)
    const seen = new Set<number>()
    for (let i = -n; i <= n; i++) {
      for (let j = -n; j <= n; j++) {
        const a = i * step, b = j * step
        if (a * a + b * b > (reach + step) ** 2) continue
        const x = c.x + a * e1.x + b * e2.x, y = c.y + a * e1.y + b * e2.y, z = c.z + a * e1.z + b * e2.z
        const cell = cellOf(x, y, z)
        if (!seen.has(cell)) { seen.add(cell); cells[cell].push(k) }
      }
    }
  }

  // Bowl inside, ejecta outside, blended smoothly across the crest.
  const bowl = (c: Crater, r: number) => (c.depth + c.rim) * r * r - c.depth
  const ejecta = (c: Crater, r: number) => (c.rim * (Math.max(r, 0.5) ** -3 - REACH ** -3)) / (1 - REACH ** -3)
  const CREST = 0.2
  const profile = (c: Crater, r: number) => {
    if (r <= 1 - CREST) return bowl(c, r)
    if (r >= 1 + CREST) return ejecta(c, r)
    const t = (r - (1 - CREST)) / (2 * CREST)
    const w = t * t * (3 - 2 * t)
    return (1 - w) * bowl(c, r) + w * ejecta(c, r)
  }

  const Dt = p.transitionDiameter ?? Infinity
  const maxRim = RIM_RATIO * (p.maxDiameter <= Dt ? p.maxDiameter : Dt * (p.maxDiameter / Dt) ** 0.3)
  const maxRise = 2.5 * maxRim

  function height(x: number, y: number, z: number): number {
    let h = 0
    for (const k of cells[cellOf(x, y, z)]) {
      const c = craters[k]
      const dx = x - c.x, dy = y - c.y, dz = z - c.z
      const r = (bodyRadius * Math.sqrt(dx * dx + dy * dy + dz * dz)) / c.radius
      if (r >= REACH) continue
      h += profile(c, r)
    }
    // Stacked rims are rare; bound them so the terrain has a known ceiling.
    return Math.min(h, maxRise)
  }

  const clumps = createNoise(`${seed}:rays`)

  function freshness(x: number, y: number, z: number): number {
    let f = 0
    for (const k of cells[cellOf(x, y, z)]) {
      const c = craters[k]
      if (c.fresh < 0.7) continue
      const dx = x - c.x, dy = y - c.y, dz = z - c.z
      const r = (bodyRadius * Math.sqrt(dx * dx + dy * dy + dz * dz)) / c.radius
      if (r >= REACH) continue
      // Walls bare, floor half buried by what slid down; outside, rays: clumps by direction, drawn out along it.
      let w = 0.35 + 0.65 * Math.min(1, Math.max(0, (r - 0.45) / 0.25))
      if (r > 1) {
        const s = bodyRadius / (c.radius * r), q = 3.2, n = clumps(dx * s * q + k, dy * s * q, dz * s * q + 0.6 * r) + 0.5 * clumps(dx * s * 9, dy * s * 9 + k, dz * s * 9 + r)
        w = (1 - (r - 1) / (REACH - 1)) ** 1.5 * (0.2 + 0.8 * Math.min(1, Math.max(0, 0.5 + 1.8 * n)))
        w = Math.min(w, 1)
      }
      f = Math.max(f, w * (c.fresh - 0.7) / 0.3)
    }
    return f
  }

  return { count, craters, height, freshness, maxRise }
}
