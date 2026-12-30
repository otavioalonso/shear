import { Vector3 } from 'three'
import { ARCSEC, AU, DEG } from '../astro/constants'
import { radecToVector } from '../astro/frames'
import { helioPosition } from '../astro/heliocentric'
import { julianDate } from '../astro/time'
import type { Body } from '../body'
import { contentHash } from '../hash'
import { MASK, type Image } from '../pipeline/image'
import { SIM_DT } from '../player'
import { gaussian, poisson, seedRandom } from '../random'
import { apparentDirection } from '../sky/apparent'
import { galaxyMagnitude } from '../sky/galaxies'
import { photonRate, reddest, starColour } from '../sky/photometry'
import type { SkyModel } from '../sky/model'
import { fromStandard, pixelToStandard, standardToPixel, tangentPlane, toStandard } from '../sky/projection'
import { DEEP_DEPTH } from '../sky/synthetic'
import { lightFainterThan, offsetFrom, profile } from '../sky/resolved'
import { supernovaFlux } from '../sky/supernovae'
import { magnitudeAt } from '../sky/variables'
import { READOUT, type Job, type Universe } from '../world'
import { addGalaxy, galaxyBlur, stretchableVariance } from './galaxy'
import { chipPointing, collectingArea, fieldReach, imageShapeAt, pixelScale, pixelScaleArcsec, withFilter, type Instrument } from './instrument'
import { addPsf, buildPsf } from './psf'

/**
 * Raw image synthesis: what the detector reads out at the end of an
 * observation job. A pure function of the universe, the instrument, the
 * telescope and the job, so any client computes the same frame (on the same
 * JavaScript engine) and the facility can check it.
 *
 * The chain, per pixel:
 *   photons: stars (proper motion and parallax applied for the observer's
 *     position on its orbit; variable stars as bright as they are at
 *     mid-exposure), supernovae, galaxies and the zodiacal background, through the
 *     collecting area and throughput, spread by the PSF (optics/psf.ts),
 *     which changes over the field and between exposures;
 *   flat field: vignetting and pixel response non-uniformity;
 *   dark current (with hot pixels), cosmic-ray tracks;
 *   Poisson noise, full-well saturation with charge bleeding along columns;
 *   read noise, bias level with a fixed column pattern, gain, 16-bit ADC.
 *
 * The mount does not point exactly where it reports: the header holds the
 * requested pointing, the truth holds the real one. Solving for it is the
 * player's job (astrometric calibration).
 */

/** Zodiacal light far from the ecliptic, V mag per arcsec² (fainter in the main belt than at 1 AU). */
export const ZODIACAL_V = 23.0
/** It is sunlight on dust: the Sun's B − V (Ramírez et al. 2012), its slight reddening left out. */
const SUN_BV = 0.653
/** A resolved galaxy's light too faint to come apart, B − V: two fifths of it at 0, the rest at 1.2, as its stars are drawn (sky/resolved.ts). */
const GALAXY_BV = -2.5 * Math.log10(0.4 + 0.6 * 10 ** (-0.4 * 1.2))
/** Galactic cosmic rays outside a magnetosphere, hits per cm² per second. */
export const COSMIC_RATE = 4
const SILICON_DEPTH = 15e-6        // m, depletion depth
const ELECTRONS_PER_METRE = 80e6   // e⁻ per metre of track in silicon (80 per µm)
const ADC_MAX = 65535

export interface ObservationInput {
  universe: Universe
  body: Body
  structureId: string
  job: Job
  instrument: Instrument
  sky: SkyModel
  /** Which chip of a mosaic camera (instrument.chips). */
  chip?: number
  /** Which of several frames taken in one job, and as what: those of a calibration set, or the parts of a split exposure (`of` how many). */
  repeat?: { frame: 'bias' | 'flat', index: number } | { frame: 'science', index: number, of: number }
}

export interface ObservationTruth {
  ra: number          // deg, where the mount really pointed
  dec: number
  rotation: number
  /** Stars that fell on the detector: pixel position and electrons collected. */
  stars: { id: string, x: number, y: number, vmag: number, electrons: number, source: string }[]
  /** Galaxies centred on the detector, likewise, with their true shapes. */
  galaxies: { id: string, x: number, y: number, vmag: number, electrons: number, redshift: number, e1: number, e2: number, discScale: number }[]
  /** Which pixels really are saturated, cosmic-ray hit or hot (Image MASK bits). */
  mask: Uint8Array
}

