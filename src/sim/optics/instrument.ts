import { ARCSEC } from '../astro/constants'
import { photonRate, type Filter } from '../sky/photometry'

/**
 * A camera on a telescope, by its physical parameters. Everything the image
 * synthesis does follows from these numbers; upgrades change them.
 */
export interface Instrument {
  id: string
  name: string
  aperture: number        // m, entrance pupil diameter
  obstruction: number     // central obstruction, fraction of the diameter (0 for a refractor or lens)
  focalLength: number     // m
  throughput: number      // optics transmission × detector QE in the band, 0..1
  filter: Filter
  opticalBlur: number     // arcsec, Gaussian σ of the optics' aberrations
  pointingJitter: number  // arcsec, Gaussian σ of mount jitter during an exposure
  pointingError: number   // deg, σ of the error in where the mount reports it points
  rotationError: number   // deg, σ of the error in the reported field rotation
  detector: Detector
  flatLampRate: number    // e⁻ s⁻¹ per pixel from the flat-field lamp
}

export interface Detector {
  nx: number
  ny: number
  pixelSize: number       // m
  readNoise: number       // e⁻ rms
  gain: number            // e⁻ per ADU
  bias: number            // ADU
  darkCurrent: number     // e⁻ s⁻¹ per pixel
  fullWell: number        // e⁻
  prnu: number            // pixel response non-uniformity, rms fraction
  hotPixelFraction: number
  vignetting: number      // fractional light loss at the corners
}

/** Pixel scale, rad per pixel. */
export function pixelScale(inst: Instrument): number {
  return inst.detector.pixelSize / inst.focalLength
}

export function pixelScaleArcsec(inst: Instrument): number {
  return pixelScale(inst) / ARCSEC
}

/** Collecting area, m². */
export function collectingArea(inst: Instrument): number {
  return (Math.PI / 4) * inst.aperture ** 2 * (1 - inst.obstruction ** 2)
}

/** Error function (Abramowitz & Stegun 7.1.26, good to 1.5e-7). */
function erf(x: number): number {
  const t = 1 / (1 + 0.3275911 * x)
  return 1 - t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-x * x)
}

/**
 * How long a star of this magnitude takes to fill its brightest pixel, s:
 * for a star centred on a pixel, with a Gaussian image as wide as the
 * instrument's blur (diffraction left out: right when the blur is larger).
 */
export function fillTime(inst: Instrument, vmag: number): number {
  const sigma = Math.hypot(inst.opticalBlur, inst.pointingJitter) / pixelScaleArcsec(inst) // pixels
  const share = erf(0.5 / (Math.SQRT2 * sigma)) ** 2
  return inst.detector.fullWell / (share * photonRate(vmag, inst.filter) * collectingArea(inst) * inst.throughput)
}
