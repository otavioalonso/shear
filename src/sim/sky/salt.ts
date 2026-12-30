import { PASSBANDS, SALT3 } from './supernova.data'

/**
 * How bright a type Ia supernova is through a filter, by the SALT3 model
 * (Kenworthy et al. 2021): flux = x0 (M0 + x1 M1) 10^(−0.4 c CL), M0 the mean
 * spectrum on each day, M1 how wider light curves differ from it, CL how
 * redder supernovae do. x0 is how bright it looks, x1 how slowly it rises
 * and fades, c how red it is. The supernova's days and wavelengths are both
 * stretched by 1 + z on the way here.
 *
 * Used both ways: the sky makes its supernovae with it and the pipeline fits
 * them with it. So the fits lack an error that real ones have: that no model
 * describes every supernova to better than a few hundredths of a magnitude
 * in each filter.
 */
export type SaltBand = keyof typeof PASSBANDS

/** nm/s */
const C_NM = 2.99792458e17
/** SALT's unit of flux, 10⁻¹² erg s⁻¹ cm⁻² Å⁻¹, in erg s⁻¹ cm⁻² nm⁻¹; and nJy per erg s⁻¹ cm⁻² Hz⁻¹. */
const UNIT = 1e-11, NJY = 1e32
const LN = -0.4 * Math.LN10

/** Orders of c in the series below, and numbers for each day: that many for M0, then for M1. */
const ORDERS = 4
const DAYS = SALT3.m0.length

interface Seen { pull: number, rows: Float64Array }
/** A redshift's view of the model, filter by filter, made when first asked for. */
export interface SaltView { z: number, seen: Partial<Record<SaltBand, Seen>> }
export const saltView = (z: number): SaltView => ({ z, seen: {} })

/** Middle of a filter at the supernova, nm. */
export function restWavelength(band: SaltBand, z: number): number {
  const { lambda0, t } = PASSBANDS[band]
  let a = 0, b = 0
  t.forEach((v, k) => { a += v * (lambda0 + 5 * k); b += v })
  return a / b / (1 + z)
}
/** The model was trained between 280 and 870 nm; filters are used if their middle is well inside. */
export const saltCovers = (band: SaltBand, z: number) => { const l = restWavelength(band, z); return l > 300 && l < 850 }

/**
 * The photons a filter counts, ∫ f_λ T λ dλ over the same for a source of
 * 1 nJy at all frequencies, for each day of the model. Colour multiplies
 * the spectrum by e^(c k), k = −0.4 ln 10 CL; taking out its value e^(c k̄) in
 * the filter's middle leaves a series in c (k − k̄), good to 0.5 % to
 * c = ±0.3 after its cubic term, in the worst filter.
 */
function see(view: SaltView, band: SaltBand): Seen {
  const hit = view.seen[band]
  if (hit) return hit
  const { lambda0, t } = PASSBANDS[band], a = 1 + view.z
  let flat = 0
  t.forEach((v, k) => { flat += (v * C_NM) / (lambda0 + 5 * k) })
  const at = (l: number) => Math.max(0, Math.min(SALT3.colourLaw.length - 1.000001, (l - SALT3.lambda0) / SALT3.dLambda))
  const between = (row: readonly number[], u: number) => { const k = Math.floor(u); return row[k] + (u - k) * (row[k + 1] - row[k]) }
  const pull = LN * between(SALT3.colourLaw, at(restWavelength(band, view.z)))
  const rows = new Float64Array(DAYS * 2 * ORDERS)
  t.forEach((v, k) => {
    const l = lambda0 + 5 * k, u = at(l / a), outside = l / a < SALT3.lambda0 || l / a > SALT3.lambda0 + SALT3.dLambda * (SALT3.colourLaw.length - 1)
    if (outside) return
    const w = (v * l * UNIT * NJY) / a / flat, off = LN * between(SALT3.colourLaw, u) - pull
    for (let d = 0; d < DAYS; d++) {
      let m0 = w * between(SALT3.m0[d], u), m1 = w * between(SALT3.m1[d], u)
      for (let n = 0; n < ORDERS; n++) {
        rows[(2 * d) * ORDERS + n] += m0; rows[(2 * d + 1) * ORDERS + n] += m1
        m0 *= off / (n + 1); m1 *= off / (n + 1)
      }
    }
  })
  return (view.seen[band] = { pull, rows })
}

