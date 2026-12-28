import type { Body } from '../sim/body'
import { withOptics } from '../sim/optics/condition'
import { withFilter, type Instrument } from '../sim/optics/instrument'
import { cropMiddle, synthesize } from '../sim/optics/synthesize'
import { MASK, type Image } from '../sim/pipeline/image'
import { backgroundMap, median, robustStats, stackMedian } from '../sim/pipeline/imageops'
import { STAMP } from '../sim/pipeline/shapes'
import { runStage, type StageContext } from '../sim/pipeline/stage'
import { makeProduct, type DataProduct, type Diagnostic } from '../sim/products'
import type { seedRandom } from '../sim/random'
import type { SkyModel } from '../sim/sky/model'
import { CALIBRATION_FRAMES, SPLITS, type Job, type Universe } from '../sim/world'
import {
  AB_NJY, FLAT_STEP, KIND, imageOf, type FollowUpFrame, type CalibratedCatalog, type MosaicCalibration, type MosaicChip, type MosaicExposure,
  type MosaicHeader, type SourceCatalog,
} from './products'
import { lightAt } from '../sim/pipeline/subtract'
import { wcsFrame } from './supernovae'
import { EXTRACTION } from './reduce'
import { stages } from './registry'
import { localBackground, momentSigma, spreadModel } from './stages/astrometry'

/**
 * The data system of a mosaic camera. Its raw frames, 17 million pixels
 * each, are reduced where they are read out (a pipeline worker) and not
 * kept: like any raw frame they can be made again from the job at any time.
 * What the player did by hand for the one-chip camera, the data system does
 * for every chip and filter, with the same stages.
 */
const VERSION = '3' // 3: the sky has supernovae

/** Pixels on a side added up for the picture of a chip. */
const BINNING = 2
/** Pixels: the sky under the picture is smooth on this scale, so that the glow of large galaxies stays. */
const PREVIEW_MESH = 256

/**
 * Galaxy shapes need the pixels themselves. Whole frames are too large to
 * keep, so of every source this many times its error or brighter a small
 * cut-out is, as the Dark Energy Survey's data files do (MEDS: Jarvis et al.
 * 2016, MNRAS 460, 2245), in the filters that see faint galaxies best.
 */
const STAMP_SNR = 10
export const SHAPE_FILTERS = ['r', 'i']

/** The cut-outs of a chip's sources (numbers in `rows`), sky subtracted. */
function cutOut(img: Image, src: SourceCatalog, sky: Float32Array, first: number, into: { source: number[], step: number[], pixels: Int16Array[] }) {
  const { width: w, height: h, pixels } = img, half = STAMP / 2
  for (let i = 0; i < src.x.length; i++) {
    const x0 = Math.round(src.x[i]) - half, y0 = Math.round(src.y[i]) - half
    if (src.flags[i] & (MASK.SATURATED | MASK.EDGE) || src.flux[i] < STAMP_SNR * src.fluxErr[i]) continue
    if (x0 < 0 || y0 < 0 || x0 + STAMP > w || y0 + STAMP > h) continue
    const values = new Float32Array(STAMP * STAMP)
    let most = 0
    for (let y = 0; y < STAMP; y++) for (let x = 0; x < STAMP; x++) {
      const k = (y0 + y) * w + x0 + x, v = pixels[k] - sky[k]
      values[y * STAMP + x] = v
      if (Math.abs(v) > most) most = Math.abs(v)
    }
    // As fine as 16 bits allow: a thousandth of the noise for a faint source.
    const step = Math.max(most / 32000, 1e-6)
    into.source.push(first + i); into.step.push(step); into.pixels.push(Int16Array.from(values, v => Math.round(v / step)))
  }
}

interface Site { universe: Universe, body: Body, job: Job, instrument: Instrument, sky: SkyModel }
interface Meta { createdBy: string, createdTick: number }
type Context = Omit<StageContext, 'random'> & { seedRandom: typeof seedRandom }

