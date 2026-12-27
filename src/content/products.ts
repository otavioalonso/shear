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
  ASTROMETRIC_CATALOG: 'astrometric-catalog',
  PARALLAX_SOLUTION: 'parallax-solution',
  FOCUS_CURVE: 'focus-curve',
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
  /**
   * Lens distortion, if solved for: with u = dx / norm, v = dy / norm, add
   * xi[0] u² + xi[1] u v + xi[2] v² to ξ, and likewise eta to η (radians).
   */
  distortion?: { norm: number, xi: number[], eta: number[] }
}

/**
 * Precise pixel positions on one calibrated frame, with their errors, and the
 * known (reference-catalog) stars identified in it. Positions only: no
 * astrometric solution is assumed, so relative astrometry (parallax, proper
 * motion) can be measured from a set of these without presupposing the answer.
 */
export interface AstrometricCatalog {
  sources: string               // id of the source catalog
  image: string                 // id of the calibrated image
  header: ImageHeader           // of the image: epoch, pointing, observer position
  epochJD: number               // mid-exposure
  width: number
  height: number
  x: number[]                   // pixels, windowed centroid
  y: number[]
  xErr: number[]                // pixels, 1σ from photon and background noise
  yErr: number[]
  flux: number[]                // e⁻, from the source catalog
  snr: number[]
  flags: number[]               // Image MASK bits (saturated, cosmic ray, hot, edge) near the star
  /** Reference-catalog id of each source if it is a known nearby star ('Wolf 359'), else '' */
  known: string[]
  fwhm: number                  // arcsec, measured from bright unsaturated stars
  /** How much wider than a star each source is (SExtractor's SPREAD_MODEL): 0 for a star, positive for a galaxy. */
  spread: number[]
  spreadErr: number[]
}

/** Is source `i` a point, as far as this frame can tell? SPREAD_MODEL's usual cut (Desai et al. 2012), 3σ. */
export const isPointlike = (cat: AstrometricCatalog, i: number) => cat.spread[i] < 0.003 + 3 * cat.spreadErr[i]

/** One star's astrometric solution from several epochs. */
export interface StarAstrometry {
  id: string                    // reference-catalog id, or 'field:<index>' in the first frame
  ra: number                    // deg, position used for the parallax factors
  dec: number
  parallax: number              // mas, relative to the reference stars
  parallaxErr: number           // mas
  pmra: number                  // mas/yr, μα cos δ, relative
  pmdec: number                 // mas/yr
  pmraErr: number
  pmdecErr: number
  chi2: number
  dof: number
  epochs: number                // frames used
  /** The reference catalog's (Gaia) parallax for comparison, mas; 0 if none. */
  catalogParallax: number
}

/**
 * Parallax and proper motion from repeated frames of one field: per-frame
 * plate solutions onto a reference frame of background stars, then a
 * five-parameter fit for each target.
 */
export interface ParallaxSolution {
  catalogs: string[]            // ids of the astrometric catalogs, by epoch
  instrumentId: string
  field: { ra: number, dec: number } // deg, the first frame's reported pointing
  referenceEpochJD: number      // epoch of the fitted positions
  references: number            // reference stars kept after clipping
  errorFloor: number            // mas, added in quadrature to every position (from the reference stars' scatter)
  frames: { jd: number, observerAU: [number, number, number], refRms: number, refs: number }[]
  stars: StarAstrometry[]
}

/**
 * Star sizes in frames taken at several focuser settings, and the setting
 * where they are smallest (from a parabola fitted to FWHM²).
 */
export interface FocusCurve {
  images: string[]              // ids of the raw frames
  instrumentId: string
  structureId: string
  focuser: number[]             // mm, by frame
  fwhm: number[]                // arcsec, median over bright stars, by frame
  fwhmErr: number[]             // arcsec
  stars: number[]               // stars measured, by frame
  best: number                  // mm, focuser reading at the minimum
  bestErr: number               // mm, 1σ
  minFwhm: number               // arcsec, at the minimum (from the fit)
}

export const imageOf = (p: DataProduct): Image => p.data as Image
export const isFrame = (frame: ImageHeader['frame']) => (p: DataProduct) =>
  p.kind === KIND.IMAGE && imageOf(p).header.frame === frame && imageOf(p).unit !== 'e-'
export const isCalibratedImage = (p: DataProduct) => p.kind === KIND.IMAGE && imageOf(p).unit === 'e-'
