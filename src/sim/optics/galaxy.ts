import type { SkyGalaxy } from '../sky/galaxies'
import { pixelScaleArcsec, type Instrument } from './instrument'
import { addPsf, buildPsf } from './psf'

/**
 * A galaxy on the detector: its bulge and disc, each a sum of Gaussians
 * (Hogg & Lang 2013, PASP 125, 719), blurred by the telescope. Weights and
 * widths (units of the half-light radius) from
 * tools/data/fit_sersic_gaussians.py: light within any radius right to 0.3 %
 * for the disc (cut at 5 half-light radii) and 3 % for the bulge (at 8).
 */
const DISC = {
  weight: [0.00154, 0.00466, 0.01645, 0.08787, 0.24692, 0.48674, 0.15582],
  sigma: [0.08000, 0.13314, 0.22159, 0.36878, 0.61376, 1.02146, 1.70000],
}
const BULGE = {
  weight: [0.00553, 0.00772, 0.02821, 0.06199, 0.12553, 0.19452, 0.24136, 0.19345, 0.14169],
  sigma: [0.01200, 0.02517, 0.05281, 0.11078, 0.23238, 0.48747, 1.02260, 2.14515, 4.50000],
}
/** Half-light radius of an exponential disc over its scale length. */
export const HALF_LIGHT = 1.67835

/** A round Gaussian of the blur: its share of the light, and its variance per axis, pixels². */
export interface Blur { share: number, variance: number }

const blurs = new Map<string, Blur[]>()
/**
 * The telescope's blur as galaxies see it: the star image itself (psf.ts;
 * diffraction's faint wings and the square pixel included), as the sum of a
 * narrow and a wide Gaussian that fits its Fourier transform best up to 2.6
 * rad a pixel. Good to 0.1 % of the transform there, which matters: shapes of
 * faint galaxies are found by undoing the blur of the stars, and one that
 * is wrong by 1 % in area makes shears wrong by as much. (`galaxies.test.ts`
 * checks the fit.) Left out: that a pixel is square and not round.
 */
export function galaxyBlur(inst: Instrument): Blur[] {
  const key = JSON.stringify([inst.aperture, inst.obstruction, inst.focalLength, inst.filter.lambdaEff,
    inst.opticalBlur, inst.pointingJitter, inst.detector.pixelSize, !!inst.imageShape])
  const hit = blurs.get(key)
  if (hit) return hit
  const psf = buildPsf(inst), R = psf.radius, n = 2 * R + 3, img = new Float64Array(n * n)
  addPsf(psf, img, n, n, R + 1, R + 1, 1)
  const ks = Array.from({ length: 13 }, (_, i) => 0.2 * (i + 1))
  const want = ks.map(k => {
    // Mean over the two axes and the diagonals.
    let s = 0
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const x = i - R - 1, y = j - R - 1, q = k * Math.SQRT1_2
      s += img[j * n + i] * (Math.cos(k * x) + Math.cos(k * y) + Math.cos(q * (x + y)) + Math.cos(q * (x - y))) / 4
    }
    return s
  })
  // For each pair of widths the best share of the wide one is a linear fit; the widths by a search closing in.
  const tryOut = (v1: number, v2: number): [number, number] => {
    let ab = 0, bb = 0, err = 0
    const base = ks.map(k => Math.exp(-0.5 * k * k * v1)), diff = ks.map((k, i) => Math.exp(-0.5 * k * k * v2) - base[i])
    ks.forEach((_, i) => { ab += diff[i] * (want[i] - base[i]); bb += diff[i] ** 2 })
    const f = bb > 0 ? Math.max(0, Math.min(0.5, ab / bb)) : 0
    ks.forEach((_, i) => { err += (want[i] - base[i] - f * diff[i]) ** 2 })
    return [err, f]
  }
  const whole = -2 * Math.log(want[0]) / ks[0] ** 2 // variance as the largest scales see it
  let best = { v1: whole, ratio: 3, err: Infinity, f: 0 }
  for (let round = 0, dv = 0.3, dr = 2; round < 12; round++, dv *= 0.5, dr *= 0.6) {
    const at = { ...best }
    for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) {
      const v1 = at.v1 * (1 + (dv * i) / 4), ratio = Math.max(1.2, at.ratio + (dr * j) / 4)
      if (v1 <= 0) continue
      const [err, f] = tryOut(v1, v1 * ratio)
      if (err < best.err) best = { v1, ratio, err, f }
    }
  }
  const out = [{ share: 1 - best.f, variance: best.v1 }, { share: best.f, variance: best.v1 * best.ratio }]
  blurs.set(key, out)
  return out
}