function headerOf(job: Job, inst: Instrument, startJD: number): MosaicHeader {
  const r = job.request
  return {
    structureId: job.structureId, instrumentId: inst.id, jobId: job.id, filter: inst.filter.name, exposure: r.exposure, startJD,
    ...(r.target ? { target: r.target } : {}),
    pointing: { ra: r.ra, dec: r.dec, rotation: r.rotation },
    ...(job.optics ? { focuser: job.optics.focuser } : {}),
  }
}

const stageOf = (name: string, job: Job, inst: Instrument) => ({
  name, version: VERSION,
  params: {
    ...job.request, job: job.id, structure: job.structureId, instrument: inst.id, startTick: job.startTick,
    ...(job.optics ? { optics: { dust: job.optics.dust, defocus: job.optics.defocus, focuser: job.optics.focuser } } : {}),
  },
})

/**
 * A calibration set, reduced to the camera's master frames in one filter.
 *
 * Bias: this detector's offset varies only from column to column, so each
 * column is averaged over all its rows and frames; that leaves
 * read noise / √(2048 × 5), a hundredth of what one frame has. Flat: every
 * frame less the bias, divided by its median, and the median of the frames,
 * which rejects cosmic rays.
 */
export function calibrateMosaic({ universe, body, job, instrument, sky }: Site, meta: Meta): DataProduct<MosaicCalibration> {
  const inst = withFilter(instrument, job.request.filter)
  const { nx, ny, gain, fullWell } = inst.detector
  const shoot = (chip: number, frame: 'bias' | 'flat', index: number) =>
    synthesize({ universe, body, structureId: job.structureId, job, instrument: inst, sky, chip, repeat: { frame, index } }).image
  const signal: number[] = [], prnu: number[] = [], corner: number[] = [], level: number[] = []
  let startJD = 0
  const chips = inst.chips!.map((at, chip) => {
    const bias = new Float64Array(nx)
    for (let k = 0; k < CALIBRATION_FRAMES; k++) {
      const { pixels, header } = shoot(chip, 'bias', k)
      startJD = header.startJD
      for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) bias[x] += pixels[y * nx + x]
    }
    for (let x = 0; x < nx; x++) bias[x] /= CALIBRATION_FRAMES * ny
    level.push(median(bias))
    const frames = Array.from({ length: CALIBRATION_FRAMES }, (_, k) => {
      const { pixels } = shoot(chip, 'flat', k)
      for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) pixels[y * nx + x] -= bias[x]
      const m = Math.max(1, robustStats(pixels).median)
      signal.push(m * gain)
      for (let i = 0; i < pixels.length; i++) pixels[i] /= m
      return pixels
    })
    const flat = stackMedian(frames)
    // Neighbouring pixels see the same light: the scatter of their differences is the chip's (and the photons') own.
    const diff = Float32Array.from({ length: 200000 }, (_, k) => { const i = k * 2 + 1; return flat[i] - flat[i - 1] })
    prnu.push(robustStats(diff).sigma / Math.SQRT2)
    // The corner of the chip farthest from the optical axis, over the nearest one.
    const patch = (sx: number, sy: number) => {
      const x0 = sx > 0 ? nx - 60 : 20, y0 = sy > 0 ? ny - 60 : 20
      return median(Array.from({ length: 1600 }, (_, k) => flat[(y0 + Math.floor(k / 40)) * nx + x0 + (k % 40)]))
    }
    corner.push(patch(at.x, at.y) / patch(-at.x, -at.y))
    return { bias: Float32Array.from(bias), flat: Uint16Array.from(flat, v => Math.max(0, Math.min(65535, Math.round(v / FLAT_STEP)))) }
  })
  const mean = median(signal)
  const bright = mean < 0.7 * fullWell, enough = mean > 5000
  const diagnostics: Diagnostic[] = [
    { type: 'value', label: 'Frames of each kind', value: CALIBRATION_FRAMES },
    { type: 'value', label: 'Signal in each flat', value: Math.round(mean), unit: 'e⁻', pass: enough && bright,
      help: 'Under 5000 e⁻ the flats add noise of their own; near the full well (150 000 e⁻) pixels no longer respond evenly.' },
    { type: 'value', label: 'Bias level', value: level.map(v => v.toFixed(0)).join(', '), unit: 'ADU' },
    { type: 'value', label: 'Pixel-to-pixel non-uniformity', value: +(100 * median(prnu)).toFixed(2), unit: '%' },
    { type: 'value', label: 'Edge of the field / middle (vignetting)', value: +median(corner).toFixed(3) },
  ]
  return makeProduct<MosaicCalibration>(KIND.MOSAIC_CALIBRATION, {
    header: headerOf(job, inst, startJD), width: nx, height: ny, chips,
  }, { stage: stageOf('calibrate-mosaic', job, inst), qa: { passed: enough && bright, diagnostics }, ...meta })
}

