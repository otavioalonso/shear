import { MASK } from '../../sim/pipeline/image'
import { median } from '../../sim/pipeline/imageops'
import { invert } from '../../sim/pipeline/leastsq'
import { MODES, STAMP, measure, spectra, viewOf, weightsFor, type Spectrum } from '../../sim/pipeline/shapes'
import type { Stage } from '../../sim/pipeline/stage'
import { hasStamps, neighbours, onDetector, stampOf, starAt, terms } from '../lensing'
import { KIND, fieldOf, type MosaicExposure, type PsfModel } from '../products'

/** Pixels: a star's cut-out is used whole to 7, and fades out to 10, to leave out its neighbours and the sky's noise. */
const FADE = [7, 10]
/** Weight for the check, arcsec: as galaxy shapes use by default. */
const WEIGHT = 0.85
/** Every how many-th star is kept back for the check. */
const RESERVE = 5
/** Rings of the field for the check. */
const RINGS = 6
/**
 * What may be left. The faint galaxies are little larger than stars, so an
 * error δ of the star image's shape gives them a false shear of about the
 * same size; cluster shears are 0.02 to 0.1.
 */
const MOST_STRETCH = 0.005
const MOST_SIZE = 0.02

interface Star { x: number, y: number, spectrum: Spectrum, stamp: Float64Array, cx: number, cy: number, noise: number, reserved: boolean }

/**
 * The star image over the field (the point-spread function, as PSFEx,
 * Bertin 2011, and PIFF, Jarvis et al. 2021, find it): every star is one
 * sample of it. Each is Fourier-transformed about its own centre, scaled to
 * the same light, and each mode is fitted by a polynomial in the place on
 * the detector.
 *
 * The check: one star in five is kept out of the fit. Undoing the model's
 * blur on it must leave a point: round and of size 0.
 */