/** The part of it that is not always round: aberrations and jitter, pixels². */
export const stretchableVariance = (inst: Instrument) => (inst.opticalBlur ** 2 + inst.pointingJitter ** 2) / pixelScaleArcsec(inst) ** 2

/**
 * Add a galaxy of `electrons` in total, centred at pixel (x, y), to an
 * image. `rotation` is the detector's (deg, position angle of +y, east of
 * north; +x is then 90° west of it: east is to the left). `blur`: the
 * telescope's (galaxyBlur), or the variance of a Gaussian one, pixels². `shape`: how far
 * from round the telescope's images are there (imageShapeAt), of which only
 * `stretchable` of the blur's variance takes part (aberrations and jitter).
 */
export function addGalaxy(
  img: Float32Array | Float64Array, w: number, h: number, g: SkyGalaxy, x: number, y: number, electrons: number,
  pixelScale: number, rotation: number, blur: number | readonly Blur[], shape: readonly [number, number] = [0, 0], stretchable = 0,
): void {
  const e = Math.hypot(g.e1, g.e2)
  const axisRatio = (1 - e) / (1 + e)
  // Angle of the major axis from +y towards −x (east), on the detector.
  const phi = 0.5 * Math.atan2(g.e2, g.e1) - (rotation * Math.PI) / 180
  const mx = -Math.sin(phi), my = Math.cos(phi)
  const parts: [typeof DISC, number, number][] = [
    [DISC, 1 - g.bulge, g.discScale * HALF_LIGHT], [BULGE, g.bulge, g.bulgeRadius],
  ]
  const spread = typeof blur === 'number' ? [{ share: 1, variance: blur }] : blur
  for (const [profile, light, radius] of parts) for (const { share: part, variance } of spread) {
    const share = light * part
    if (share <= 0) continue
    for (let k = 0; k < profile.weight.length; k++) {
      const flux = electrons * share * profile.weight[k]
      const a2 = ((profile.sigma[k] * radius) / pixelScale) ** 2, b2 = a2 * axisRatio ** 2
      // Covariance along x and y, blur included, and its inverse.
      const cxx = a2 * mx * mx + b2 * my * my + variance + stretchable * shape[0]
      const cyy = a2 * my * my + b2 * mx * mx + variance - stretchable * shape[0], cxy = (a2 - b2) * mx * my + stretchable * shape[1]
      const det = cxx * cyy - cxy * cxy
      const norm = flux / (2 * Math.PI * Math.sqrt(det))
      if (norm < 1e-3) continue // under a thousandth of an electron at its peak
      // Out to where a pixel gets a hundredth of an electron (or 5σ).
      const q = Math.min(25, 2 * Math.log(Math.max(norm / 0.01, 1.7)))
      const ry = Math.sqrt(q * cyy), rx = Math.sqrt(q * cxx)
      for (let j = Math.max(0, Math.ceil(y - ry)); j <= Math.min(h - 1, Math.floor(y + ry)); j++) {
        const dy = j - y
        for (let i = Math.max(0, Math.ceil(x - rx)); i <= Math.min(w - 1, Math.floor(x + rx)); i++) {
          const dx = i - x
          const d = (cyy * dx * dx - 2 * cxy * dx * dy + cxx * dy * dy) / det
          if (d < q) img[j * w + i] += norm * Math.exp(-0.5 * d)
        }
      }
    }
  }
}
