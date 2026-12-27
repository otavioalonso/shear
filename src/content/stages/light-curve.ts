import { DEG } from '../../sim/astro/constants'
import { radecToVector } from '../../sim/astro/frames'
import { MASK } from '../../sim/pipeline/image'
import { median } from '../../sim/pipeline/imageops'
import type { Stage } from '../../sim/pipeline/stage'
import type { DataProduct } from '../../sim/products'
import { heliocentricJD } from '../../sim/sky/variables'
import { KIND, NO_MAG, type CalibratedCatalog, type LightCurve, type LightCurves } from '../products'

/**
 * Light curves by differential photometry. Each frame's zero point, from the
 * catalog magnitudes of a few stars, is only good to a hundredth of a
 * magnitude or so; but whatever shifts all stars of a frame together can be
 * found from the stars themselves (Honeycutt 1992, PASP 104, 435): solve
 * for every star's mean magnitude and every frame's shift at once, leaving
 * out the stars that vary, and repeat.
 *
 * A star varies if its scatter is much larger than that of stars about as
 * bright, whatever makes theirs (photon noise, flat-field errors, crowding).
 * Scatter is measured with medians: in a crowded field a star now and then
 * melts into its neighbour, and one such frame must not pass for variation.
 *
 * Times are corrected to the Sun, so the light's travel time across this
 * world's wide orbit does not smear the periods.
 */

/** One calibrated frame's catalogs that share a field: pointings within this, deg. */
const SAME_FIELD = 0.05
/** Neighbours in brightness that say how much a constant star scatters. */
const PEERS = 40

interface Frame { cat: CalibratedCatalog, jd: number }
interface Star { ra: number, dec: number, obs: { frame: number, mag: number, err: number }[], mean: number, chi2: number, rms: number, excess: number, varies: boolean }

const catalogOf = (p: DataProduct) => p.data as CalibratedCatalog

