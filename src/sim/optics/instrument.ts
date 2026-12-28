import { ARCSEC, DEG } from '../astro/constants'
import { vectorToRadec } from '../astro/frames'
import { photonRate, type Filter } from '../sky/photometry'
import { fromStandard, pixelToStandard, tangentPlane, toStandard } from '../sky/projection'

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
  /**
   * How far from round star images are: δ = (Qa − Qb)/(Qa + Qb), Q their
   * second moments along the long and short axes; about twice their
   * ellipticity (a − b)/(a + b). `astigmatism`: at the corner of the field,
   * pointing away from the optical axis and growing as the distance from it
   * squared (third-order astigmatism, a little out of focus). `trailing`: σ
   * of each component of what imperfect guiding adds, the same all over a
   * frame and different in the next. Without it, images are round.
   */
  imageShape?: { astigmatism: number, trailing: number }
  pointingError: number   // deg, σ of the error in where the mount reports it points
  rotationError: number   // deg, σ of the error in the reported field rotation
  detector: Detector      // each chip, for a mosaic
  flatLampRate: number    // e⁻ s⁻¹ per pixel from the flat-field lamp
  /**
   * For a camera of several CCDs: where the middle of each lies on the focal
   * plane, in pixels from the optical axis (along the detectors' x and y).
   */
  chips?: { x: number, y: number }[]
  /** For a camera with a filter wheel: its filters, and the throughput with each. `filter` and `throughput` above are the first's. */
  filters?: { filter: Filter, throughput: number }[]
}

/** The camera with one of its filters in the beam (by name); as it is, dust and all, if that one is in already. */
export function withFilter(inst: Instrument, name: string | undefined): Instrument {
  if (name === undefined || name === inst.filter.name) return inst
  const f = inst.filters?.find(x => x.filter.name === name)
  if (!f) throw new Error(`${inst.id} has no ${name} filter`)
  return { ...inst, ...f }
}

/** Half the diagonal of everything the camera images, pixels from the optical axis. */
export function fieldReach(inst: Instrument): number {
  const { nx, ny } = inst.detector
  return Math.max(...(inst.chips ?? [{ x: 0, y: 0 }]).map(c => Math.hypot(Math.abs(c.x) + nx / 2, Math.abs(c.y) + ny / 2)))
}

/** The field across, arcmin (gaps included). */
export function fieldWidth(inst: Instrument): number {
  const span = 2 * Math.max(...(inst.chips ?? [{ x: 0, y: 0 }]).map(c => Math.abs(c.x) + inst.detector.nx / 2))
  return (span * pixelScaleArcsec(inst)) / 60
}

/**
 * Where a chip's middle points (deg), for a camera whose optical axis points
 * at `p`: so that each chip can be treated as a camera of its own. The
 * position angle changes too, because north is not parallel across the
 * field. A chip's own tangent plane and the whole camera's differ in scale by
 * the square of the angle between them: 1 part in 10⁵ at 10′, 0.02 pixels
 * across a chip.
 */
export function chipPointing(inst: Instrument, p: Pointing, chip: number | undefined): Pointing {
  const c = chip === undefined ? undefined : inst.chips?.[chip]
  if (!c) return p
  const scale = pixelScale(inst)
  const tp = tangentPlane(p.ra, p.dec)
  const at = (x: number, y: number) => fromStandard(tp, ...pixelToStandard(x, y, scale, p.rotation, 1, 1))
  const { ra, dec } = vectorToRadec(at(c.x, c.y))
  // The direction of +y there, a pixel further on.
  const local = tangentPlane(ra / DEG, dec / DEG)
  const [xi, eta] = toStandard(local, at(c.x, c.y + 100))!
  return { ra: ra / DEG, dec: dec / DEG, rotation: Math.atan2(xi, eta) / DEG }
}

/**
 * How star images are stretched at (x, y), pixels from the optical axis:
 * (Qxx − Qyy, 2 Qxy) / (Qxx + Qyy) on the detector, of the part of the blur
 * that aberrations and jitter make (diffraction and the square pixels, round,
 * dilute it: by a sixth for the mosaic camera). `trail`: this frame's guiding.
 */
export function imageShapeAt(inst: Instrument, x: number, y: number, trail: readonly [number, number] = [0, 0]): [number, number] {
  if (!inst.imageShape) return [0, 0]
  const a = inst.imageShape.astigmatism / fieldReach(inst) ** 2
  return [a * (x * x - y * y) + trail[0], 2 * a * x * y + trail[1]]
}

/** Where a camera points: field centre and position angle of +y, east of north, deg. */
export interface Pointing { ra: number, dec: number, rotation: number }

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