/** The picture of a chip, small: sky subtracted, blocks of pixels added up, 16 bits deep. */
function previewOf(img: Image, sky: Float32Array): MosaicChip['preview'] {
  const { width: w, height: h, pixels } = img
  const pw = Math.floor(w / BINNING), ph = Math.floor(h / BINNING)
  const sum = new Float32Array(pw * ph)
  for (let y = 0; y < ph * BINNING; y++) for (let x = 0; x < pw * BINNING; x++) {
    sum[Math.floor(y / BINNING) * pw + Math.floor(x / BINNING)] += pixels[y * w + x] - sky[y * w + x]
  }
  let lo = Infinity, hi = -Infinity
  for (const v of sum) { if (v < lo) lo = v; if (v > hi) hi = v }
  const step = Math.max((hi - lo) / 65535, 1e-6)
  return { width: pw, height: ph, binning: BINNING, lo, step, pixels: Uint16Array.from(sum, v => Math.round((v - lo) / step)) }
}

/**
 * The parts of a split exposure added up, without the cosmic rays: at each
 * pixel, parts more than 5σ above the faintest are left out (σ from the photon
 * noise of the faintest and the read noise, plus 5 % of the signal above
 * the bias for stars that moved by a hair), and the rest scaled up to the
 * whole exposure. Rejecting from the middle value would do for one hit in
 * three; from the faintest does for two (Windhorst et al. 1994, PASP 106, 798).
 */
export function combineSplits(parts: Image[], bias: Float32Array): Image {
  const n = parts.length, { width: w, height: h, header } = parts[0]
  const { gain, readNoise, saturation } = header
  const out = new Float32Array(w * h)
  for (let i = 0; i < out.length; i++) {
    const b = bias[i % w]
    let least = Infinity, full = false
    for (const p of parts) { if (p.pixels[i] < least) least = p.pixels[i]; if (p.pixels[i] >= saturation - 1) full = true }
    // Full in the faintest: a star did it. Full in one alone: a cosmic ray, or the edge of a bleeding star.
    if (full && least > b + 0.5 * (saturation - b)) { out[i] = n * saturation; continue }
    const e = Math.max(0, least - b) * gain
    const cut = least + (5 * Math.sqrt(e + readNoise ** 2) + 0.05 * e) / gain
    let sum = 0, kept = 0
    for (const p of parts) if (p.pixels[i] <= cut) { sum += p.pixels[i] - b; kept++ }
    out[i] = b + (sum * n) / kept
  }
  return {
    width: w, height: h, unit: 'ADU', pixels: out,
    header: { ...header, exposure: header.exposure * n, readNoise: readNoise * Math.sqrt(n), saturation: n * saturation },
  }
}

type Run = (id: string, inputs: Record<string, DataProduct[]>, params?: Record<string, number | boolean>) => ReturnType<typeof runStage>

