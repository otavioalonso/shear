import { Vector3 } from 'three'
import { ARCSEC } from '../astro/constants'
import { C_KMS, comovingDistance } from '../cosmology/distances'
import { contentHash } from '../hash'
import { gaussian, poisson, seedRandom } from '../random'
import { cellsInCone, type DeepCell } from './cells'
import { galaxiesInCell, galaxyMagnitude, type SkyGalaxy } from './galaxies'
import { SDSS_BANDS } from './colours.data'
import { amplitude, saltFlux, saltView, thermalColour, type SaltBand, type SaltView } from './salt'
import { hiddenUniverse, type HiddenUniverse } from './structure'

/**
 * Stars that explode, in the simulated galaxies: which, when, and how bright
 * they are. Deterministic, like everything in the sky: the same universe has
 * the same supernovae, on the same days.
 *
 * Type Ia: white dwarfs that burn up at once, all nearly alike. Rate per
 * volume 2.5 × 10⁻⁵ (1 + z)^1.5 a year and Mpc³ (Dilday et al. 2008, ApJ 682,
 * 262; the Dark Energy Survey and Rubin plan with it); in galaxies in
 * proportion to their blue light, whatever their type (Mannucci et al. 2005,
 * A&A 433, 807). Spectra: SALT3 (salt.ts).
 *
 * Core collapse: massive stars at their end. Rate 0.7 × 10⁻⁴ nearby (Li et
 * al. 2011, MNRAS 412, 1473), rising as stars are born (Madau & Dickinson
 * 2014, ARA&A 52, 415), and none in ellipticals. Three in four are of type
 * II, the rest have lost their hydrogen (Ibc). Their light is taken as that
 * of a glowing body that cools; the lines in their spectra are left out.
 *
 * Also left out: the rare kinds (superluminous, 91bg-like, Iax); that type Ia
 * in heavy galaxies end up 0.05 mag brighter once corrected; quasars, which
 * flicker, and variable stars too faint for the catalogs.
 */
export type SupernovaType = 'Ia' | 'II' | 'Ibc'

export interface Supernova {
  id: string
  type: SupernovaType
  /** rad, ICRS. */
  ra: number
  dec: number
  redshift: number
  /** Julian date of the peak, as seen here: in B for Ia, in R for the others. */
  peakJD: number
  host: { id: string, ra: number, dec: number, imag: number }
  /** Type Ia: what SALT3 needs. mB = 10.5 − 2.5 log x0. */
  salt?: { x0: number, x1: number, c: number, mB: number }
  /** The others: apparent magnitude at the peak that they would have in R if nothing were redshifted. */
  peakR?: number
}

/**
 * How bright: MB = −19.25 (Riess et al. 2022, ApJ 934, L7) for x1 = c = 0,
 * brighter if it fades slowly and dimmer if it is red (Tripp 1998), and by
 * chance: 0.106 mag, SALT3's own estimate. α, β: Pantheon+ and DES-SN5YR find
 * 0.15 to 0.16, and 3.1.
 */
export const IA = { M: -19.25, alpha: 0.15, beta: 3.1, scatter: 0.106 }
/** Matter on the way focuses some and defocuses others: 0.055 z mag (Jönsson et al. 2010, MNRAS 405, 535). */
export const LENSING_SCATTER = 0.055
/** Farthest type Ia made. */
const FARTHEST = 1.4
const DZ = 0.1
/** Days: supernovae are drawn for so many at a time. */
const SPELL = 100
/** Mean peak brightness and spread, R, dust of their galaxies included (Li et al. 2011, MNRAS 412, 1441; H0 = 73). */
const COLLAPSE = { II: { M: -16.05, sigma: 1.37 }, Ibc: { M: -16.09, sigma: 1.24 } }

/** Per year and Mpc³, for H0 = 70. */
export const rateIa = (z: number) => 2.5e-5 * (1 + z) ** 1.5
export const rateCollapse = (z: number) => {
  const born = (x: number) => (1 + x) ** 2.7 / (1 + ((1 + x) / 2.9) ** 5.6)
  return ((0.705e-4 * (70 / 73) ** 3) * born(z)) / born(0)
}

