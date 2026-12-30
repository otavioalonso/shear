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
  MOSAIC_CALIBRATION: 'mosaic-calibration',
  MOSAIC_EXPOSURE: 'mosaic-exposure',
  COLOUR_IMAGE: 'colour-image',
  COLOUR_CATALOG: 'colour-catalog',
  PHOTOMETRIC_REDSHIFTS: 'photometric-redshifts',
  PSF_MODEL: 'psf-model',
  SHAPE_CATALOG: 'shape-catalog',
  SHEAR_TEST: 'shear-test',
  MASS_MAP: 'mass-map',
  GALAXY_SLICES: 'galaxy-slices',
  SURVEY: 'survey',
  SHEAR_FIELDS: 'shear-fields',
  SHEAR_CORRELATIONS: 'shear-correlations',
  COSMOLOGY_FIT: 'cosmology-fit',
  COSMOLOGY: 'cosmology',
  NEW_LIGHTS: 'new-lights',
  FOLLOW_UP_FRAME: 'follow-up-frame',
  SUPERNOVA_CURVE: 'supernova-curve',
  SUPERNOVA_FIT: 'supernova-fit',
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
  mag: number[]                 // in the frame's filter; NO_MAG where the flux came out negative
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
  /** Which way is north, deg (as header.pointing.rotation, but measured from the known stars; absent if too few matched). */
  rotation?: number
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

/** What the frames of a mosaic camera have in common with each other. */
export interface MosaicHeader {
  structureId: string
  instrumentId: string
  jobId: string
  filter: string
  exposure: number              // s
  startJD: number
  target?: string
  /** Where the mount said the middle of the field was, deg. */
  pointing: { ra: number, dec: number, rotation: number }
  focuser?: number              // mm
}

/** A mosaic camera's master frames in one filter, chip by chip. */
export interface MosaicCalibration {
  header: MosaicHeader
  width: number                 // of each chip, pixels
  height: number
  chips: {
    /** Bias of each column, ADU. */
    bias: Float32Array
    /** Response of each pixel, in units of FLAT_STEP; 1 is the chip's median. */
    flat: Uint16Array
  }[]
}
/** Fine enough: a thirtieth of the flat's own photon noise. */
export const FLAT_STEP = 1 / 32768

/** One chip of a reduced mosaic exposure. */
export interface MosaicChip {
  /** Its centre, in pixels from the optical axis. */
  at: { x: number, y: number }
  width: number
  height: number
  wcs: Wcs
  matched: number               // known stars
  astrometricRms: number        // arcsec
  zeroPoint: number             // mag for 1 e⁻/s in the source aperture
  zeroPointScatter: number
  background: number            // e⁻ per pixel
  noise: number                 // e⁻ per pixel
  fwhm: number                  // arcsec
  /** Magnitude of a star 5σ above the sky in the source aperture. */
  depth: number
  /** The chip's picture, sky subtracted, in blocks of `binning` × `binning` pixels: electrons = lo + step × value. */
  preview: { width: number, height: number, binning: number, lo: number, step: number, pixels: Uint16Array }
}

/** One exposure of a mosaic camera, reduced: every chip on the sky, and every source on them. */
export interface MosaicExposure {
  header: MosaicHeader
  pixelScale: number            // arcsec
  apertureRadius: number        // pixels
  chips: MosaicChip[]
  sources: {
    chip: Uint8Array
    x: Float32Array             // pixels on the chip
    y: Float32Array
    ra: Float64Array            // deg
    dec: Float64Array
    /** nJy (AB 31.4 is 1 nJy), in the aperture, scaled to a star's total. */
    flux: Float32Array
    fluxErr: Float32Array
    spread: Float32Array        // SPREAD_MODEL (astrometry.ts): 0 for a star
    spreadErr: Float32Array
    flags: Uint8Array           // Image MASK bits
  }
  /** Cut-outs of sources for measuring shapes (r and i only; exposures taken before there was a use for them have none). */
  stamps?: {
    size: number                // pixels on a side
    source: Uint32Array         // which source each is of; pixel (0, 0) is at its rounded place − size / 2
    step: Float32Array          // e⁻ per unit of its pixels
    pixels: Int16Array          // one after the other, sky subtracted
  }
}

/** Three filters laid over each other. */
export interface ColourImage {
  field: string
  /** Shown as red, green and blue. */
  filters: [string, string, string]
  ra: number                    // deg, centre
  dec: number
  pixelScale: number            // arcsec; north up, east left
  width: number
  height: number
  /** R, G, B, row by row from the bottom (south). */
  rgb: Uint8Array
}

/** Sources found in i, with their light in every filter. */
export interface ColourCatalog {
  field: string
  structureId: string
  ra0: number                   // deg, the field's centre
  dec0: number
  filters: string[]
  ra: Float64Array
  dec: Float64Array
  /** By filter, nJy; a source not detected there has flux 0 and an error of half the detection limit. */
  flux: Float32Array[]
  fluxErr: Float32Array[]
  /** 1: a point, as far as the frames can tell. */
  star: Uint8Array
  flags: Uint8Array
}