/** The parts of an exposure read out, cosmic rays taken out, and detrended with the camera's master frames: one chip, or the window of a windowed job. */
function detrendChip({ universe, body, job, sky }: Site, inst: Instrument, cal: MosaicCalibration, chip: number, run: Run, meta: Meta): DataProduct {
  const n = job.request.window, crop = <T extends Float32Array | Uint16Array>(a: T) => (n ? cropMiddle(a, cal.width, cal.height, n) : a)
  const flat = crop(cal.chips[chip].flat), all = cal.chips[chip].bias, bias = n ? all.slice((cal.width - n) / 2, (cal.width + n) / 2) : all
  const nx = n ?? cal.width, ny = n ?? cal.height
  const raw = combineSplits(Array.from({ length: SPLITS }, (_, index) => synthesize({
    universe, body, structureId: job.structureId, job, instrument: inst, sky, chip, repeat: { frame: 'science', index, of: SPLITS },
  }).image), bias)
  const biasImage = new Float32Array(nx * ny), flatImage = new Float32Array(nx * ny)
  for (let i = 0; i < flatImage.length; i++) { biasImage[i] = bias[i % nx]; flatImage[i] = flat[i] * FLAT_STEP }
  const wrap = (data: Image) => makeProduct(KIND.IMAGE, data, { stage: { name: 'mosaic-chip', version: VERSION, params: {} }, ...meta })
  const master = (frame: 'master-bias' | 'master-flat', pixels: Float32Array) =>
    wrap({ width: nx, height: ny, unit: frame === 'master-bias' ? 'ADU' : 'relative', pixels, header: { ...raw.header, frame } })
  return run('detrend', { science: [wrap(raw)], bias: [master('master-bias', biasImage)], flat: [master('master-flat', flatImage)] }, { maskCosmics: false }).products[0]
}

/** The camera as it was for a job: its filter, and what dust and focus did. */
function cameraFor({ job, instrument }: Site): Instrument {
  const clean = withFilter(instrument, job.request.filter)
  return job.optics ? withOptics(clean, job.optics) : clean
}

/** One chip of an exposure again (StageContext.reread). `chip` counts those that the exposure kept. */
export function rereadChip(site: Site, calibration: MosaicCalibration, exposure: MosaicExposure, chip: number, ctx: Context): Image {
  const inst = cameraFor(site), { at } = exposure.chips[chip], meta = { createdBy: '', createdTick: 0 }
  const k = inst.chips!.findIndex(c => c.x === at.x && c.y === at.y)
  return imageOf(detrendChip(site, inst, calibration, k, (id, inputs, params = {}) => runStage(stages.get(id)!, inputs, params, ctx, meta), meta))
}

/** Pixels on a side of the cut-out that is kept of a follow-up frame. */
const CUT = 48

/**
 * A follow-up frame: a small window around one target. Reduced like the
 * large ones, but only what measuring the target takes is kept: its
 * surroundings, and the brightness of everything else in the window, to
 * compare with an earlier exposure.
 */
