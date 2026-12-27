import { AU, DAY, DEG } from '../astro/constants'
import type { SkyStar } from './model'

/**
 * Stars whose light changes: classical Cepheids, giants that swell and
 * shrink like clockwork. Each is described as observers publish it: a mean
 * magnitude, a period, a moment of maximum light, and the shape of its light
 * curve as a Fourier series (public/data/variables, built by
 * tools/data/build_cepheids.py).
 */
export interface VariableStar {
  /** What the game calls it, e.g. 'RS Pup'. */
  name: string
  type: 'cepheid'
  ra: number            // deg, ICRS J2000
  dec: number           // deg
  pmra: number          // mas/yr, includes cos dec
  pmdec: number
  parallax: number      // mas (Gaia DR3); 0 if too far to measure
  parallaxErr: number   // mas
  bv: number
  /** Reddening by dust between here and there, E(B−V), mag. */
  ebv: number
  /** Intensity-mean V: the magnitude of the mean flux. */
  vmag: number
  period: number        // days
  /** Julian date (at the Sun) at which φ = 0. */
  epoch: number
  /** V(φ) = const + Σ A_k cos(2π k φ + p_k): [A_k in mag, p_k in rad], k = 1, 2, … */
  fourier: [number, number][]
  /** The galaxy it belongs to, if not ours (sky/resolved.ts). */
  galaxy?: string
}

/** The shipped list (public/data/variables/cepheids.json). */
export interface VariableStarFile { source: string, licence: string, stars: VariableStar[] }

/** V minus the mean of V over a cycle, at phase φ. */
const series = (f: VariableStar['fourier'], phase: number) => {
  let m = 0
  for (let k = 0; k < f.length; k++) m += f[k][0] * Math.cos(2 * Math.PI * (k + 1) * phase + f[k][1])
  return m
}

const offsets = new WeakMap<VariableStar['fourier'], number>()
/** What to add to the series so that the mean flux over a cycle is that of the mean magnitude. */
function offset(f: VariableStar['fourier']): number {
  let o = offsets.get(f)
  if (o === undefined) {
    const n = 200
    let flux = 0
    for (let i = 0; i < n; i++) flux += Math.pow(10, -0.4 * series(f, i / n)) / n
    o = 2.5 * Math.log10(flux)
    offsets.set(f, o)
  }
  return o
}

/** V at a phase of the cycle (0 to 1). */
export const magnitudeAtPhase = (v: VariableStar, phase: number) => v.vmag + offset(v.fourier) + series(v.fourier, phase)

const C = 299792458 // m/s
/**
 * The time light seen now by an observer at `observer` (AU from the Sun)
 * would pass the Sun, days: t + r·n̂/c, Rømer's correction. At 35 AU it
 * reaches ±0.2 days, a twentieth of a Cepheid's cycle; it changes by up to
 * 8 minutes a year here, which is why observers correct for it.
 * Left out: the Sun's own motion about the solar system's centre of mass
 * (a few seconds), and relativistic delays (microseconds).
 */
export function heliocentricJD(jd: number, observer: readonly [number, number, number], ra: number, dec: number): number {
  const c = Math.cos(dec * DEG)
  const along = observer[0] * c * Math.cos(ra * DEG) + observer[1] * c * Math.sin(ra * DEG) + observer[2] * Math.sin(dec * DEG)
  return jd + (along * AU) / C / DAY
}

/** V of the variable as seen by an observer (AU from the Sun) at a Julian date. */
export function magnitudeAt(v: VariableStar, jd: number, observer: readonly [number, number, number]): number {
  const t = heliocentricJD(jd, observer, v.ra, v.dec)
  return magnitudeAtPhase(v, (((t - v.epoch) / v.period) % 1 + 1) % 1)
}

/** Brightest V in the cycle. */
export function brightest(v: VariableStar): number {
  let m = Infinity
  for (let i = 0; i < 100; i++) m = Math.min(m, magnitudeAtPhase(v, i / 100))
  return m
}

/** The variable as a star of the sky model, at its mean brightness. */
export const asSkyStar = (v: VariableStar): SkyStar => ({
  id: v.name, ra: v.ra * DEG, dec: v.dec * DEG, vmag: v.vmag, bv: v.bv,
  pmra: v.pmra, pmdec: v.pmdec, parallax: v.parallax, source: 'variable', variable: v,
})
