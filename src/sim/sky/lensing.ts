import { Vector3 } from 'three'
import { ARCSEC, DEG } from '../astro/constants'
import { radecToVector } from '../astro/frames'
import { C_KMS, angularDistance, criticalSurfaceDensity } from '../cosmology/distances'
import { haloShape, massFraction, surfaceDensity, type HaloShape } from '../cosmology/nfw'
import { contentHash } from '../hash'
import { gaussian, poisson, seedRandom } from '../random'
import { LENS_CLUSTERS, haloOf, type LensCluster } from './clusters'
import { GALAXY_DEPTH, galaxiesInCone, galaxyMagnitude, morphology, type SkyGalaxy } from './galaxies'
import { inPatch } from './patch'
import { galaxyColour } from './photometry'
import { matterLens } from './structure'

/**
 * Galaxies as they are seen: with the rich clusters among them, and
 * everything behind a cluster displaced, magnified and stretched by its
 * gravity (Schneider, Kochanek & Wambsganss 2006, part 1).
 *
 * A thin, round lens with convergence κ (surface density over the critical
 * one) moves light at θ from its centre inwards by θ κ̄(θ), κ̄ the mean inside
 * θ, so a galaxy at β is seen where β = θ (1 − κ̄). There the shear is
 * γ = κ̄ − κ, along the circle; shapes change by the reduced shear
 * g = γ / (1 − κ), and brightness by 1 / ((1 − κ)² − γ²), since a surface
 * looks as bright as before but larger.
 *
 * In the survey's patch of the sky all the matter on the way does the same,
 * weakly (structure.ts); elsewhere that is left out: 1 % of stretch, at random.
 *
 * Left out: the second, inner images (within the Einstein radius, half an
 * arcminute, where the cluster's own galaxies outshine them); arcs are
 * drawn straight; galaxies too faint for the list that magnification would
 * lift into it.
 */

/** rad: how far from a cluster's centre its lensing is followed. Beyond, the shear is under 0.3 %. */
const REACH = 0.75 * DEG
/** rad: farther than any galaxy is displaced (the largest Einstein radii are under 1′). */
const SHIFT = 90 * ARCSEC
/** Next to the Einstein ring magnification has no bound for a point; a galaxy's size sets one. */
const MOST = 30

interface Lens { cluster: LensCluster, unit: Vector3, east: Vector3, north: Vector3, shape: HaloShape, dl: number }
const lenses: Lens[] = LENS_CLUSTERS.map(cluster => {
  const unit = radecToVector(cluster.ra * DEG, cluster.dec * DEG)
  const a = cluster.ra * DEG, east = new Vector3(-Math.sin(a), Math.cos(a), 0)
  return { cluster, unit, east, north: unit.clone().cross(east), shape: haloShape(haloOf(cluster)), dl: angularDistance(0, cluster.redshift) }
})

/** Critical surface densities by redshift, in steps of 0.01 and linear between: worked out once for each lens. */
const criticalTables = new Map<string, Float64Array>()
function strength(l: Lens, zs: number): number {
  let t = criticalTables.get(l.cluster.name)
  if (!t) {
    t = Float64Array.from({ length: 701 }, (_, k) => 1 / criticalSurfaceDensity(l.cluster.redshift, k / 100))
    criticalTables.set(l.cluster.name, t)
  }
  const u = Math.min(699.999, zs * 100), k = Math.floor(u)
  return l.shape.rhos * l.shape.rs * (t[k] + (u - k) * (t[k + 1] - t[k]))
}

/** Convergence and shear (along the circle) of a cluster at `theta` (rad) from its centre, for light from redshift zs. */
export function lensAt(cluster: LensCluster, theta: number, zs: number): { kappa: number, gamma: number } {
  const l = lenses.find(q => q.cluster === cluster)!
  const s = strength(l, zs), { at, mean } = surfaceDensity((theta * l.dl) / l.shape.rs)
  return { kappa: s * at, gamma: s * (mean - at) }
}

/** Where a galaxy really at `beta` (rad) from the centre is seen (its outer image). */
export function imageOf(cluster: LensCluster, beta: number, zs: number): number {
  const l = lenses.find(q => q.cluster === cluster)!, s = strength(l, zs)
  if (s <= 0) return beta
  let lo = beta, hi = beta + SHIFT
  for (let k = 0; k < 40; k++) {
    const t = (lo + hi) / 2
    if (t * (1 - s * surfaceDensity((t * l.dl) / l.shape.rs).mean) < beta) lo = t; else hi = t
  }
  return (lo + hi) / 2
}