/** Distance modulus. */
export const distanceModulus = (z: number, c: Parameters<typeof comovingDistance>[1]) => 5 * Math.log10((1 + z) * comovingDistance(z, c)) + 25

/** Skewed as the real populations are (Scolnic & Kessler 2016, ApJ 822, L35; round numbers between those of its surveys): most fade slowly and few fast; few are blue and many red. */
export const drawStretch = (rng: () => number) => skewed(rng, 0.5, 1.2, 0.5)
export const drawColour = (rng: () => number) => skewed(rng, -0.05, 0.045, 0.11)
function skewed(rng: () => number, peak: number, below: number, above: number): number {
  const down = rng() < below / (below + above)
  return peak + (down ? -below : above) * Math.abs(gaussian(rng))
}

/** Blue light at the galaxy, up to a constant common to all at its redshift: what we see at 440 (1 + z) nm. */
function blueLight(g: SkyGalaxy): number {
  const l = 440 * (1 + g.redshift), b = ['g', 'r', 'i', 'z'] as const, x = b.map(k => SDSS_BANDS[k].lambdaEff)
  const k = Math.max(0, Math.min(2, x.findIndex(v => v > l) - 1 < 0 ? (l > x[3] ? 2 : 0) : x.findIndex(v => v > l) - 1))
  const f = Math.max(0, Math.min(1, (l - x[k]) / (x[k + 1] - x[k])))
  return 10 ** (-0.4 * ((1 - f) * galaxyMagnitude(g, b[k]) + f * galaxyMagnitude(g, b[k + 1])))
}

interface Bin { hosts: SkyGalaxy[], light: number[], sum: number, young: number[], youngSum: number, perYear: { Ia: number, core: number } }
interface Cell { bins: Bin[] }
const cells = new Map<string, Cell>(), spells = new Map<string, Supernova[]>(), universes = new Map<string, { c: HiddenUniverse, volume: number[] }>()

function universeOf(seed: string) {
  let u = universes.get(seed)
  if (!u) {
    const c = hiddenUniverse(seed)
    u = { c, volume: Array.from({ length: Math.ceil(FARTHEST / DZ) + 1 }, (_, k) => (comovingDistance(k * DZ, c) * (c.h0 / 70)) ** 3 / 3) }
    universes.set(seed, u)
  }
  return u
}

function cellOf(seed: string, cell: DeepCell): Cell {
  const key = `${seed}|${cell.key}`, hit = cells.get(key)
  if (hit) return hit
  const { volume } = universeOf(seed), all = galaxiesInCell(seed, cell)
  const bins = Array.from({ length: volume.length - 1 }, (_, k): Bin => {
    const hosts = all.filter(g => g.redshift >= k * DZ && g.redshift < (k + 1) * DZ), z = (k + 0.5) * DZ
    const light = hosts.map(blueLight), young = hosts.map((g, i) => (g.type < 0.5 ? 0 : light[i]))
    const sum = (a: number[]) => a.reduce((s, v) => s + v, 0)
    const mpc3 = (cell.solidAngle * (volume[k + 1] - volume[k])) / (1 + z) // clocks there run slow for us
    return { hosts, light, sum: sum(light), young, youngSum: sum(young), perYear: { Ia: rateIa(z) * mpc3, core: rateCollapse(z) * mpc3 } }
  })
  const out = { bins }
  if (cells.size > 3000) cells.delete(cells.keys().next().value!)
  cells.set(key, out)
  return out
}

/** Where in its galaxy: as its light is spread, an exponential disc (or, for one that is all bulge, one with the same half-light radius). */
function placeIn(g: SkyGalaxy, rng: () => number): { ra: number, dec: number } {
  const scale = g.bulge >= 1 ? g.bulgeRadius / 1.678 : g.discScale
  const r = -scale * Math.log((1 - rng()) * (1 - rng())), a = 2 * Math.PI * rng()
  const e = Math.hypot(g.e1, g.e2), pa = Math.atan2(g.e2, g.e1) / 2, x = r * Math.cos(a), y = r * Math.sin(a) * ((1 - e) / (1 + e))
  const north = x * Math.cos(pa) - y * Math.sin(pa), east = x * Math.sin(pa) + y * Math.cos(pa)
  return { ra: g.ra + (east * ARCSEC) / Math.cos(g.dec), dec: g.dec + north * ARCSEC }
}