/** Mag per day, after day 50: how radioactive cobalt's light fades as more and more gamma rays escape (1.4 mag in 100 days: Lair et al. 2006, AJ 132, 2024). */
const TAIL = 0.014

/**
 * Flux in nJy at `phase` days (the supernova's own) from the peak in B, and
 * its derivatives, for x0 = 1: by x1, by c and by phase.
 */
export function saltFlux(view: SaltView, band: SaltBand, phase: number, x1: number, c: number): { f: number, dx1: number, dc: number, dp: number } {
  const last = SALT3.day0 + (DAYS - 1) * SALT3.days
  if (phase <= SALT3.day0) return { f: 0, dx1: 0, dc: 0, dp: 0 }
  const { pull, rows } = see(view, band), late = Math.max(0, phase - last), fade = Math.exp(LN * TAIL * late)
  const u = (Math.min(phase, last) - SALT3.day0) / SALT3.days, k = Math.min(DAYS - 2, Math.floor(u)), s = u - k
  // Catmull-Rom between the days.
  const w = [0.5 * s * (-1 + s * (2 - s)), 1 + 0.5 * s * s * (-5 + 3 * s), 0.5 * s * (1 + s * (4 - 3 * s)), 0.5 * s * s * (s - 1)]
  const v = [0.5 * (-1 + s * (4 - 3 * s)), 0.5 * s * (-10 + 9 * s), 0.5 * (1 + s * (8 - 9 * s)), 0.5 * s * (3 * s - 2)]
  let f = 0, dx1 = 0, dc = 0, dp = 0
  for (let j = 0; j < 4; j++) {
    const row = 2 * ORDERS * Math.max(0, Math.min(DAYS - 1, k + j - 1))
    let g0 = 0, g1 = 0, h0 = 0, h1 = 0
    for (let n = ORDERS - 1; n >= 0; n--) {
      g0 = g0 * c + rows[row + n]; g1 = g1 * c + rows[row + ORDERS + n]
      if (n) { h0 = h0 * c + n * rows[row + n]; h1 = h1 * c + n * rows[row + ORDERS + n] }
    }
    f += w[j] * (g0 + x1 * g1); dx1 += w[j] * g1; dc += w[j] * (h0 + x1 * h1); dp += v[j] * (g0 + x1 * g1)
  }
  const red = Math.exp(c * pull) * fade
  return { f: f * red, dx1: dx1 * red, dc: (dc + pull * f) * red, dp: late ? LN * TAIL * f * red : (dp / SALT3.days) * red }
}

/** B magnitude at the peak (rest frame, AB) for a value of x0, and the other way round. */
export const peakMagnitude = (x0: number) => SALT3.peakB - 2.5 * Math.log10(x0)
export const amplitude = (mB: number) => 10 ** (-0.4 * (mB - SALT3.peakB))

/** AB magnitude difference between a glowing body of temperature T at redshift z through `band`, and the same in its own rest frame through R. */
export function thermalColour(T: number, z: number, band: SaltBand): number {
  const through = (b: SaltBand, a: number) => {
    const { lambda0, t } = PASSBANDS[b]
    let s = 0, flat = 0
    t.forEach((v, k) => {
      const l = lambda0 + 5 * k, r = l / a
      // Planck's law per wavelength at r (nm), and the metals that take most of the light below 400 nm once it is cooler than 8000 K.
      const cut = r < 400 && T < 8000 ? Math.exp(-(400 - r) / 40) : 1
      s += (v * l * cut) / a / (r ** 5 * (Math.exp(1.43877688e7 / (r * T)) - 1)); flat += v / l
    })
    return -2.5 * Math.log10(s / flat)
  }
  return through(band, 1 + z) - through('R', 1)
}