export function reduceWindow(site: Site, calibration: DataProduct<MosaicCalibration>, ctx: Context, meta: Meta): DataProduct<FollowUpFrame> | null {
  const { job } = site, inst = cameraFor(site), run: Run = (id, inputs, params = {}) => runStage(stages.get(id)!, inputs, params, ctx, meta)
  if (calibration.data.header.filter !== inst.filter.name) throw new Error('those master frames are of another filter')
  const detrended = detrendChip(site, inst, calibration.data, 0, run, meta), img = imageOf(detrended), { width: w, height: h } = img
  const found = run('source-extraction', { image: [detrended] }, EXTRACTION).products[0]
  // A window holds few known stars: five that fit are enough, for the pattern is only looked for near where the mount says.
  const solved = run('calibrate', { sources: [found] }, { minMatches: 4, searchRadius: 0.04 }).products[0]
  if (!solved?.qa?.passed) return null
  const src = found.data as SourceCatalog, sky2 = solved.data as CalibratedCatalog, r = job.request
  const scale = 10 ** (-0.4 * (sky2.zeroPoint - AB_NJY)) / r.exposure
  const sky = backgroundMap(img.pixels, w, h, 128, img.mask), pixels = Float32Array.from(img.pixels, (v, i) => (v - sky[i]) * scale)
  const [x, y] = wcsFrame(sky2.wcs).toPixel(r.ra, r.dec), x0 = Math.round(x) - CUT / 2, y0 = Math.round(y) - CUT / 2
  if (!(x0 >= 0 && y0 >= 0 && x0 + CUT <= w && y0 + CUT <= h)) return null
  const cut = new Float32Array(CUT * CUT)
  for (let j = 0; j < CUT; j++) cut.set(pixels.subarray((y0 + j) * w + x0, (y0 + j) * w + x0 + CUT), j * CUT)
  const sigma = starWidth(img, src)
  const light = src.x.map((_, i) => lightAt(pixels, w, h, src.x[i], src.y[i], sigma))
  const clean = src.x.map((_, i) => i).filter(i => light[i] && !(src.flags[i] & (MASK.SATURATED | MASK.EDGE)) && src.flux[i] > 10 * src.fluxErr[i])
  return makeProduct<FollowUpFrame>(KIND.FOLLOW_UP_FRAME, {
    header: headerOf(job, inst, img.header.startJD), wcs: { ...sky2.wcs, crpix: [sky2.wcs.crpix[0] - x0, sky2.wcs.crpix[1] - y0] },
    size: CUT, pixels: cut, sigma, noise: src.noise * scale, sky: src.background * scale, perElectron: scale,
    stars: { ra: Float64Array.from(clean, i => sky2.ra[i]), dec: Float64Array.from(clean, i => sky2.dec[i]), light: Float32Array.from(clean, i => light[i]!) },
  }, { stage: stageOf('reduce-window', job, inst), inputs: [calibration.id], qa: { passed: true, diagnostics: [
    { type: 'value', label: 'Known stars', value: sky2.match.filter(Boolean).length },
    { type: 'value', label: 'Star image size (FWHM)', value: +(2.3548 * sigma * img.header.pixelScale).toFixed(2), unit: '″' },
  ] }, ...meta })
}

/** σ of star images, pixels: the lowest quarter of the widths of bright sources (galaxies are wider). */
function starWidth(img: Image, src: SourceCatalog): number {
  const { width: nx, height: ny } = img
  const bright = src.x.map((_, i) => i)
    .filter(i => !(src.flags[i] & (MASK.SATURATED | MASK.EDGE | MASK.COSMIC | MASK.BLENDED)) && src.flux[i] > 50 * src.fluxErr[i])
    .sort((a, b) => src.flux[b] - src.flux[a]).slice(0, 100)
  const sigmas = bright.map(i => momentSigma(img.pixels, nx, ny, src.x[i], src.y[i], 6,
    localBackground(img.pixels, nx, ny, src.x[i], src.y[i], 8, 14, img.mask))).filter(Number.isFinite).sort((a, b) => a - b)
  return sigmas.length ? sigmas[Math.floor(sigmas.length / 4)] : src.apertureRadius / 2.3548
}

/**
 * A science exposure, reduced: every chip detrended, its sources found and
 * measured and tied to the sky by the stars it holds. Throws if the master
 * frames are not this camera's in this filter.
 */