export const stage: Stage = {
  id: 'light-curve',
  version: '1',
  name: 'Light curves',
  description:
    'Follow every star through many calibrated frames, whatever fields they show. The constant stars in each field pin '
    + 'down each frame\'s brightness scale to a few thousandths of a magnitude; the ones that vary stand out.',
  inputs: [{
    name: 'catalogs', label: 'Calibrated catalogs', kind: KIND.CALIBRATED_CATALOG, min: 5, max: 1000,
    accepts: p => !!catalogOf(p).header && p.qa?.passed !== false,
    group: p => catalogOf(p).header.structureId,
  }],
  params: {
    matchRadius: { type: 'number', label: 'Match radius', default: 0.6, min: 0.1, max: 5, step: 0.1, unit: '″',
      help: 'How far apart two detections in different frames may be and still be one star.' },
    minFrames: { type: 'number', label: 'Seen in at least', default: 60, min: 20, max: 100, step: 5, unit: '% of frames' },
    minError: { type: 'number', label: 'Error floor', default: 0.003, min: 0, max: 0.05, step: 0.001, unit: 'mag',
      help: 'Errors that photon noise leaves out, such as the flat field\'s.' },
    threshold: { type: 'number', label: 'Variability threshold', default: 8, min: 2, max: 100, step: 1,
      help: 'How many times the scatter (χ²) of equally bright stars counts as varying.' },
  },
  outputKinds: [KIND.LIGHT_CURVES],
  run(inputs, params, ctx) {
    const products = inputs.catalogs
    const first = catalogOf(products[0]).header
    if (products.some(p => catalogOf(p).header.instrumentId !== first.instrumentId || catalogOf(p).header.structureId !== first.structureId)) {
      throw new Error('these frames come from different telescopes')
    }
    // Sort the frames into fields.
    const fields: { name: string, ra: number, dec: number, frames: Frame[] }[] = []
    for (const p of products) {
      const cat = catalogOf(p), { ra, dec } = cat.header.pointing
      let f = fields.find(g => Math.abs(g.dec - dec) < SAME_FIELD
        && radecToVector(g.ra * DEG, g.dec * DEG).angleTo(radecToVector(ra * DEG, dec * DEG)) < SAME_FIELD * DEG)
      if (!f) fields.push(f = { name: cat.header.target ?? `${(ra / 15).toFixed(2)} h ${dec.toFixed(1)}°`, ra, dec, frames: [] })
      f.frames.push({ cat, jd: heliocentricJD(cat.epochJD, cat.header.observerAU, ra, dec) })
    }
    fields.sort((a, b) => (a.name < b.name ? -1 : 1))
    const charted = ctx.sky.variables()

    const out: LightCurves = { instrumentId: first.instrumentId, structureId: first.structureId, fields: [], variables: [] }
    const quality: number[] = []
    let short = 0
    fields.forEach((field, k) => {
      field.frames.sort((a, b) => a.jd - b.jd)
      if (field.frames.length < 5) short++
      const { stars, comparisons } = solve(field, params as Record<string, number>)
      out.fields.push({
        name: field.name, ra: field.ra, dec: field.dec, frames: field.frames.length, comparisons,
        mean: stars.map(s => +s.mean.toFixed(3)), rms: stars.map(s => +s.rms.toFixed(4)),
      })
      const steady = stars.filter(s => !s.varies)
      const bright = steady.sort((a, b) => a.mean - b.mean).slice(0, Math.max(5, Math.ceil(steady.length / 10)))
      if (bright.length) quality.push(median(bright.map(s => s.rms)))
      const found = stars.filter(s => s.varies).sort((a, b) => a.mean - b.mean)
      let rank = 0
      for (const s of found) {
        const at = radecToVector(s.ra * DEG, s.dec * DEG)
        // The chart names the bright ones people have long known; what you find in another galaxy is yours to name.
        const known = charted.find(v => !v.galaxy && Math.abs(v.dec - s.dec) < 0.002
          && radecToVector(v.ra * DEG, v.dec * DEG).angleTo(at) < 5 / 206265)
        const curve: LightCurve = {
          name: known?.name ?? `${field.name} V${++rank}`, charted: !!known, field: k, ra: +s.ra.toFixed(6), dec: +s.dec.toFixed(6),
          jd: s.obs.map(o => +field.frames[o.frame].jd.toFixed(5)),
          mag: s.obs.map(o => +o.mag.toFixed(4)), magErr: s.obs.map(o => +o.err.toFixed(4)),
          mean: +s.mean.toFixed(4), excess: +s.excess.toFixed(1),
        }
        out.variables.push(curve)
      }
    })
    const typical = quality.length ? median(quality) : NaN
    const fewest = Math.min(...out.fields.map(f => f.comparisons))
    const passed = short === 0 && out.variables.length > 0 && fewest >= 3 && typical < 0.03
    const show = [...out.variables].sort((a, b) => b.excess - a.excess).slice(0, 6)
    return {
      outputs: [{ kind: KIND.LIGHT_CURVES, data: out }],
      passed,
      diagnostics: [
        { type: 'value', label: 'Fields', value: fields.length },
        { type: 'value', label: 'Frames per field (fewest)', value: Math.min(...out.fields.map(f => f.frames)), pass: short === 0 },
        { type: 'value', label: 'Comparison stars (fewest)', value: fewest, pass: fewest >= 3,
          help: 'Constant stars that set each frame\'s brightness scale.' },
        { type: 'value', label: 'Scatter of bright constant stars', value: +typical.toFixed(4), unit: 'mag', pass: typical < 0.03,
          help: 'How well one frame measures a star that does not change.' },
        { type: 'value', label: 'Stars that vary', value: out.variables.length, pass: out.variables.length > 0 },
        ...show.map(v => ({
          type: 'curve' as const, label: v.name, x: v.jd.map(t => +(t - v.jd[0]).toFixed(3)), y: v.mag,
          xLabel: 'days', yLabel: 'V', pointsOnly: true, magnitudes: true,
        })),
      ],
    }
  },
}

