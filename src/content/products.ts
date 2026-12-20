import type { Image, ImageHeader } from '../sim/pipeline/image'
import type { DataProduct } from '../sim/products'

/**
 * Product kinds and their data shapes. A kind is a contract between the
 * stages that make it and the stages that read it: add a field freely, but
 * change or remove one only with a version bump of every stage involved.
 */
export const KIND = {
  IMAGE: 'image',
  SOURCE_CATALOG: 'source-catalog',
  CALIBRATED_CATALOG: 'calibrated-catalog',
} as const

/** Detections on one image, in pixel coordinates (instrumental). */
export interface SourceCatalog {
  image: string                 // id of the image product
  header: ImageHeader
  width: number
  height: number
  x: number[]
  y: number[]
  flux: number[]                // e⁻, background subtracted, in the aperture
  fluxErr: number[]
  peak: number[]                // e⁻ above background
  area: number[]                // pixels above threshold
  flags: number[]               // Image MASK bits touching the aperture
  apertureRadius: number        // pixels
  background: number            // e⁻ per pixel (median)
  noise: number                 // e⁻ per pixel (robust σ)
}

/** A catalog tied to the sky: astrometric and photometric calibration applied. */
export interface CalibratedCatalog {
  sources: string               // id of the source catalog
  ra: number[]                  // deg, ICRS
  dec: number[]                 // deg
  mag: number[]                 // V
  magErr: number[]
  x: number[]
  y: number[]
  /** Id of the reference star matched to each source, or '' */
  match: string[]
  wcs: Wcs
  zeroPoint: number             // mag for 1 e⁻/s
  zeroPointScatter: number      // mag
  astrometricRms: number        // arcsec
  epochJD: number
}

/**
 * Pixel ↔ sky: standard coordinates (rad) on the plane tangent at
 * (crval) = A · (x − cx, y − cy) + b.
 */
export interface Wcs {
  crval: [number, number]       // deg, tangent point
  crpix: [number, number]
  /** ξ = a[0] dx + a[1] dy + a[2]; η = a[3] dx + a[4] dy + a[5] (radians) */
  a: [number, number, number, number, number, number]
}

export const imageOf = (p: DataProduct): Image => p.data as Image
export const isFrame = (frame: ImageHeader['frame']) => (p: DataProduct) =>
  p.kind === KIND.IMAGE && imageOf(p).header.frame === frame && imageOf(p).unit !== 'e-'
export const isCalibratedImage = (p: DataProduct) => p.kind === KIND.IMAGE && imageOf(p).unit === 'e-'