export interface ObservationResult {
  image: Image
  truth: ObservationTruth
}

interface FixedPattern {
  flat: Float32Array       // vignetting × PRNU, mean about 1
  hot: Float32Array        // dark-current multiplier (1 for normal pixels)
  columnBias: Float32Array // ADU per column
}

const patterns = new Map<string, FixedPattern>()
/** Patterns kept: a 2048 × 2048 chip's take 32 MB. */
const PATTERN_LIMIT = 4

/**
 * The detector's fixed patterns: the same for every frame of one camera (so
 * calibration frames can remove them), different between cameras, and
 * between the chips of a mosaic. In a camera with several filters each has
 * its own flat field: how evenly pixels respond depends on how deep in the
 * silicon the light is absorbed, and so on its colour. (Taken as unrelated
 * from filter to filter; in real chips neighbouring bands look alike.)
 */
function fixedPattern(universe: Universe, structureId: string, inst: Instrument, chip?: number): FixedPattern {
  const key = `${universe.seed}|${structureId}|${inst.id}|${chip ?? ''}|${inst.filters ? inst.filter.name : ''}`
  const hit = patterns.get(key)
  if (hit) return hit
  const { nx, ny, prnu, vignetting, hotPixelFraction } = inst.detector
  const own = chip === undefined ? {} : { chip }
  const rng = seedRandom(contentHash({ seed: universe.seed, structureId, instrument: inst.id, fixed: 1, ...own }))
  const flatRng = inst.filters
    ? seedRandom(contentHash({ seed: universe.seed, structureId, instrument: inst.id, flat: inst.filter.name, ...own })) : rng
  const flat = new Float32Array(nx * ny)
  const hot = new Float32Array(nx * ny)
  const at = (chip !== undefined && inst.chips?.[chip]) || { x: 0, y: 0 }
  const cx = (nx - 1) / 2 - at.x, cy = (ny - 1) / 2 - at.y // the optical axis, in this chip's pixels
  const r2max = inst.chips ? fieldReach(inst) ** 2 : cx * cx + cy * cy
  for (let y = 0; y < ny; y++) {
    for (let x = 0; x < nx; x++) {
      const i = y * nx + x
      const r2 = ((x - cx) ** 2 + (y - cy) ** 2) / r2max
      flat[i] = (1 - vignetting * r2) * (1 + prnu * gaussian(flatRng))
      hot[i] = rng() < hotPixelFraction ? 50 + 950 * rng() : 1
    }
  }
  const columnBias = Float32Array.from({ length: nx }, () => 2 * gaussian(rng))
  const pattern = { flat, hot, columnBias }
  if (patterns.size >= PATTERN_LIMIT) patterns.delete(patterns.keys().next().value!)
  patterns.set(key, pattern)
  return pattern
}

/** What perfect master bias frames would find: the level of every column of a chip, ADU. */
export const biasColumns = (universe: Universe, structureId: string, inst: Instrument, chip?: number): Float32Array =>
  fixedPattern(universe, structureId, inst, chip).columnBias.map(v => inst.detector.bias + v)

/** The pattern of a square window in the middle of a chip. */
export const cropMiddle = <T extends Float32Array | Uint16Array>(a: T, nx: number, ny: number, n: number): T => {
  const out = new (a.constructor as new (n: number) => T)(n * n), x0 = (nx - n) / 2, y0 = (ny - n) / 2
  for (let y = 0; y < n; y++) out.set(a.subarray((y0 + y) * nx + x0, (y0 + y) * nx + x0 + n), y * n)
  return out
}
const middleOf = (p: FixedPattern, nx: number, ny: number, n: number): FixedPattern =>
  ({ flat: cropMiddle(p.flat, nx, ny, n), hot: cropMiddle(p.hot, nx, ny, n), columnBias: p.columnBias.slice((nx - n) / 2, (nx + n) / 2) })