/** Follow the stars of one field through its frames, and refine the frames' zero points. */
function solve(field: { ra: number, dec: number, frames: Frame[] }, params: Record<string, number>): { stars: Star[], comparisons: number } {
  const { frames } = field
  const BAD = MASK.SATURATED | MASK.EDGE | MASK.COSMIC
  // Flat coordinates in arcsec about the field's centre: enough to match positions.
  const cosDec = Math.cos(field.dec * DEG)
  const flat = (ra: number, dec: number) => [(((ra - field.ra + 540) % 360) - 180) * cosDec * 3600, (dec - field.dec) * 3600]
  // The star list is that of the frame with the most stars, plus whatever others add that it lacks.
  const R = params.matchRadius
  const grid = new Map<string, number[]>()
  const stars: Star[] = [], at: number[][] = []
  const near = (x: number, y: number): number => {
    const gx = Math.floor(x / R), gy = Math.floor(y / R)
    let best = -1, d2 = R * R
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      for (const k of grid.get(`${gx + i},${gy + j}`) ?? []) {
        const e = (at[k][0] - x) ** 2 + (at[k][1] - y) ** 2
        if (e < d2) { d2 = e; best = k }
      }
    }
    return best
  }
  const order = frames.map((_, i) => i).sort((a, b) => frames[b].cat.ra.length - frames[a].cat.ra.length || a - b)
  for (const f of order) {
    const { cat } = frames[f]
    const seen = new Set<number>()
    for (let i = 0; i < cat.ra.length; i++) {
      if ((cat.flags[i] & BAD) || cat.mag[i] === NO_MAG) continue
      const [x, y] = flat(cat.ra[i], cat.dec[i])
      let k = near(x, y)
      if (k < 0) {
        k = stars.length
        stars.push({ ra: cat.ra[i], dec: cat.dec[i], obs: [], mean: 0, chi2: 0, rms: 0, excess: 0, varies: false })
        at.push([x, y])
        const key = `${Math.floor(x / R)},${Math.floor(y / R)}`
        const list = grid.get(key)
        if (list) list.push(k)
        else grid.set(key, [k])
      }
      if (seen.has(k)) continue
      seen.add(k)
      stars[k].obs.push({ frame: f, mag: cat.mag[i], err: Math.hypot(cat.magErr[i], params.minError) })
    }
  }
  const enough = Math.max(3, Math.ceil((params.minFrames / 100) * frames.length))
  const kept = stars.filter(s => s.obs.length >= enough)
  for (const s of kept) s.obs.sort((a, b) => a.frame - b.frame)

  const shift = new Float64Array(frames.length), shiftErr = new Float64Array(frames.length)
  let comparisons = 0
  for (let pass = 0; pass < 8; pass++) {
    // Each star's mean and scatter, given the shifts.
    for (const s of kept) {
      const m = s.mean = median(s.obs.map(o => o.mag - shift[o.frame]))
      // 1.4826 × the median distance from the median is σ for Gaussian scatter.
      s.rms = 1.4826 * median(s.obs.map(o => Math.abs(o.mag - shift[o.frame] - m)))
      s.chi2 = (1.4826 * median(s.obs.map(o => Math.abs(o.mag - shift[o.frame] - m) / o.err))) ** 2
    }
    // How much stars of each brightness scatter: the median χ² of its neighbours in a list sorted by brightness.
    kept.sort((a, b) => a.mean - b.mean)
    kept.forEach((s, i) => {
      const from = Math.max(0, Math.min(i - PEERS / 2, kept.length - PEERS))
      const usual = Math.max(1, median(kept.slice(from, from + PEERS).map(p => p.chi2)))
      s.excess = s.chi2 / usual
      s.varies = s.excess > params.threshold
    })
    // Each frame's shift, from the stars that hold still.
    const steady = kept.filter(s => !s.varies)
    comparisons = steady.length
    // At first every bright star seems to vary, because the frames' zero points do: leaving out what varies would
    // leave out the best stars. So begin with all of them and a median, which a few true variables cannot pull.
    if (pass < 3) {
      const offsets: { d: number, w: number }[][] = frames.map(() => [])
      for (const s of kept) for (const o of s.obs) offsets[o.frame].push({ d: o.mag - s.mean, w: 1 / o.err ** 2 })
      offsets.forEach((list, f) => { shift[f] = weightedMedian(list) })
      const middle = shift.reduce((a, v) => a + v, 0) / frames.length
      for (let f = 0; f < frames.length; f++) shift[f] -= middle
      continue
    }
    const sw = new Float64Array(frames.length), sd = new Float64Array(frames.length)
    for (const s of steady) {
      const extra = Math.max(1, s.chi2) // noisier than its errors say: weigh it less
      for (const o of s.obs) {
        if (Math.abs(o.mag - shift[o.frame] - s.mean) > 4 * o.err * Math.sqrt(extra)) continue // a blend
        const w = 1 / (o.err ** 2 * extra); sw[o.frame] += w; sd[o.frame] += w * (o.mag - s.mean)
      }
    }
    let mean = 0
    for (let f = 0; f < frames.length; f++) { shift[f] = sw[f] ? sd[f] / sw[f] : 0; shiftErr[f] = sw[f] ? 1 / Math.sqrt(sw[f]) : 0; mean += shift[f] / frames.length }
    // The frames' own calibrations are right on average.
    for (let f = 0; f < frames.length; f++) shift[f] -= mean
  }
  for (const s of kept) for (const o of s.obs) { o.mag -= shift[o.frame]; o.err = Math.hypot(o.err, shiftErr[o.frame]) }
  return { stars: kept, comparisons }
}

/** The value with half the weight on either side; 0 of an empty list. */
function weightedMedian(list: { d: number, w: number }[]): number {
  list.sort((a, b) => a.d - b.d)
  const half = list.reduce((a, o) => a + o.w, 0) / 2
  let sum = 0
  for (const o of list) if ((sum += o.w) >= half) return o.d
  return 0
}
