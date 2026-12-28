import { leastSquares } from '../../sim/pipeline/leastsq'
import { median } from '../../sim/pipeline/imageops'
import type { Stage } from '../../sim/pipeline/stage'
import { KIND, type LightCurve, type LightCurves, type PeriodicStar, type VariableCatalog } from '../products'

/**
 * Finding periods. For each trial period the light curve is folded and a
 * Fourier series of a few harmonics fitted by least squares: the
 * generalised Lomb–Scargle periodogram with several terms (Schwarzenberg-
 * Czerny 1996, ApJ 460, L107). A Cepheid's saw-tooth needs at least two.
 * The period with the least scatter wins, and is then refined, with its
 * error, together with the shape.
 *
 * The tenth of the frames that fit worst is left out of every fit (least
 * trimmed squares, Rousseeuw 1984), for the ones where a neighbour melted
 * into the star. A period is only believed if the measurements cover its
 * whole cycle.
 *
 * Trial frequencies are spaced by a tenth of 1/T, T the length of the
 * series: two frequencies that much apart drift a tenth of a cycle from
 * first frame to last.
 */
const PER_CYCLE = 10

/** Rows of the design matrix at phase angle 2πφ. */
const row = (angle: number, harmonics: number) => {
  const r = [1]
  for (let k = 1; k <= harmonics; k++) r.push(Math.cos(k * angle), Math.sin(k * angle))
  return r
}
const evaluate = (c: number[], angle: number) => row(angle, (c.length - 1) / 2).reduce((s, v, i) => s + v * c[i], 0)

/** Share of frames a fit may leave out. */
const TRIM = 0.1
/** The longest stretch of a cycle that may go unseen. */
const MAX_GAP = 0.3

function fitAt(v: LightCurve, t0: number, freq: number, harmonics: number, w: number[]) {
  const rows = v.jd.map(t => row(2 * Math.PI * freq * (t - t0), harmonics))
  const keep = v.jd.length - Math.floor(TRIM * v.jd.length)
  let use = v.jd.map((_, i) => i)
  let fit = leastSquares(rows, v.mag, w, 1 + 2 * harmonics)
  let chi2 = Infinity
  for (let pass = 0; pass < 3 && fit; pass++) {
    const p = fit.p
    const c = rows.map((r, i) => w[i] * (v.mag[i] - r.reduce((s, x, k) => s + x * p[k], 0)) ** 2)
    use = v.jd.map((_, i) => i).sort((a, b) => c[a] - c[b] || a - b).slice(0, keep)
    chi2 = use.reduce((s, i) => s + c[i], 0)
    if (pass < 2) fit = leastSquares(use.map(i => rows[i]), use.map(i => v.mag[i]), use.map(i => w[i]), 1 + 2 * harmonics)
  }
  return fit && { ...fit, chi2, use }
}

/** The largest stretch of the cycle without a measurement. */
function largestGap(jd: number[], freq: number): number {
  const ph = jd.map(t => (((t - jd[0]) * freq) % 1 + 1) % 1).sort((a, b) => a - b)
  return ph.reduce((g, p, i) => Math.max(g, (i ? p - ph[i - 1] : p + 1 - ph[ph.length - 1])), 0)
}

/** The period of one light curve, or why there is none. */
export function findPeriod(v: LightCurve, field: string, minPeriod: number, maxPeriod: number, harmonics: number, minExplained: number): PeriodicStar | null {
  const n = v.jd.length
  const T = v.jd[n - 1] - v.jd[0]
  // The longest period one can trust: seen going round once and a half.
  const longest = Math.min(maxPeriod, T / 1.5)
  if (n < 2 * harmonics + 5 || !(longest > minPeriod)) return null
  const t0 = v.jd[0]
  const w = v.magErr.map(e => 1 / e ** 2)
  const step = 1 / (PER_CYCLE * T)
  let best = { chi2: Infinity, f: 0 }
  // Two harmonics to search with: enough to know a saw-tooth, few enough not to fit anything at all.
  const search = Math.min(2, harmonics)
  for (let f = 1 / longest; f <= 1 / minPeriod; f += step) {
    if (largestGap(v.jd, f) > MAX_GAP) continue
    const fit = fitAt(v, t0, f, search, w)
    if (fit && fit.chi2 < best.chi2) best = { chi2: fit.chi2, f }
  }
  if (!best.f) return null
  // Refine: a parabola through χ² near the best frequency, again on a finer scale.
  let f = best.f, h = step
  const chiAt = (x: number) => fitAt(v, t0, x, harmonics, w)?.chi2 ?? Infinity
  for (let i = 0; i < 6; i++) {
    const a = chiAt(f - h), b = chiAt(f), c = chiAt(f + h)
    const curve = a - 2 * b + c
    const move = curve > 0 ? (0.5 * h * (a - c)) / curve : a < c ? -h : h
    f += Math.max(-h, Math.min(h, move))
    h /= 3
  }
  const fit = fitAt(v, t0, f, harmonics, w)
  if (!fit || largestGap(fit.use.map(i => v.jd[i]).sort((a, b) => a - b), f) > MAX_GAP) return null
  const sw = fit.use.reduce((s, i) => s + w[i], 0)
  const mean = fit.use.reduce((s, i) => s + w[i] * v.mag[i], 0) / sw
  const chi0 = fit.use.reduce((s, i) => s + w[i] * (v.mag[i] - mean) ** 2, 0)
  const explained = 1 - fit.chi2 / chi0
  if (explained < minExplained) return null
  // Real curves are not exactly a few harmonics: let the errors grow until the fit is fair.
  const inflate = Math.max(1, fit.chi2 / Math.max(1, fit.use.length - 2 - 2 * harmonics))
  // Δχ² = 1: σ_f² = 2 / (d²χ²/df²).
  const d = Math.max(step / 200, 1e-9)
  const second = (chiAt(f - d) - 2 * fit.chi2 + chiAt(f + d)) / d ** 2
  const fErr = second > 0 ? Math.sqrt((2 * inflate) / second) : step
  // The mean of the flux, not of the magnitudes, is what theory and other observers use.
  let flux = 0, lo = Infinity, hi = -Infinity, peak = 0
  const M = 400
  for (let i = 0; i < M; i++) {
    const m = evaluate(fit.p, (2 * Math.PI * i) / M)
    flux += 10 ** (-0.4 * m) / M
    if (m < lo) { lo = m; peak = i / M }
    hi = Math.max(hi, m)
  }
  return {
    name: v.name, charted: v.charted, field, ra: v.ra, dec: v.dec,
    period: +(1 / f).toFixed(6), periodErr: +(fErr / f ** 2).toFixed(6),
    meanV: +(-2.5 * Math.log10(flux)).toFixed(4), meanVErr: +Math.sqrt(fit.cov[0][0] * inflate).toFixed(4),
    amplitude: +(hi - lo).toFixed(3), epoch: +(t0 + peak / f).toFixed(4),
    fit: { t0, c: fit.p.map(x => +x.toFixed(5)) }, explained: +explained.toFixed(4), epochs: n,
  }
}