export function reduceMosaic(
  { universe, body, job, instrument, sky }: Site, calibration: DataProduct<MosaicCalibration>, ctx: Context, meta: Meta,
): DataProduct<MosaicExposure> {
  const site = { universe, body, job, instrument, sky }, inst = cameraFor(site)
  const cal = calibration.data
  const { nx, ny } = inst.detector
  if (cal.header.filter !== inst.filter.name || cal.header.structureId !== job.structureId || cal.header.instrumentId !== inst.id) {
    throw new Error('those master frames are of another camera or filter')
  }
  const run: Run = (id, inputs, params = {}) => runStage(stages.get(id)!, inputs, params, ctx, meta)

  const cols = { chip: [] as number[], x: [] as number[], y: [] as number[], ra: [] as number[], dec: [] as number[],
    flux: [] as number[], fluxErr: [] as number[], spread: [] as number[], spreadErr: [] as number[], flags: [] as number[] }
  const stamps = { source: [] as number[], step: [] as number[], pixels: [] as Int16Array[] }
  let startJD = 0, saturated = 0, aperture = 0, pixelScale = 0
  const chips: MosaicChip[] = []
  const lost: number[] = []
  inst.chips!.forEach((at, chip) => {
    const detrended = detrendChip(site, inst, cal, chip, run, meta)
    ;({ startJD, pixelScale } = imageOf(detrended).header)
    const found = run('source-extraction', { image: [detrended] }, EXTRACTION).products[0]
    const solved = run('calibrate', { sources: [found] }).products[0]
    if (!solved?.qa?.passed) { lost.push(chip + 1); return }
    const img = imageOf(detrended)
    const src = found.data as SourceCatalog, sky2 = solved.data as CalibratedCatalog
    aperture = src.apertureRadius

    // How wide stars are here, then how much wider each source is (as the precise-astrometry stage does).
    const sigma = starWidth(img, src)
    const smooth = backgroundMap(img.pixels, nx, ny, PREVIEW_MESH, img.mask)
    if (SHAPE_FILTERS.includes(inst.filter.name)) cutOut(img, src, smooth, cols.x.length, stamps)
    const scale = 10 ** (-0.4 * (sky2.zeroPoint - AB_NJY)) / job.request.exposure // nJy per electron
    for (let i = 0; i < src.x.length; i++) {
      const [spread, spreadErr] = spreadModel(img.pixels, nx, ny, src.x[i], src.y[i], sigma,
        localBackground(img.pixels, nx, ny, src.x[i], src.y[i], 3 * 2.3548 * sigma, 5 * 2.3548 * sigma, img.mask) || 0, src.noise)
      if (src.flags[i] & MASK.SATURATED) saturated++
      cols.chip.push(chip); cols.x.push(src.x[i]); cols.y.push(src.y[i])
      cols.ra.push(sky2.ra[i]); cols.dec.push(sky2.dec[i])
      cols.flux.push(src.flux[i] * scale); cols.fluxErr.push(src.fluxErr[i] * scale)
      cols.spread.push(spread); cols.spreadErr.push(Number.isFinite(spreadErr) ? spreadErr : 1)
      cols.flags.push(src.flags[i])
    }
    const inAperture = src.noise * Math.sqrt(Math.PI) * aperture
    chips.push({
      at: { ...at }, width: nx, height: ny, wcs: sky2.wcs, matched: sky2.match.filter(Boolean).length,
      astrometricRms: sky2.astrometricRms, zeroPoint: sky2.zeroPoint, zeroPointScatter: sky2.zeroPointScatter,
      background: src.background, noise: src.noise, fwhm: 2.3548 * sigma * pixelScale,
      depth: sky2.zeroPoint - 2.5 * Math.log10((5 * inAperture) / job.request.exposure),
      preview: previewOf(img, smooth),
    })
  })
  // A chip that could not be tied to the sky is left out: the numbering of those kept must match their sources'.
  const kept = [...new Set(cols.chip)]
  const shown = (v: number, d: number) => (Number.isFinite(v) ? +v.toFixed(d) : '—')
  const of = (f: (c: MosaicChip) => number) => (chips.length ? median(chips.map(f)) : NaN)
  const all = lost.length === 0
  const diagnostics: Diagnostic[] = [
    { type: 'value', label: 'Chips tied to the sky', value: all ? `all ${chips.length}` : `${chips.length}, not ${lost.join(', ')}`, pass: all },
    { type: 'value', label: 'Sources', value: cols.x.length },
    { type: 'value', label: 'Known stars on each chip', value: chips.map(c => c.matched).join(', ') },
    { type: 'value', label: 'Position scatter', value: shown(of(c => c.astrometricRms), 3), unit: '″' },
    { type: 'value', label: 'Zero-point scatter', value: shown(of(c => c.zeroPointScatter), 3), unit: 'mag' },
    { type: 'value', label: 'Star image size (FWHM)', value: shown(of(c => c.fwhm), 2), unit: '″' },
    { type: 'value', label: 'Depth (5σ, a star)', value: shown(of(c => c.depth), 2), unit: 'mag' },
    { type: 'value', label: 'Saturated sources', value: saturated },
  ]
  return makeProduct<MosaicExposure>(KIND.MOSAIC_EXPOSURE, {
    header: headerOf(job, inst, startJD), pixelScale, apertureRadius: aperture, chips,
    sources: {
      chip: Uint8Array.from(cols.chip, c => kept.indexOf(c)), x: Float32Array.from(cols.x), y: Float32Array.from(cols.y),
      ra: Float64Array.from(cols.ra), dec: Float64Array.from(cols.dec),
      flux: Float32Array.from(cols.flux), fluxErr: Float32Array.from(cols.fluxErr),
      spread: Float32Array.from(cols.spread), spreadErr: Float32Array.from(cols.spreadErr), flags: Uint8Array.from(cols.flags),
    },
    ...(stamps.source.length ? { stamps: { size: STAMP, source: Uint32Array.from(stamps.source), step: Float32Array.from(stamps.step), pixels: joined(stamps.pixels) } } : {}),
  }, { stage: stageOf('reduce-mosaic', job, inst), inputs: [calibration.id], qa: { passed: all, diagnostics }, ...meta })
}

