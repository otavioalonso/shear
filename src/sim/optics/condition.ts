import { ARCSEC } from '../astro/constants'
import type { Instrument } from './instrument'

/**
 * The state of a telescope's optics during one exposure: how much of the
 * aperture is covered by dust, and how far the detector sits from focus.
 * Recorded in the job when the exposure starts, so the image stays a pure
 * function of the job even after the telescope is cleaned or refocused.
 */
export interface OpticsState {
  /** Fraction of the aperture area covered by dust, 0..1. */
  dust: number
  /** Distance of the detector from best focus, m (either sign). */
  defocus: number
  /** The focuser's reading, mm (what the observer sees, not the truth). */
  focuser: number
}

/**
 * The Gaussian σ (arcsec) standing in for defocus blur. Out of focus by δ,
 * a point spreads into a uniform disc of diameter δ/N on the detector
 * (N = f/D, geometric optics); a uniform disc of radius a has a per-axis
 * second moment a²/4, so the Gaussian with the same second moment has
 * σ = δ/(4N) on the detector, i.e. δ/(4N f) rad on the sky.
 * Left out: the disc's sharp edge (a defocused star is a flat disc, not a
 * Gaussian); with the optics' own blur added, the difference in measured
 * size is a few per cent, and FWHM² stays quadratic in δ, which is what
 * focusing relies on.
 */
export function defocusSigma(inst: Instrument, defocus: number): number {
  const N = inst.focalLength / inst.aperture
  return Math.abs(defocus) / (4 * N) / inst.focalLength / ARCSEC
}

/**
 * The instrument as it performs in this state: dust blocks its share of
 * the aperture (throughput × (1 − dust)), and defocus adds to the optical
 * blur in quadrature (independent blurs convolve).
 * Left out: the light dust scatters into a wide halo rather than blocking
 * (a fraction of each star's light spread over degrees: far below the sky
 * background per pixel for all but the brightest stars).
 */
export function withOptics(inst: Instrument, state: OpticsState): Instrument {
  const dust = Math.max(0, Math.min(1, state.dust))
  return {
    ...inst,
    throughput: inst.throughput * (1 - dust),
    opticalBlur: Math.hypot(inst.opticalBlur, defocusSigma(inst, state.defocus)),
  }
}
