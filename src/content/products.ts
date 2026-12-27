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
  LIGHT_CURVES: 'light-curves',
  VARIABLE_CATALOG: 'variable-catalog',
  PERIOD_LUMINOSITY: 'period-luminosity',
  GALAXY_DISTANCE: 'galaxy-distance',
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
  mag: number[]                 // V; NO_MAG where the flux came out negative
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
  /** The frame it was measured on. */
  header: ImageHeader
  /** Image MASK bits touching each source (saturated, cosmic ray, hot, edge). */
  flags: number[]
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

/** Written for a magnitude that is undefined (noise took the flux below zero), as in most catalogs. */
export const NO_MAG = 99

/** One star's brightness, frame after frame. */
export interface LightCurve {
  /** The variable star the finding chart names here, or a name made up from the field and its rank ('IC 1613 V3'). */
  name: string
  /** Is `name` from the chart? */
  charted: boolean
  /** Index into the product's fields. */
  field: number
  ra: number                    // deg
  dec: number
  jd: number[]                  // Julian date at the Sun, mid-exposure
  mag: number[]                 // V
  magErr: number[]
  mean: number                  // median magnitude
  /** How many times larger its scatter (χ²) is than that of stars as bright. */
  excess: number
}

/**
 * Light curves from many calibrated frames of one or more fields: every
 * frame's zero point refined by the field's constant stars, and the stars
 * that vary, with how steady all the others are.
 */
export interface LightCurves {
  instrumentId: string
  structureId: string
  fields: {
    name: string
    ra: number                  // deg, reported pointing
    dec: number
    frames: number
    comparisons: number         // constant stars that set the zero points
    /** Every star measured: mean V and scatter, mag. */
    mean: number[]
    rms: number[]
  }[]
  variables: LightCurve[]
}

/** A periodic variable: its period and the light curve folded on it. */
export interface PeriodicStar {
  name: string
  charted: boolean
  field: string
  ra: number                    // deg
  dec: number
  period: number                // days
  periodErr: number
  /** Magnitude of the mean flux over a cycle, V. */
  meanV: number
  meanVErr: number
  amplitude: number             // mag, faintest minus brightest
  epoch: number                 // JD at the Sun of maximum light
  /** V(φ) = c₀ + Σ c₂ₖ₋₁ cos 2πkφ + c₂ₖ sin 2πkφ, φ from JD `t0`. */
  fit: { t0: number, c: number[] }
  /** Share of the star's variation that the periodic curve explains, 0..1. */
  explained: number
  epochs: number
}

export interface VariableCatalog {
  curves: string                // id of the light curves
  instrumentId: string
  stars: PeriodicStar[]
  /** Variables for which no period was found. */
  unsolved: string[]
}

/** Cepheids' luminosity against their period: M_V = slope (log₁₀ P − 1) + zero. */
export interface PeriodLuminosity {
  slope: number
  slopeErr: number
  zero: number                  // M_V at P = 10 days
  zeroErr: number
  /** Covariance of slope and zero. */
  cov: number
  scatter: number               // mag, intrinsic, about the line
  rv: number                    // extinction: A_V = rv · E(B−V)
  stars: { name: string, period: number, meanV: number, ebv: number, parallax: number, parallaxErr: number, absV: number, absVErr: number }[]
}

export interface GalaxyDistance {
  field: string
  modulus: number               // mag, true (dust removed)
  modulusErr: number
  parsecs: number
  scatter: number               // mag, of single stars about the relation
  stars: { name: string, period: number, meanV: number, modulus: number, used: boolean }[]
}

/** Which telescope an image comes from: frames of two telescopes do not mix. */
export const telescopeOf = (p: DataProduct) => (p.data as Image).header.structureId

export const imageOf = (p: DataProduct): Image => p.data as Image
export const isFrame = (frame: ImageHeader['frame']) => (p: DataProduct) =>
  p.kind === KIND.IMAGE && imageOf(p).header.frame === frame && imageOf(p).unit !== 'e-'
export const isCalibratedImage = (p: DataProduct) => p.kind === KIND.IMAGE && imageOf(p).unit === 'e-'