export function synthesize(input: ObservationInput): ObservationResult {
  const { universe, body, structureId, job, sky, chip, repeat } = input
  const whole = withFilter(input.instrument, job.request.filter), { window } = job.request
  // A window is a small camera of its own, that sits where the first chip's middle is.
  const inst: Instrument = window ? { ...whole, chips: undefined, detector: { ...whole.detector, nx: window, ny: window } } : whole
  const band = inst.filter.name
  const { nx, ny } = inst.detector
  const req = job.request
  const frame = repeat?.frame ?? (req.frame === 'calibration' ? 'flat' : req.frame)
  const parts = repeat?.frame === 'science' ? repeat.of : 1
  const t = frame === 'bias' ? 0 : req.exposure / parts
  // Exposures in several filters, one after another, share one slew: the telescope tracks on while the wheel turns.
  const slew = req.filter && job.id.endsWith(`.${req.filter}`) ? job.id.slice(0, -req.filter.length - 1) : job.id
  const mount = seedRandom(contentHash({ seed: universe.seed, job: slew, structureId }))
  const fixed = window ? middleOf(fixedPattern(universe, structureId, whole, 0), whole.detector.nx, whole.detector.ny, window) : fixedPattern(universe, structureId, inst, chip)

  const startJD = julianDate(universe.epochJD, job.startTick * SIM_DT) + (parts > 1 ? (repeat!.index * (t + READOUT)) / 86400 : 0)
  const midJD = startJD + t / 2 / 86400
  const observer = body.params.orbit
    ? helioPosition(body.params.orbit, midJD).divideScalar(AU)
    : new Vector3()

  // Where the mount really points; and this chip, if the camera has several.
  const truePointing = chipPointing(inst, {
    ra: req.ra + (inst.pointingError * gaussian(mount)) / Math.max(0.05, Math.cos(req.dec * DEG)),
    dec: Math.max(-90, Math.min(90, req.dec + inst.pointingError * gaussian(mount))),
    rotation: req.rotation + inst.rotationError * gaussian(mount),
  }, chip)
  // All chips share the mount's error; each has noise of its own.
  const rng = chip === undefined && !repeat ? mount
    : seedRandom(contentHash({ seed: universe.seed, job: job.id, structureId, chip: chip ?? 0, ...(repeat ?? {}) }))

  const electrons = new Float64Array(nx * ny)
  const truthStars: ObservationTruth['stars'] = []
  const truthGalaxies: ObservationTruth['galaxies'] = []
  const area = collectingArea(inst)

  if (frame === 'science') {
    // Zodiacal background.
    const pixArea = pixelScaleArcsec(inst) ** 2
    const bg = photonRate(ZODIACAL_V + starColour(SUN_BV, band), inst.filter) * pixArea * area * inst.throughput * t
    electrons.fill(bg)

    // Stars.
    const scale = pixelScale(inst)
    const halfDiagonal = 0.5 * Math.hypot(nx, ny) * scale
    const perStar = area * inst.throughput * t
    // Everything that gives a third of an electron or more. The cone reaches
    // 2′ past the corners: room for parallax and proper motion since J2000
    // (at most 1′ for the stars we have), and for the edges of large galaxies.
    const depth = -2.5 * Math.log10(0.3 / (photonRate(0, inst.filter) * perStar)) // in this filter
    const magLimit = Math.min(DEEP_DEPTH, depth + reddest(band)) // V of a star that could be that bright in it
    const cone = {
      ra: truePointing.ra * DEG, dec: truePointing.dec * DEG, radius: halfDiagonal * 1.05 + 120 * ARCSEC, magLimit,
    }
    const stars = sky.stars(cone)
    const tp = tangentPlane(truePointing.ra, truePointing.dec)
    const psf = buildPsf(inst)
    // How star images are stretched at a pixel of this chip: by the optics, and by this exposure's guiding.
    const guiding = seedRandom(contentHash({ seed: universe.seed, job: job.id, structureId, guiding: repeat?.index ?? 0 }))
    const trailing = inst.imageShape?.trailing ?? 0
    const trail: [number, number] = [trailing * gaussian(guiding), trailing * gaussian(guiding)]
    const place = (window ? whole.chips?.[0] : chip !== undefined && inst.chips?.[chip]) || { x: 0, y: 0 }
    const shapeAt = (x: number, y: number) => (inst.imageShape
      ? imageShapeAt(whole, x - (nx - 1) / 2 + place.x, y - (ny - 1) / 2 + place.y, trail) : undefined)
    const dir = new Vector3()
    const at: [number, number, number] = [observer.x, observer.y, observer.z]
    // A nearby galaxy's stars too faint to draw one by one, as smooth light. It changes over
    // arcminutes, so it is worked out on a grid of 16 pixels and drawn in between.
    for (const g of sky.resolved(cone)) {
      const share = lightFainterThan(g, magLimit)
      const rate = photonRate(g.centralV + starColour(GALAXY_BV, band), inst.filter) * share * pixArea * perStar
      const step = 16, gx = Math.ceil(nx / step) + 1, gy = Math.ceil(ny / step) + 1
      const grid = new Float64Array(gx * gy)
      for (let j = 0; j < gy; j++) for (let i = 0; i < gx; i++) {
        const [xi, eta] = pixelToStandard(i * step, j * step, scale, truePointing.rotation, nx, ny)
        const off = offsetFrom(g, fromStandard(tp, xi, eta, dir))
        grid[j * gx + i] = off ? rate * profile(g, off[0], off[1]) : 0
      }
      for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
        const i = Math.floor(x / step), j = Math.floor(y / step), u = x / step - i, v = y / step - j, k = j * gx + i
        electrons[y * nx + x] += (1 - v) * ((1 - u) * grid[k] + u * grid[k + 1]) + v * ((1 - u) * grid[k + gx] + u * grid[k + gx + 1])
      }
    }
    for (const s of stars) {
      apparentDirection(s.ra, s.dec, s.pmra, s.pmdec, s.parallax, midJD, observer, dir)
      const std = toStandard(tp, dir)
      if (!std) continue
      const [x, y] = standardToPixel(std[0], std[1], scale, truePointing.rotation, nx, ny)
      const R = psf.radius
      if (x < -R || y < -R || x > nx - 1 + R || y > ny - 1 + R) continue
      const vmag = s.variable ? magnitudeAt(s.variable, midJD, at) : s.vmag
      const e = photonRate(vmag + starColour(s.bv, band), inst.filter) * perStar
      addPsf(psf, electrons, nx, ny, x, y, e, shapeAt(x, y))
      if (x >= 0 && y >= 0 && x <= nx - 1 && y <= ny - 1) {
        truthStars.push({ id: s.id, x, y, vmag, electrons: e, source: s.source })
      }
    }
    // Supernovae, as bright as they are at mid-exposure (the old camera's V is not a filter their model is worked out for).
    if (inst.filters) for (const n of sky.supernovae?.({ ra: cone.ra, dec: cone.dec, radius: cone.radius, from: midJD, to: midJD }) ?? []) {
      const std = toStandard(tp, radecToVector(n.ra, n.dec))
      const flux = std ? supernovaFlux(n, band, midJD) : 0, mag = 31.4 - 2.5 * Math.log10(flux) // nJy, AB
      if (!std || !(mag < depth)) continue
      const [x, y] = standardToPixel(std[0], std[1], scale, truePointing.rotation, nx, ny)
      const e = photonRate(mag, inst.filter) * perStar, R = psf.radius
      if (x < -R || y < -R || x > nx - 1 + R || y > ny - 1 + R) continue
      addPsf(psf, electrons, nx, ny, x, y, e, shapeAt(x, y))
      if (x >= 0 && y >= 0 && x <= nx - 1 && y <= ny - 1) truthStars.push({ id: n.id, x, y, vmag: mag, electrons: e, source: 'supernova' })
    }
    // Galaxies do not move.
    const blur = galaxyBlur(inst), stretchable = stretchableVariance(inst)
    for (const g of sky.galaxies({ ...cone, magLimit: depth, filter: band })) {
      const std = toStandard(tp, radecToVector(g.ra, g.dec))
      if (!std) continue
      const [x, y] = standardToPixel(std[0], std[1], scale, truePointing.rotation, nx, ny)
      const e = photonRate(galaxyMagnitude(g, band), inst.filter) * perStar
      addGalaxy(electrons, nx, ny, g, x, y, e, pixelScaleArcsec(inst), truePointing.rotation, blur, shapeAt(x, y), stretchable)
      if (x >= 0 && y >= 0 && x <= nx - 1 && y <= ny - 1) {
        truthGalaxies.push({ id: g.id, x, y, vmag: g.vmag, electrons: e, redshift: g.redshift, e1: g.e1, e2: g.e2, discScale: g.discScale })
      }
    }
  } else if (frame === 'flat') {
    electrons.fill(inst.flatLampRate * t)
  }

  // Flat field acts on light only.
  for (let i = 0; i < electrons.length; i++) electrons[i] *= fixed.flat[i]

  // Dark current, with hot pixels (not in a zero-length bias frame).
  if (frame !== 'bias') {
    const d = inst.detector.darkCurrent * t
    for (let i = 0; i < electrons.length; i++) electrons[i] += d * fixed.hot[i]
  }

  // Shot noise.
  const counts = new Float64Array(nx * ny)
  for (let i = 0; i < counts.length; i++) counts[i] = poisson(rng, electrons[i])

  // Cosmic rays during the exposure (and during readout, ignored).
  const mask = new Uint8Array(nx * ny)
  if (frame !== 'bias' && t > 0) {
    const pix = inst.detector.pixelSize
    const areaCm2 = nx * ny * pix * pix * 1e4
    const hits = poisson(rng, COSMIC_RATE * areaCm2 * t)
    for (let k = 0; k < hits; k++) {
      // Isotropic incidence: cos θ uniform on the hemisphere.
      const cosT = Math.max(0.05, rng())
      const along = (SILICON_DEPTH * Math.sqrt(1 - cosT * cosT)) / cosT // projected length, m
      const charge = (ELECTRONS_PER_METRE * SILICON_DEPTH) / cosT
      const phi = 2 * Math.PI * rng()
      const len = Math.min(along / pix, 40)
      const x0 = rng() * nx, y0 = rng() * ny
      const steps = Math.max(1, Math.ceil(len * 2))
      for (let s = 0; s < steps; s++) {
        const f = steps === 1 ? 0 : s / (steps - 1)
        const x = Math.floor(x0 + f * len * Math.cos(phi))
        const y = Math.floor(y0 + f * len * Math.sin(phi))
        if (x < 0 || y < 0 || x >= nx || y >= ny) continue
        counts[y * nx + x] += charge / steps
        mask[y * nx + x] |= MASK.COSMIC
      }
    }
  }

  // Full well: excess charge bleeds up and down the column.
  const full = inst.detector.fullWell
  for (let x = 0; x < nx; x++) {
    // A column with more charge than it can hold fills up, and the rest is lost off its ends.
    let total = 0
    for (let y = 0; y < ny; y++) total += counts[y * nx + x]
    if (total >= full * ny) {
      for (let y = 0; y < ny; y++) { counts[y * nx + x] = full; mask[y * nx + x] |= MASK.SATURATED }
      continue
    }
    for (let y = 0; y < ny; y++) {
      const i = y * nx + x
      let excess = counts[i] - full
      if (excess <= 0) continue
      counts[i] = full
      mask[i] |= MASK.SATURATED
      for (let d = 1; excess > 0 && d < ny; d++) {
        for (const yy of [y - d, y + d]) {
          if (yy < 0 || yy >= ny || excess <= 0) continue
          const j = yy * nx + x
          const room = full - counts[j]
          if (room <= 0) continue
          const take = Math.min(room, excess / 2 + 1)
          counts[j] += take
          excess -= take
          if (counts[j] >= full) mask[j] |= MASK.SATURATED
        }
      }
    }
  }

  // Readout: read noise, gain, bias with its column pattern and a small per-frame drift.
  const { gain, readNoise, bias } = inst.detector
  const drift = 0.5 * gaussian(rng)
  const pixels = new Float32Array(nx * ny)
  for (let y = 0; y < ny; y++) {
    for (let x = 0; x < nx; x++) {
      const i = y * nx + x
      const adu = bias + fixed.columnBias[x] + drift + (counts[i] + readNoise * gaussian(rng)) / gain
      pixels[i] = Math.max(0, Math.min(ADC_MAX, Math.round(adu)))
      if (fixed.hot[i] > 1) mask[i] |= MASK.HOT
    }
  }

  return {
    image: {
      width: nx,
      height: ny,
      unit: 'ADU',
      pixels,
      // The raw frame carries only what the camera itself knows: nothing.
      header: {
        frame,
        exposure: t,
        instrumentId: inst.id,
        structureId,
        jobId: job.id,
        ...(req.target ? { target: req.target } : {}),
        startJD,
        filter: band,
        ...(chip === undefined ? {} : { chip }),
        pointing: chipPointing(inst, { ra: req.ra, dec: req.dec, rotation: req.rotation }, chip),
        pixelScale: pixelScaleArcsec(inst),
        gain,
        readNoise,
        saturation: Math.min(ADC_MAX, bias + full / gain),
        observerAU: [observer.x, observer.y, observer.z],
      },
    },
    truth: { ...truePointing, stars: truthStars, galaxies: truthGalaxies, mask },
  }
}