function spellOf(seed: string, cell: DeepCell, spell: number): Supernova[] {
  const key = `${seed}|${cell.key}|${spell}`, hit = spells.get(key)
  if (hit) return hit
  const rng = seedRandom(contentHash({ seed, supernovae: cell.key, spell })), { c } = universeOf(seed), out: Supernova[] = []
  const pick = (hosts: SkyGalaxy[], w: number[], sum: number) => {
    let u = rng() * sum
    for (let k = 0; k < hosts.length; k++) { u -= w[k]; if (u < 0) return hosts[k] }
    return hosts[hosts.length - 1]
  }
  const add = (type: SupernovaType, g: SkyGalaxy, own: Pick<Supernova, 'salt' | 'peakR'>) => out.push({
    id: `sn:${cell.key}:${spell}:${out.length}`, type, ...placeIn(g, rng), redshift: g.redshift, peakJD: (spell + rng()) * SPELL,
    host: { id: g.id, ra: g.ra, dec: g.dec, imag: g.imag }, ...own,
  })
  for (const b of cellOf(seed, cell).bins) {
    const years = SPELL / 365.25
    const nIa = poisson(rng, b.perYear.Ia * years), nCore = poisson(rng, b.perYear.core * years)
    // A spell of the sky without a galaxy at this distance has no supernova there either (it happens only below z = 0.1).
    if (b.sum > 0) for (let k = 0; k < nIa; k++) {
      const g = pick(b.hosts, b.light, b.sum), x1 = drawStretch(rng), col = drawColour(rng)
      const mB = IA.M + distanceModulus(g.redshift, c) - IA.alpha * x1 + IA.beta * col + Math.hypot(IA.scatter, LENSING_SCATTER * g.redshift) * gaussian(rng)
      add('Ia', g, { salt: { x0: amplitude(mB), x1, c: col, mB } })
    }
    if (b.youngSum > 0) for (let k = 0; k < nCore; k++) {
      const g = pick(b.hosts, b.young, b.youngSum), type = rng() < 0.75 ? 'II' : 'Ibc', { M, sigma } = COLLAPSE[type]
      add(type, g, { peakR: M + distanceModulus(g.redshift, c) + sigma * gaussian(rng) })
    }
  }
  if (spells.size > 20000) spells.delete(spells.keys().next().value!)
  spells.set(key, out)
  return out
}

export interface SupernovaQuery { ra: number, dec: number, radius: number, from: number, to: number }

/** Supernovae in a cone (rad) that shine at some time between two Julian dates. */
export function supernovaeIn(seed: string, q: SupernovaQuery): Supernova[] {
  const centre = new Vector3(Math.cos(q.dec) * Math.cos(q.ra), Math.cos(q.dec) * Math.sin(q.ra), Math.sin(q.dec)), cosR = Math.cos(q.radius)
  const out: Supernova[] = []
  for (const cell of cellsInCone(centre, q.radius)) {
    for (let s = Math.floor((q.from - 400) / SPELL); s <= Math.floor((q.to + 60) / SPELL); s++) for (const n of spellOf(seed, cell, s)) {
      const c = Math.cos(n.dec)
      if (c * Math.cos(n.ra) * centre.x + c * Math.sin(n.ra) * centre.y + Math.sin(n.dec) * centre.z >= cosR) out.push(n)
    }
  }
  return out
}

/**
 * The others' brightness in R, magnitudes below the peak, and temperature, by
 * days from the peak. Type II: a quick rise in 8 days, a plateau while the
 * hydrogen, at 6000 K, turns back from ions to atoms, for some 100 days,
 * then down by 2 mag to the cobalt's glow, 0.01 mag a day (Hamuy 2003, ApJ
 * 582, 905; Faran et al. 2014, MNRAS 442, 844). Ibc: a rise in two and a half
 * weeks, 0.75 mag down 15 days after the peak (Drout et al. 2011, ApJ 741,
 * 97), from day 30 on 0.02 a day.
 */