/** An ellipticity (a − b)/(a + b) after a reduced shear g, both complex: (e + g) / (1 + g* e), for |g| < 1 (Seitz & Schneider 1997). */
export function sheared(e1: number, e2: number, g1: number, g2: number): [number, number] {
  const re = 1 + g1 * e1 + g2 * e2, im = g1 * e2 - g2 * e1, a = e1 + g1, b = e2 + g2, d = re * re + im * im
  return [(a * re + b * im) / d, (b * re - a * im) / d]
}

/** A galaxy after gravity has worked on it: shape by the reduced shear (g1, g2), light and area by `mu`. */
export function distort(g: SkyGalaxy, g1: number, g2: number, mu: number): SkyGalaxy {
  const [e1, e2] = sheared(g.e1, g.e2, g1, g2)
  const ratio = (e: number) => (1 - e) / (1 + e)
  // Area is a² × axis ratio, and grows by mu.
  const size = Math.sqrt((mu * ratio(Math.hypot(g.e1, g.e2))) / ratio(Math.min(0.98, Math.hypot(e1, e2))))
  const dm = -2.5 * Math.log10(mu)
  return { ...g, e1, e2, imag: g.imag + dm, vmag: g.vmag + dm, discScale: g.discScale * size, bulgeRadius: g.bulgeRadius * size }
}

function lensed(g: SkyGalaxy, l: Lens): SkyGalaxy {
  if (g.redshift <= l.cluster.redshift) return g
  const u = radecToVector(g.ra, g.dec), c = u.dot(l.unit)
  if (c < Math.cos(REACH)) return g
  const x = u.dot(l.east) / c, y = u.dot(l.north) / c, beta = Math.hypot(x, y)
  if (beta < 1e-9) return g
  const theta = imageOf(l.cluster, beta, g.redshift), { kappa, gamma } = lensAt(l.cluster, theta, g.redshift)
  const mu = Math.min(MOST, 1 / Math.max(1e-6, Math.abs((1 - kappa) ** 2 - gamma ** 2)))
  const shear = Math.min(0.95, gamma / Math.abs(1 - kappa))
  // Stretched along the circle: at right angles to the direction of the centre, whose position angle is ψ.
  const c2 = (y * y - x * x) / beta ** 2, s2 = (2 * x * y) / beta ** 2 // cos 2ψ, sin 2ψ, ψ from north to east
  const out = distort(g, -shear * c2, -shear * s2, mu)
  u.copy(l.unit).addScaledVector(l.east, (x * theta) / beta).addScaledVector(l.north, (y * theta) / beta).normalize()
  out.ra = Math.atan2(u.y, u.x); out.dec = Math.asin(u.z)
  return out
}

/**
 * i magnitude of a characteristic (L*) galaxy of a cluster at redshift z:
 * Rykoff et al. 2012 (ApJ 746, 178, eq. 6; an old population growing
 * older), fitted for 0.05 < z < 0.35 and used to 0.375 here.
 */
export function characteristicMagnitude(z: number): number {
  const q = Math.log(z)
  return 22.44 + 3.36 * q + 0.273 * q ** 2 - 0.0618 * q ** 3 - 0.0227 * q ** 4
}
/** Faint end of the numbers by luminosity, L^α exp(−L/L*), and how many: Lin, Mohr & Stanford 2004 (ApJ 610, 745). */
const ALPHA = -0.84
/** They gather less towards the middle than the dark matter does: an NFW profile of this concentration (same paper). */
const GALAXY_C = 2.9

/** ∫ L^α exp(−L) dL from x up, by steps of ln L. */
function luminosityTail(x: number): number {
  let sum = 0
  for (let q = Math.log(x) + 0.01; q < Math.log(20); q += 0.02) sum += 0.02 * Math.exp((ALPHA + 1) * q - Math.exp(q))
  return sum
}

const members = new Map<string, SkyGalaxy[]>()
/**
 * The cluster's own galaxies, within r200. Inside r500 there are
 * 36 (M500 / 1e14)^0.87 brighter than m* + 3 (Lin et al. 2004), and one, far
 * brighter than all others, in the middle: 4.5 (M200 / 1e14)^0.26 L*
 * (Lin & Mohr 2004, ApJ 617, 879). Four in five are elliptical or nearly so
 * (Dressler 1980, for rich clusters). Their speeds spread their redshifts:
 * 1083 (h M200 / 1e15)^0.336 km/s (Evrard et al. 2008, ApJ 672, 122).
 */