export const stage: Stage = {
  id: 'psf-model',
  version: '1',
  name: 'Star images',
  description:
    'A star is a point, so whatever shape it has in a picture the telescope gave it, and gave every galaxy too. Learn that '
    + 'shape from the stars, all over the field, so that it can be undone. Some stars are kept back to test the result.',
  requires: ['photometric-redshifts'],
  inputs: [{ name: 'exposures', label: 'Exposures of one field in r or i', kind: KIND.MOSAIC_EXPOSURE, min: 1, max: 8, accepts: hasStamps, group: fieldOf }],
  params: {
    order: { type: 'number', label: 'How it may change over the field', default: 0, min: 0, max: 4, step: 1, unit: 'order',
      help: '0: the same star image everywhere. 1: changing evenly from side to side. 2 and more: also bending, as optics do towards the edge. Each order needs more stars.' },
    snr: { type: 'number', label: 'Faintest star used', default: 100, min: 30, max: 1000, step: 10, unit: '× its error' },
  },
  outputKinds: [KIND.PSF_MODEL],
  run(inputs, params) {
    const order = Math.round(params.order as number), least = params.snr as number
    const exposures = inputs.exposures.map(p => p.data as MosaicExposure)
    const reach = Math.max(...exposures.flatMap(e => e.chips.map(c => Math.hypot(Math.abs(c.at.x) + c.width / 2, Math.abs(c.at.y) + c.height / 2))))
    const pixel = exposures[0].pixelScale, weights = weightsFor([pixel, 0, 0, pixel], WEIGHT)
    const model: PsfModel = { header: exposures[0].header, order, reach, exposures: [] }
    // By ring: the stretch towards the edge, as photographed and with the model undone.
    const rings = Array.from({ length: RINGS }, () => ({ before: [] as number[], after: [] as number[], cross: [] as number[] }))
    const sizes: number[] = []
    let used = 0, checked = 0
    inputs.exposures.forEach((product, n) => {
      const e = exposures[n]
      let stars = pickStars(e, least)
      const count = terms(order, 0, 0).length
      if (stars.filter(s => !s.reserved).length < 3 * count) throw new Error(`too few stars: ${stars.length} in one exposure`)
      const as = (coefficients: { re: Float32Array[], im: Float32Array[] }, k = order): [PsfModel, PsfModel['exposures'][number]] =>
        [{ ...model, order: k }, { id: product.id, stars: 0, ...coefficients }]
      let whole = as(fit(stars.filter(s => !s.reserved), order, reach))
      // Doubles and small galaxies among them stand out by their size: left out, and fitted again.
      const seen = stars.map(s => look(s, starAt(...whole, s.x, s.y), weights))
      const middle = median(seen.map(q => q?.size ?? 0)), spread = 1.4826 * median(seen.map(q => Math.abs((q?.size ?? 0) - middle)))
      stars = stars.filter((_, k) => seen[k] && Math.abs(seen[k].size - middle) < 4 * spread)
      const fitted = stars.filter(s => !s.reserved)
      whole = as(fit(fitted, order, reach))
      model.exposures.push({ ...whole[1], stars: fitted.length })
      used += fitted.length
      const same = as(fit(fitted, 0, reach), 0)
      for (const s of stars.filter(q => q.reserved)) {
        const a = look(s, starAt(...same, s.x, s.y), weights), b = look(s, starAt(...whole, s.x, s.y), weights)
        if (!a || !b) continue
        checked++
        const r2 = s.x * s.x + s.y * s.y, c = (s.x * s.x - s.y * s.y) / r2, d = (2 * s.x * s.y) / r2
        const ring = rings[Math.min(RINGS - 1, Math.floor((Math.sqrt(r2) / reach) * RINGS))]
        ring.before.push(a.e1 * c + a.e2 * d); ring.after.push(b.e1 * c + b.e2 * d); ring.cross.push(b.e1 * d - b.e2 * c)
        sizes.push(b.size)
      }
    })
    const mean = (q: number[]) => q.reduce((a, b) => a + b, 0) / Math.max(1, q.length)
    const error = (q: number[]) => Math.sqrt(mean(q.map(x => (x - mean(q)) ** 2)) / Math.max(1, q.length))
    const full = rings.map((r, k) => ({ ...r, at: ((k + 0.5) / RINGS) * reach * pixel / 60 })).filter(r => r.after.length >= 4)
    // The worst ring, less what chance alone would give it.
    const left = Math.max(0, ...full.flatMap(r => [r.after, r.cross].map(q => Math.sqrt(Math.max(0, mean(q) ** 2 - 2 * error(q) ** 2)))))
    const size = Math.abs(mean(sizes))
    const passed = checked >= 10 && full.length > 0 && left < MOST_STRETCH && size < MOST_SIZE
    const of = (f: (r: typeof full[number]) => number) => full.map(r => +f(r).toFixed(5))
    return {
      outputs: [{ kind: KIND.PSF_MODEL, data: model }],
      passed,
      diagnostics: [
        { type: 'value', label: 'Stars used', value: used },
        { type: 'value', label: 'Stars kept back for the check', value: checked, pass: checked >= 10 },
        { type: 'value', label: 'Stretch left in them', value: +left.toFixed(4), pass: left < MOST_STRETCH,
          help: `In the worst ring of the field, beyond what noise explains. Over ${MOST_STRETCH} it would pass for the shear of dark matter.` },
        { type: 'value', label: 'Size left in them', value: +size.toFixed(4), pass: size < MOST_SIZE, help: '0 is a point.' },
        { type: 'curve', label: 'Stars stretched towards the edge', x: of(r => r.at), y: of(r => mean(r.before)), pointsOnly: true,
          xLabel: 'arcminutes from the middle', yLabel: 'stretch', fit: { x: of(r => r.at), y: of(r => mean(r.after)) }, fitLabel: 'left with your model' },
      ],
    }
  },
}

/** What a star looks like with this star image's blur undone. */
function look(s: Star, star: Spectrum, weights: ReturnType<typeof weightsFor>) {
  return measure([viewOf(s.stamp, s.cx, s.cy, star, weights, s.noise, 1)])?.[0] ?? null
}