/** Distances from colours: a redshift for every galaxy bright enough. */
export interface PhotometricRedshifts {
  catalog: string               // id
  field: string
  index: Uint32Array            // rows of the catalog
  /** Where they are, deg (not in results of version 1). */
  ra?: Float64Array
  dec?: Float64Array
  redshift: Float32Array        // the most probable
  low: Float32Array             // the middle 68 % of the probability lies between
  high: Float32Array
  type: Float32Array            // spectral type at the best fit, 0 elliptical to 5 starburst
  /** How likely the true redshift is within 0.06 (1 + z) of it. */
  odds: Float32Array
  /** Galaxies per redshift interval of `dz`, each spread over its probability. */
  nz: number[]
  dz: number
}

/** The star image of exposures of one field, wherever in it: a polynomial for every Fourier mode (sim/pipeline/shapes.ts). */
export interface PsfModel {
  /** Of the first. */
  header: MosaicHeader
  order: number
  /** Pixels from the optical axis that count as 1 in the polynomial. */
  reach: number
  exposures: {
    id: string
    /** Coefficients, [term][mode]; terms 1, u, v, u², uv, v²… */
    re: Float32Array[]
    im: Float32Array[]
    stars: number
  }[]
}

/** Shapes of galaxies, ready to be averaged into shears: Σ w e / (Σ w r / Σ w + selection) / Σ w. */
export interface ShapeCatalog {
  field: string
  ra0: number                   // deg, the field's centre
  dec0: number
  weight: number                // arcsec, σ of the weight the shapes were measured with
  cuts: { snr: number, size: number }
  ra: Float64Array
  dec: Float64Array
  /** Ellipticity as (e1, e2), position angle from north to east. */
  e1: Float32Array
  e2: Float32Array
  /** How much each one's e changes per unit of shear: noisy, only its mean means something. */
  r: Float32Array
  /** What each counts in a mean. */
  w: Float32Array
  size: Float32Array
  snr: Float32Array
  selection: number             // response of the selection
  area: number                  // square arcminutes
  /** s they were exposed for, all together, by filter (not in results of version 1). */
  exposures?: Record<string, number>
  /** One frame as deep as all of them together: what a simulation needs. */
  frame: { instrumentId: string, filter: string, zeroElectrons: number, noise: number }
}

/** What image simulations say of a way to measure shear: measured = (1 + m) true + c. */
export interface ShearTest {
  shapes: string                // id of the catalog whose settings were tested
  field: string
  m: number
  mErr: number
  c: number
  cErr: number
}

/** The matter in front of a field's galaxies, by how it bends their light. */
export interface MassMap {
  field: string
  cluster: string
  redshift: number
  ra: number                    // deg, of the middle
  dec: number
  /** Convergence, `n` × `n`, row by row from the south, east to the left. */
  n: number
  width: number                 // arcmin across
  kappa: Float32Array
  noise: number                 // r.m.s. of the same made from shapes turned by 45°
  m200: number                  // 1e14 solar masses
  m200Low: number
  m200High: number
  c200: number
  /** The map over the field's picture (or over black): R, G, B, row by row from the south. */
  picture: { width: number, height: number, rgb: Uint8Array }
}

/** Galaxies of one calibration field sorted by distance, and what each slice is good for: the recipe for a survey. */
export interface GalaxySlices {
  field: string
  /** s, by filter, that shapes were measured in. */
  exposures: Record<string, number>
  /** Photometric redshifts between which each slice lies. */
  edges: number[]
  /** Width of the redshift intervals of `nz`. */
  dz: number
  slices: {
    /** Galaxies per square arcminute of detector, as many as count (by weight). */
    density: number
    /** Scatter of one such galaxy's shear, per component. */
    sigma: number
    /** Share at each true redshift, from those measured with a spectrograph. */
    nz: number[]
    /** Error of each of these, from how few spectra there are: √Σu² / Σu over those in the interval, u their weights. */
    nzErr: number[]
    mean: number
    meanErr: number
    spectra: number
  }[]
  /** Of the shear test: measured = (1 + m) true. */
  m: number
  mErr: number
  /** The galaxies themselves: slice, place (deg), weight. */
  galaxies: { slice: Uint8Array, ra: Float64Array, dec: Float64Array, w: Float32Array }
}

/** What a survey (sim/survey.ts) brought home. */
export interface SurveyData {
  survey: string
  structureId: string
  instrumentId: string
  filters: string[]
  exposure: number              // s, in each filter
  across: number                // fields on a side
  fields: Uint16Array           // the numbers of those taken
}

/** Shear all over a survey: every galaxy's, averaged in pixels, by slice. */
export interface ShearFields {
  survey: string
  /** Square degrees of the fields taken. */
  area: number
  size: number                  // pixels on a side; row by row from the south, x to the east
  pixel: number                 // rad
  slices: { count: Uint8Array, g1: Int16Array, g2: Int16Array }[]
  /** Shear per unit of g1, g2 (position angle from the plane's north to its east). */
  step: number
  recipe: Omit<GalaxySlices, 'galaxies'>
  /** The matter in front of all of them, smoothed: R, G, B, row by row from the south, east to the right. */
  picture: { width: number, height: number, rgb: Uint8Array }
}