export function clusterMembers(seed: string, cluster: LensCluster): SkyGalaxy[] {
  const key = `${seed}|${cluster.name}`
  const hit = members.get(key)
  if (hit) return hit
  const l = lenses.find(q => q.cluster === cluster)!
  const rng = seedRandom(contentHash({ seed, cluster: cluster.name }))
  const star = characteristicMagnitude(cluster.redshift)
  const faint = 10 ** (-0.4 * (GALAXY_DEPTH - star))
  // r500 / r200, from the masses: M ∝ Δ r³.
  const x500 = Math.cbrt((200 * cluster.m500) / (500 * cluster.m200)) * GALAXY_C
  const within = 36 * cluster.m500 ** 0.87 / massFraction(x500, GALAXY_C)
  const count = poisson(rng, (within * luminosityTail(faint)) / luminosityTail(10 ** (-0.4 * 3)))
  const sigma = 1083 * (cluster.m200 * 0.1 * 0.7) ** 0.336
  const out: SkyGalaxy[] = []
  const v = new Vector3()
  const add = (k: number, imag: number, early: boolean, r: number) => {
    // A random direction round the centre, seen from the side: r in units of r200.
    const cos = 2 * rng() - 1, flat = (r * l.shape.r200 * Math.sqrt(1 - cos * cos)) / l.dl, a = 2 * Math.PI * rng()
    v.copy(l.unit).addScaledVector(l.east, flat * Math.cos(a)).addScaledVector(l.north, flat * Math.sin(a)).normalize()
    const redshift = cluster.redshift + ((1 + cluster.redshift) * sigma * gaussian(rng)) / C_KMS
    const looks = morphology(rng, imag, early)
    const g: SkyGalaxy = {
      id: `cl:${cluster.name}:${k}`, ra: Math.atan2(v.y, v.x), dec: Math.asin(v.z), imag,
      vmag: imag + galaxyColour(looks.type, redshift, 'V'), redshift, ...looks,
    }
    out.push(g)
    return g
  }
  const first = add(0, star - 2.5 * Math.log10(4.5 * cluster.m200 ** 0.26), true, 0)
  // It is larger than its brightness alone suggests: half its light within 15 kpc, as in ellipticals of 1e12 solar masses of stars (Shen et al. 2003).
  first.discScale = first.bulgeRadius = 0.015 / l.dl / ARCSEC
  for (let k = 1; k <= count; k++) {
    // Luminosity: L^α exp(−L) above the limit, by rejection from the power law alone.
    let x = 0
    do {
      const u = rng(), p = ALPHA + 1, top = 20
      x = (faint ** p + u * (top ** p - faint ** p)) ** (1 / p)
    } while (rng() > Math.exp(faint - x))
    // Distance: the share of the mass inside it, turned round.
    const want = rng()
    let lo = 0, hi = GALAXY_C
    for (let q = 0; q < 30; q++) { const m = (lo + hi) / 2; if (massFraction(m, GALAXY_C) < want) lo = m; else hi = m }
    add(k, star - 2.5 * Math.log10(x), rng() < 0.8, lo / GALAXY_C)
  }
  members.set(key, out)
  return out
}

/** A galaxy as all the matter in front of it, not only the clusters, shows it. That it is also moved, by an arcminute or so along with all its neighbours, is left out. */
function weaklyLensed(seed: string, g: SkyGalaxy, u: Vector3): SkyGalaxy {
  const m = matterLens(seed, radecToVector(g.ra, g.dec, u), g.redshift)
  if (!m) return g
  const { kappa, g1, g2 } = m
  return distort(g, g1 / (1 - kappa), g2 / (1 - kappa), 1 / ((1 - kappa) ** 2 - g1 * g1 - g2 * g2))
}

/** Galaxies as seen within `radius` (rad) of `centre`, brighter than magLimit in the filter. */
export function galaxiesSeen(seed: string, centre: Vector3, radius: number, magLimit: number, filter = 'V'): SkyGalaxy[] {
  const near = lenses.filter(l => l.unit.angleTo(centre) < radius + REACH + SHIFT)
  if (!near.length) {
    if (!inPatch(centre, radius)) return galaxiesInCone(seed, centre, radius, magLimit, filter)
    const u = new Vector3()
    // Magnification here is a few per cent at most.
    return galaxiesInCone(seed, centre, radius, magLimit + 0.3, filter).map(g => weaklyLensed(seed, g, u)).filter(g => galaxyMagnitude(g, filter) < magLimit)
  }
  const cosR = Math.cos(radius), u = new Vector3()
  // Magnification lifts galaxies over the limit, and moves some into the cone.
  const all = galaxiesInCone(seed, centre, radius + SHIFT, magLimit + 2.5 * Math.log10(MOST), filter)
    .map(g => near.reduce((seen, l) => lensed(seen, l), g))
  for (const l of near) if (l.unit.angleTo(centre) < radius + (1.01 * l.shape.r200) / l.dl) all.push(...clusterMembers(seed, l.cluster))
  return all.filter(g => galaxyMagnitude(g, filter) < magLimit && radecToVector(g.ra, g.dec, u).dot(centre) >= cosR)
}
