import { addGalaxy, galaxyBlur, stretchableVariance } from '../optics/galaxy'
import { fieldReach, imageShapeAt, pixelScaleArcsec, type Instrument } from '../optics/instrument'
import { addPsf, buildPsf } from '../optics/psf'
import { gaussian } from '../random'
import { morphology, type SkyGalaxy } from '../sky/galaxies'
import { distort } from '../sky/lensing'
import { NOISE_SIZE, STAMP, measure, meanShear, spectra, viewOf, weightsFor, type Cuts, type Shape, type Spectrum } from './shapes'

/**
 * Pictures of galaxies with a known shear, to test how shapes are measured:
 * the same galaxies, with the same optics, blur and noise as in a real
 * exposure, drawn by the same code (synthesize.ts), one to a stamp.
 *
 * Every galaxy is drawn four times, with the same noise: sheared one way and
 * the other, as it is and turned by a right angle. In the differences its own
 * shape cancels, so that thousands do for a test to a per cent, where real
 * ones would have to be millions (Massey et al. 2007; Pujol et al. 2019).
 *
 * Left out: neighbours that overlap, and errors of the star image (its own
 * test is the PSF stage's).
 */
export interface ShearTest {
  /** With the filter in. */
  instrument: Instrument
  /** Electrons that a galaxy of magnitude 0 (in the filter) gives in the exposure. */
  zeroElectrons: number
  /** r.m.s. noise of a pixel of empty sky, electrons. */
  noise: number
  /** Magnitudes: from the brightest to the faintest drawn, numbers rising as 10^{0.31 m}. */
  bright: number
  faint: number
  /** Width σ of the weight, arcsec. */
  weight: number
  /** Shear put in. */
  shear: number
  count: number
}

export type Drawn = { plus: Shape[][], minus: Shape[][] }

/** Star image at pixel (c, c) of a stamp, with these departures from round. */
export function starSpectrum(inst: Instrument, shape: readonly [number, number]): Spectrum {
  const stamp = new Float64Array(STAMP * STAMP), c = STAMP / 2
  addPsf(buildPsf(inst), stamp, STAMP, STAMP, c, c, 1, shape)
  return spectra(stamp, c, c)[0]
}

/** Draw galaxies sheared by ±shear in both components (g₁ = −g₂), and measure them all. */
export function drawSheared(t: ShearTest, rng: () => number): Drawn {
  const inst = t.instrument, scale = pixelScaleArcsec(inst), blur = galaxyBlur(inst), stretchable = stretchableVariance(inst), reach = fieldReach(inst)
  // North up, east to the left.
  const weights = weightsFor([0, scale, -scale, 0], t.weight)
  const out: Drawn = { plus: [], minus: [] }
  const normal = new Float64Array(STAMP * STAMP), added = new Float64Array(NOISE_SIZE), stamp = new Float64Array(STAMP * STAMP)
  const light = new Float64Array(STAMP * STAMP)
  const span = 10 ** (0.31 * (t.faint - t.bright)) - 1
  for (let k = 0; k < t.count; k++) {
    const mag = t.bright + Math.log10(1 + rng() * span) / 0.31
    const g: SkyGalaxy = { id: '', ra: 0, dec: 0, imag: mag, vmag: mag, redshift: 1, ...morphology(rng, mag, rng() < 0.1) }
    const r = reach * Math.sqrt(rng()), a = 2 * Math.PI * rng()
    const shape = imageShapeAt(inst, r * Math.cos(a), r * Math.sin(a)), star = starSpectrum(inst, shape)
    const x = STAMP / 2 + rng() - 0.5, y = STAMP / 2 + rng() - 0.5
    for (let i = 0; i < normal.length; i++) normal[i] = gaussian(rng)
    for (let i = 0; i < added.length; i++) added[i] = gaussian(rng)
    // All four or none: a galaxy lost in one drawing would leave its shape behind in the others.
    const four: Shape[][] = []
    for (const sign of [1, -1]) for (const turn of [1, -1]) {
      light.fill(0)
      const seen = distort({ ...g, e1: turn * g.e1, e2: turn * g.e2 }, sign * t.shear, -sign * t.shear, 1)
      addGalaxy(light, STAMP, STAMP, seen, x, y, t.zeroElectrons * 10 ** (-0.4 * mag), scale, 0, blur, shape, stretchable)
      for (let i = 0; i < stamp.length; i++) stamp[i] = light[i] + normal[i] * Math.sqrt(t.noise ** 2 + light[i])
      const s = measure([viewOf(stamp, x, y, star, weights, t.noise || 1, 1, t.noise ? added : undefined)])
      if (s) four.push(s)
    }
    if (four.length < 4) continue
    out.plus.push(four[0], four[1])
    out.minus.push(four[2], four[3])
  }
  return out
}

/** Multiplicative and additive bias: measured = (1 + m) true + c, with their errors from splitting the galaxies in 20 lots. */
export function shearBias(d: Drawn, shear: number, cuts: Cuts): { m: number, mError: number, c: number, cError: number, used: number, response: number, selection: number } {
  const of = (lot: number | null) => {
    const pick = (list: Shape[][]) => (lot === null ? list : list.filter((_, k) => (k >> 1) % LOTS !== lot))
    const p = meanShear(pick(d.plus), cuts), q = meanShear(pick(d.minus), cuts)
    return { m: (p.g1 - q.g1 - (p.g2 - q.g2)) / (4 * shear) - 1, c: (p.g1 + q.g1 + p.g2 + q.g2) / 4, p }
  }
  const all = of(null), lots = Array.from({ length: LOTS }, (_, k) => of(k))
  // Jackknife: each lot left out in turn.
  const spread = (f: (o: ReturnType<typeof of>) => number) => {
    const mean = lots.reduce((s, l) => s + f(l), 0) / LOTS
    return Math.sqrt(((LOTS - 1) / LOTS) * lots.reduce((s, l) => s + (f(l) - mean) ** 2, 0))
  }
  return { m: all.m, mError: spread(o => o.m), c: all.c, cError: spread(o => o.c), used: all.p.n, response: all.p.shape, selection: all.p.selection }
}
const LOTS = 20
