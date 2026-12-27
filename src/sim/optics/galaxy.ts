import { ARCSEC } from '../astro/constants'
import type { SkyGalaxy } from '../sky/galaxies'
import { pixelScaleArcsec, type Instrument } from './instrument'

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

/**
 * Per-axis variance (pixels²) of the telescope's blur as galaxies see it:
 * aberrations and jitter, the diffraction core as a Gaussian of
 * σ = 0.42 λ/D (its best fit), and the square pixel's own 1/12. Left out:
 * diffraction's faint wings, and the pixel's non-Gaussian shape (kurtosis),
 * which for images sampled at 2 pixels per FWHM changes a pixel by under 1 %.
 */
export function blurVariance(inst: Instrument): number {
  const p = pixelScaleArcsec(inst)
  const core = (0.42 * inst.filter.lambdaEff * 1e-9) / inst.aperture / ARCSEC
  return (inst.opticalBlur ** 2 + inst.pointingJitter ** 2 + core ** 2) / (p * p) + 1 / 12
}

/**
 * Add a galaxy of `electrons` in total, centred at pixel (x, y), to an
 * image. `rotation` is the detector's (deg, position angle of +y, east of
 * north; +x is then 90° west of it: east is to the left).
 */
export function addGalaxy(
  img: Float32Array | Float64Array, w: number, h: number, g: SkyGalaxy, x: number, y: number, electrons: number,
  pixelScale: number, rotation: number, blur: number,
): void {
  const e = Math.hypot(g.e1, g.e2)
  const axisRatio = (1 - e) / (1 + e)
  // Angle of the major axis from +y towards −x (east), on the detector.
  const phi = 0.5 * Math.atan2(g.e2, g.e1) - (rotation * Math.PI) / 180
  const mx = -Math.sin(phi), my = Math.cos(phi)
  const parts: [typeof DISC, number, number][] = [
    [DISC, 1 - g.bulge, g.discScale * HALF_LIGHT], [BULGE, g.bulge, g.bulgeRadius],
  ]
  for (const [profile, share, radius] of parts) {
    if (share <= 0) continue
    for (let k = 0; k < profile.weight.length; k++) {
      const flux = electrons * share * profile.weight[k]
      const a2 = ((profile.sigma[k] * radius) / pixelScale) ** 2, b2 = a2 * axisRatio ** 2
      // Covariance along x and y, blur included, and its inverse.
      const cxx = a2 * mx * mx + b2 * my * my + blur, cyy = a2 * my * my + b2 * mx * mx + blur, cxy = (a2 - b2) * mx * my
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