/** How alike the shears are, by distance apart and by slices. */
export interface ShearCorrelations {
  survey: string
  area: number                  // sr on detectors
  theta: number[]               // rad
  separations: { r: number[], w: number[] }[]
  plus: number[][]              // [pair of slices, 11 12 … 22 …][separation]
  minus: number[][]
  pairs: number[][]
  recipe: Omit<GalaxySlices, 'galaxies'>
}

/** Universes that fit: samples of their probability. */
export interface CosmologyFit {
  survey: string
  model: string
  names: string[]
  /** One after the other, `names.length` numbers each. */
  samples: Float32Array
  best: number[]
  chi2: number
  dof: number
}

/** What the fit says, once it was allowed to be seen. */
export interface CosmologyResult {
  survey: string
  model: string
  values: { name: string, value: number, error: number, truth: number }[]
}

/** nJy ↔ AB magnitude (Oke & Gunn 1983: 3631 Jy is magnitude 0). */
export const AB_NJY = 31.4
export const abMagnitude = (nJy: number) => (nJy > 0 ? AB_NJY - 2.5 * Math.log10(nJy) : NO_MAG)

/** Which field a mosaic exposure is of (and which telescope took it): by the name it was given, or its coordinates. */
export const fieldOf = (p: DataProduct) => {
  const h = (p.data as MosaicExposure).header
  return `${h.structureId}|${fieldName(h)}`
}
/** The same for products that say which field they are of themselves. */
export const fieldNamed = (p: DataProduct) => `|${(p.data as { field: string }).field}`
export const fieldName = (h: MosaicHeader) => h.target ?? `${h.pointing.ra.toFixed(2)} ${h.pointing.dec >= 0 ? '+' : ''}${h.pointing.dec.toFixed(2)}`

/** Which telescope an image comes from: frames of two telescopes do not mix. */
export const telescopeOf = (p: DataProduct) => (p.data as Image).header.structureId

export const imageOf = (p: DataProduct): Image => p.data as Image
export const isFrame = (frame: ImageHeader['frame']) => (p: DataProduct) =>
  p.kind === KIND.IMAGE && imageOf(p).header.frame === frame && imageOf(p).unit !== 'e-'
export const isCalibratedImage = (p: DataProduct) => p.kind === KIND.IMAGE && imageOf(p).unit === 'e-'

/** What was not there before: two exposures of a field through the same filter, one taken from the other. */
export interface NewLights {
  field: string
  filter: string
  structureId: string
  /** Julian dates of the two exposures. */
  before: number
  after: number
  /** nJy: 5σ for a star on empty sky. */
  limit: number
  /** Pixels on a side of the cut-outs. */
  size: number
  pixelScale: number            // arcsec
  lights: {
    /** a, b, c...: brightest first. */
    name: string
    ra: number                  // deg
    dec: number
    flux: number                // nJy more than before
    err: number
    /** The nearest galaxy that it may belong to, if there is one: how far from it, and its redshift, if it is on record. */
    host?: { ra: number, dec: number, mag: number, arcsec: number, redshift?: number }
    /** Before, after, difference; nJy a pixel, row by row. */
    cutouts: [Float32Array, Float32Array, Float32Array]
  }[]
}

/** A small window around one target, reduced (content/mosaic.ts, reduceWindow). */
export interface FollowUpFrame {
  header: MosaicHeader
  /** Of the cut-out's pixels. */
  wcs: Wcs
  size: number
  /** nJy a pixel, sky subtracted; the target near the middle. */
  pixels: Float32Array
  /** Star images: σ, pixels. */
  sigma: number
  /** nJy a pixel: noise on empty sky, the sky's own level, and what one electron is. */
  noise: number
  sky: number
  perElectron: number
  /** Everything clear in the whole window: where, and its light (nJy, lightAt in sim/pipeline/subtract.ts). */
  stars: { ra: Float64Array, dec: Float64Array, light: Float32Array }
}

/** How a supernova's light rose and faded. */
export interface SupernovaCurve {
  name: string
  field: string
  ra: number                    // deg, measured
  dec: number
  /** One entry for each frame: middle of the exposure (JD), filter, nJy and its error. */
  jd: Float64Array
  filter: string[]
  flux: Float32Array
  err: Float32Array
  /** Its galaxy's redshift, if it is on record. */
  redshift?: number
  /** How well it was measured, for each filter: seconds exposed, error of a source too faint to add noise (nJy), how well frames are scaled to each other (relative), and the noise of the earlier picture, common to all (nJy). */
  quality: Record<string, { exposure: number, noise: number, floor: number, reference: number }>
}

/** The SALT3 model laid through one light curve. */
export interface SupernovaFit {
  name: string
  redshift: number
  /** 0: from its galaxy's spectrum. */
  redshiftErr: number
  t0: number                    // JD of the peak
  mB: number                    // its peak in B, as it would look without redshift
  x1: number
  c: number
  /** Covariance of mB, x1, c. */
  cov: number[][]
  chi2: number
  dof: number
  /** Is it one, and measured well enough? */
  typeIa: boolean
  quality: SupernovaCurve['quality']
}