function joined(parts: Int16Array[]): Int16Array {
  const out = new Int16Array(parts.length * STAMP * STAMP)
  parts.forEach((p, k) => out.set(p, k * STAMP * STAMP))
  return out
}

/** An exposure's chips side by side, as they sit in the camera, in the pixels of their pictures; NaN between them. */
export function mosaicPicture(e: MosaicExposure): { width: number, height: number, pixels: Float32Array } {
  const b = e.chips[0]?.preview.binning ?? BINNING
  const x0 = Math.min(...e.chips.map(c => c.at.x - c.width / 2)), y0 = Math.min(...e.chips.map(c => c.at.y - c.height / 2))
  const width = Math.ceil((Math.max(...e.chips.map(c => c.at.x + c.width / 2)) - x0) / b)
  const height = Math.ceil((Math.max(...e.chips.map(c => c.at.y + c.height / 2)) - y0) / b)
  const pixels = new Float32Array(width * height).fill(NaN)
  for (const c of e.chips) {
    const p = c.preview, ox = Math.floor((c.at.x - c.width / 2 - x0) / b), oy = Math.floor((c.at.y - c.height / 2 - y0) / b)
    for (let y = 0; y < p.height; y++) for (let x = 0; x < p.width; x++) pixels[(oy + y) * width + ox + x] = p.lo + p.step * p.pixels[y * p.width + x]
  }
  return { width, height, pixels }
}

/** The jobs whose frames are among these products already. */
export const mosaicJobs = (products: readonly DataProduct[]) =>
  new Set(products.filter(p => p.kind === KIND.MOSAIC_EXPOSURE || p.kind === KIND.MOSAIC_CALIBRATION)
    .map(p => (p.data as MosaicExposure | MosaicCalibration).header.jobId))

/** The newest good master frames of a camera in a filter, or null. */
export function mosaicCalibration(products: readonly DataProduct[], structureId: string, filter: string): DataProduct<MosaicCalibration> | null {
  return (products.filter(p => p.kind === KIND.MOSAIC_CALIBRATION && p.qa?.passed) as DataProduct<MosaicCalibration>[])
    .filter(p => p.data.header.structureId === structureId && p.data.header.filter === filter)
    .sort((a, b) => b.createdTick - a.createdTick)[0] ?? null
}
