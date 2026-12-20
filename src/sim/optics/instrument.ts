import { ARCSEC } from '../astro/constants'
import type { Filter } from '../sky/photometry'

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