export const stage: Stage = {
  id: 'period',
  version: '1',
  name: 'Period search',
  description:
    'Fold each variable star\'s light curve on thousands of trial periods and keep the one on which all its measurements '
    + 'fall into a single smooth curve.',
  inputs: [{ name: 'curves', label: 'Light curves', kind: KIND.LIGHT_CURVES }],
  params: {
    minPeriod: { type: 'number', label: 'Shortest period', default: 1.5, min: 0.1, max: 50, step: 0.1, unit: 'days' },
    maxPeriod: { type: 'number', label: 'Longest period', default: 100, min: 1, max: 1000, step: 1, unit: 'days' },
    harmonics: { type: 'number', label: 'Harmonics', default: 3, min: 1, max: 6, step: 1,
      help: 'How sharp a light curve may be. Too many, and noise gets fitted too.' },
    minExplained: { type: 'number', label: 'Variation explained', default: 0.85, min: 0.3, max: 0.999, step: 0.01,
      help: 'The share of a star\'s variation its periodic curve must account for.' },
  },
  outputKinds: [KIND.VARIABLE_CATALOG],
  run(inputs, params) {
    const product = inputs.curves[0], curves = product.data as LightCurves
    const out: VariableCatalog = { curves: product.id, instrumentId: curves.instrumentId, stars: [], unsolved: [] }
    const byName = new Map(curves.variables.map(v => [v.name, v]))
    for (const v of curves.variables) {
      const s = findPeriod(v, curves.fields[v.field].name, params.minPeriod as number, params.maxPeriod as number,
        Math.round(params.harmonics as number), params.minExplained as number)
      if (s) out.stars.push(s)
      else out.unsolved.push(v.name)
    }
    const n = out.stars.length
    const precision = n ? median(out.stars.map(s => s.periodErr / s.period)) : NaN
    const passed = n > 0 && precision < 0.01
    const show = [...out.stars].sort((a, b) => Number(b.charted) - Number(a.charted) || b.explained - a.explained).slice(0, 12)
    return {
      outputs: [{ kind: KIND.VARIABLE_CATALOG, data: out }],
      passed,
      diagnostics: [
        { type: 'value', label: 'Periods found', value: n, pass: n > 0 },
        { type: 'value', label: 'Variables without one', value: out.unsolved.length,
          help: 'Too few frames, too short a series, or a neighbour\'s light getting in.' },
        { type: 'value', label: 'Period precision', value: +(100 * precision).toFixed(3), unit: '%', pass: precision < 0.01 },
        ...show.map(s => {
          const v = byName.get(s.name)!
          const phase = (t: number) => (((t - s.epoch) / s.period) % 1 + 1) % 1
          // The curve from maximum to maximum, and a quarter more, as they are usually drawn.
          const x: number[] = [], y: number[] = []
          v.jd.forEach((t, i) => { const p = phase(t); x.push(+p.toFixed(4)); y.push(v.mag[i]); if (p < 0.25) { x.push(+(p + 1).toFixed(4)); y.push(v.mag[i]) } })
          const fx = Array.from({ length: 101 }, (_, i) => +(i * 0.0125).toFixed(4))
          return {
            type: 'curve' as const, label: `${s.name}: P = ${s.period.toFixed(3)} d, V = ${s.meanV.toFixed(2)}`, x, y, xLabel: 'phase', yLabel: 'V',
            pointsOnly: true, magnitudes: true,
            fit: { x: fx, y: fx.map(p => +evaluate(s.fit.c, 2 * Math.PI * (p + (s.epoch - s.fit.t0) / s.period)).toFixed(4)) },
          }
        }),
      ],
    }
  },
}