export function collapseCurve(type: 'II' | 'Ibc', day: number): { below: number, T: number } {
  if (type === 'II') {
    if (day <= -8) return { below: Infinity, T: 12000 }
    const T = Math.max(6000, 12000 - 200 * (day + 8))
    if (day < 0) return { below: -5 * Math.log10((day + 8) / 8), T } // a ball that grows at constant speed
    const drop = 2 / (1 + Math.exp(-(day - 100) / 4))
    return { below: 0.004 * Math.min(day, 100) + drop + 0.0098 * Math.max(0, day - 100), T }
  }
  if (day <= -18) return { below: Infinity, T: 8000 }
  const T = Math.max(4800, 8000 - 130 * Math.max(0, day))
  if (day < 0) return { below: -5 * Math.log10(1 - (day / 18) ** 2), T }
  return { below: day < 30 ? 0.75 * (day / 15) ** 2 / (1 + (day / 40) ** 2) : 1.92 + 0.02 * (day - 30), T }
}

const views = new Map<number, SaltView>()
/** The model at a redshift: kept, for a survey sees the same supernova hundreds of times. */
export function viewAt(z: number): SaltView {
  let v = views.get(z)
  if (!v) { if (views.size > 2000) views.clear(); views.set(z, v = saltView(z)) }
  return v
}

/** Flux, nJy, through a filter at a Julian date. */
export function supernovaFlux(n: Supernova, band: string, jd: number): number {
  const day = (jd - n.peakJD) / (1 + n.redshift)
  if (n.salt) return n.salt.x0 * Math.max(0, saltFlux(viewAt(n.redshift), band as SaltBand, day, n.salt.x1, n.salt.c).f)
  const { below, T } = collapseCurve(n.type as 'II' | 'Ibc', day)
  return below === Infinity ? 0 : 10 ** (-0.4 * (n.peakR! + below + thermalColour(T, n.redshift, band as SaltBand) - 31.4))
}

/** What Earth published on a supernova: its redshift, and what the fit of its light curve gave. */
export interface PublishedSupernova {
  name: string
  redshift: number
  mB: number
  x1: number
  c: number
  /** Covariance of mB, x1, c. */
  cov: number[][]
}

/**
 * The near end of the Hubble diagram: 194 type Ia supernovae between
 * z = 0.025 and 0.1, as many as the Dark Energy Survey's analysis took from
 * the Harvard, Carnegie and Foundation surveys (DES Collaboration 2024). Too
 * rare to find with one telescope, and Earth measured them long ago; here
 * they obey this universe's distances, as they must. Their galaxies move by
 * 250 km/s of their own, which adds to the redshifts. How those surveys
 * chose what to observe is left out.
 */
export function nearbySupernovae(seed: string): PublishedSupernova[] {
  const rng = seedRandom(contentHash({ seed, supernovae: 'nearby' })), { c } = universeOf(seed)
  const e = { mB: 0.04, x1: 0.15, c: 0.025 }, r = 0.6 // of mB with c: what makes it look redder makes it look dimmer
  const cov = [[e.mB ** 2, 0, r * e.mB * e.c], [0, e.x1 ** 2, 0], [r * e.mB * e.c, 0, e.c ** 2]]
  return Array.from({ length: 194 }, (_, k) => {
    const z = Math.sqrt(0.025 ** 2 + rng() * (0.1 ** 2 - 0.025 ** 2)), x1 = drawStretch(rng), col = drawColour(rng)
    const mB = IA.M + distanceModulus(z, c) - IA.alpha * x1 + IA.beta * col + IA.scatter * gaussian(rng), a = gaussian(rng), b = gaussian(rng)
    return {
      name: `${1990 + Math.floor((k * 30) / 194)}${String.fromCharCode(97 + Math.floor(rng() * 26))}${String.fromCharCode(97 + Math.floor(rng() * 26))}`,
      redshift: z + (250 / C_KMS) * (1 + z) * gaussian(rng), mB: mB + e.mB * (r * a + Math.sqrt(1 - r * r) * b),
      x1: x1 + e.x1 * gaussian(rng), c: col + e.c * a, cov,
    }
  })
}