function pickStars(e: MosaicExposure, least: number): Star[] {
  const s = e.sources, out: Star[] = []
  const bad = MASK.SATURATED | MASK.EDGE | MASK.COSMIC | MASK.BLENDED
  const near = e.chips.map((_, c) => {
    const rows = [...s.chip.keys()].filter(k => s.chip[k] === c)
    const find = neighbours(rows.map(k => s.x[k]), rows.map(k => s.y[k]), FADE[1] + 2)
    return (x: number, y: number, each: (k: number) => void) => find(x, y, i => each(rows[i]))
  })
  const values = new Float64Array(STAMP * STAMP)
  e.stamps!.source.forEach((k, n) => {
    if (s.flags[k] & bad || s.flux[k] < least * s.fluxErr[k] || Math.abs(s.spread[k]) > 0.003) return
    let alone = true
    near[s.chip[k]](s.x[k], s.y[k], q => { if (q !== k && s.flux[q] > 0.02 * s.flux[k]) alone = false })
    if (!alone) return
    const [x0, y0] = stampOf(e, n, values), chip = e.chips[s.chip[k]]
    let cx = s.x[k] - x0, cy = s.y[k] - y0
    // Its centre, under a Gaussian window about as wide as the star itself (which doubles every step).
    for (let round = 0; round < 12; round++) {
      let sum = 0, mx = 0, my = 0
      for (let j = 0; j < STAMP; j++) for (let i = 0; i < STAMP; i++) {
        const dx = i - cx, dy = j - cy, w = Math.exp(-0.5 * (dx * dx + dy * dy)) * values[j * STAMP + i]
        sum += w; mx += w * dx; my += w * dy
      }
      cx += (2 * mx) / sum; cy += (2 * my) / sum
    }
    if (!(Math.hypot(cx - s.x[k] + x0, cy - s.y[k] + y0) < 1)) return
    const stamp = new Float64Array(STAMP * STAMP)
    for (let j = 0; j < STAMP; j++) for (let i = 0; i < STAMP; i++) {
      const t = Math.max(0, Math.min(1, (FADE[1] - Math.hypot(i - cx, j - cy)) / (FADE[1] - FADE[0])))
      stamp[j * STAMP + i] = values[j * STAMP + i] * t * t * (3 - 2 * t)
    }
    const spectrum = spectra(stamp, cx, cy)[0], light = spectrum.re[ZERO]
    if (!(light > 0)) return
    for (let q = 0; q < MODES; q++) { spectrum.re[q] /= light; spectrum.im[q] /= light }
    const [x, y] = onDetector(chip, s.x[k], s.y[k])
    out.push({ x, y, spectrum, stamp, cx, cy, noise: chip.noise, reserved: out.length % RESERVE === RESERVE - 1 })
  })
  return out
}
/** Which mode is the sum of all pixels: with everything in phase the largest there is. */
const ZERO = (() => {
  const flat = spectra(new Float64Array(STAMP * STAMP).fill(1), 0, 0)[0]
  return flat.re.indexOf(STAMP * STAMP)
})()

/** Every mode's polynomial by least squares: all share one matrix. */
function fit(stars: Star[], order: number, reach: number): { re: Float32Array[], im: Float32Array[] } {
  const rows = stars.map(s => terms(order, s.x / reach, s.y / reach)), n = rows[0].length
  const N = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => rows.reduce((sum, r) => sum + r[i] * r[j], 0)))
  const inverse = invert(N)
  if (!inverse) throw new Error('the stars do not cover the field well enough')
  const re = inverse.map(() => new Float32Array(MODES)), im = inverse.map(() => new Float32Array(MODES))
  stars.forEach((s, k) => inverse.forEach((row, i) => {
    const c = row.reduce((sum, v, j) => sum + v * rows[k][j], 0)
    for (let q = 0; q < MODES; q++) { re[i][q] += c * s.spectrum.re[q]; im[i][q] += c * s.spectrum.im[q] }
  }))
  return { re, im }
}
