import { leastSquares } from '../../sim/pipeline/leastsq'
import type { Stage } from '../../sim/pipeline/stage'
import { KIND, type PeriodLuminosity, type PeriodicStar, type VariableCatalog } from '../products'

/**
 * The period–luminosity relation (Leavitt & Pickering 1912), calibrated
 * with parallaxes: M_V = a (log₁₀ P − 1) + b.
 *
 * Distances from parallaxes are skewed: averaging magnitudes made from noisy
 * parallaxes, or dropping stars because theirs came out small, biases the
 * answer (Lutz & Kelker 1973). So nothing is inverted: the fit is made in
 * the astrometry-based luminosity 10^(0.2 M) = ϖ 10^(0.2 V₀ − 2), ϖ in mas,
 * which is linear in the parallax and so has symmetric errors, and takes
 * negative or poor parallaxes for what they are worth (Feast & Catchpole
 * 1997; Arenou & Luri 1999).
 */
export const PIVOT = 1 // log₁₀ P at which `zero` is quoted: the middle of the range, where it is best known
const K = 0.2 * Math.LN10

export const stage: Stage = {
  id: 'period-luminosity',
  version: '1',
  name: 'Period–luminosity relation',
  description:
    'Turn the brightness of Cepheids whose parallax is known into true luminosity, allow for the dust on the way, and '
    + 'see how it rises with their period.',
  inputs: [{ name: 'stars', label: 'Periods', kind: KIND.VARIABLE_CATALOG, min: 1, max: 20,
    accepts: p => (p.data as VariableCatalog).stars.some(s => s.charted) }],
  params: {
    rv: { type: 'number', label: 'Dust: A_V / E(B−V)', default: 3.1, min: 2, max: 6, step: 0.1,
      help: 'How many magnitudes of V dust takes for each magnitude it reddens. 3.1 on average in our galaxy.' },
    ebvErr: { type: 'number', label: 'Error of E(B−V)', default: 0.03, min: 0, max: 0.2, step: 0.01, unit: 'mag' },
    minPeriod: { type: 'number', label: 'Shortest period', default: 3, min: 1, max: 20, step: 0.5, unit: 'days',
      help: 'Many shorter ones pulse in an overtone, and are brighter for their period.' },
  },
  outputKinds: [KIND.PERIOD_LUMINOSITY],
  run(inputs, params, ctx) {
    const charted = new Map(ctx.sky.variables().map(v => [v.name, v]))
    // The best measurement of each star, if several.
    const best = new Map<string, PeriodicStar>()
    for (const p of inputs.stars) {
      for (const s of (p.data as VariableCatalog).stars) {
        if (!s.charted || s.period < (params.minPeriod as number)) continue
        const old = best.get(s.name)
        if (!old || s.periodErr / s.period < old.periodErr / old.period) best.set(s.name, s)
      }
    }
    const rv = params.rv as number
    const rows = [...best.values()].flatMap(s => {
      const v = charted.get(s.name)
      if (!v || !(v.parallaxErr > 0)) return []
      const v0 = s.meanV - rv * v.ebv
      const scale = 10 ** (0.2 * v0 - 2)
      return [{ s, v, x: Math.log10(s.period) - PIVOT, lum: v.parallax * scale, lumErr: v.parallaxErr * scale }]
    }).sort((a, b) => a.s.period - b.s.period)
    if (rows.length < 3) throw new Error('needs at least 3 Cepheids with known parallaxes')

    // Gauss–Newton on 10^(0.2 (a x + b)), with the relation's own width solved for: the scatter the errors do not explain.
    const spanWide = rows[rows.length - 1].x - rows[0].x
    const free = rows.length >= 5 && spanWide > 0.3 ? 2 : 1
    let a = START_SLOPE, b = -4, width = 0.2, cov = [[0, 0], [0, 0]]
    const dustErr = rv * (params.ebvErr as number)
    for (let iter = 0; iter < 60; iter++) {
      const design: number[][] = [], target: number[] = [], weight: number[] = []
      for (const r of rows) {
        const model = 10 ** (0.2 * (a * r.x + b))
        const sigma = Math.hypot(r.lumErr, K * model * Math.hypot(width, dustErr, r.s.meanVErr))
        design.push(free === 2 ? [K * model * r.x, K * model] : [K * model])
        target.push(r.lum - model)
        weight.push(1 / sigma ** 2)
      }
      const fit = leastSquares(design, target, weight, free)
      if (!fit) throw new Error('the relation cannot be fitted to these stars')
      const chi2 = target.reduce((s, t, i) => s + t * t * weight[i], 0) / (rows.length - free)
      if (free === 2) { a += fit.p[0]; b += fit.p[1]; cov = fit.cov }
      else { b += fit.p[0]; cov = [[0, 0], [0, fit.cov[0][0]]] }
      b = Math.max(-12, Math.min(4, b)); a = Math.max(-8, Math.min(2, a))
      // Never below 0.1 mag: the instability strip has a width, which a handful of stars may not show.
      width = Math.max(0.1, Math.min(1, width * Math.sqrt(Math.max(0.05, chi2)) ** 0.7))
    }
    const out: PeriodLuminosity = {
      slope: +a.toFixed(4), slopeErr: +Math.sqrt(cov[0][0]).toFixed(4), zero: +b.toFixed(4), zeroErr: +Math.sqrt(cov[1][1]).toFixed(4),
      cov: +cov[0][1].toFixed(6), scatter: +width.toFixed(3), rv,
      stars: rows.map(({ s, v, lum, lumErr }) => ({
        name: s.name, period: s.period, meanV: s.meanV, ebv: v.ebv, parallax: v.parallax, parallaxErr: v.parallaxErr,
        absV: +(Math.log10(Math.max(1e-6, lum)) / 0.2).toFixed(4), absVErr: +Math.hypot(lumErr / (K * lum), dustErr).toFixed(4),
      })),
    }
    const passed = free === 2 && out.zeroErr < 0.12 && out.slope < 0 && out.slopeErr < 0.8
    const grid = [rows[0].x - 0.05, rows[rows.length - 1].x + 0.05]
    return {
      outputs: [{ kind: KIND.PERIOD_LUMINOSITY, data: out }],
      passed,
      diagnostics: [
        { type: 'value', label: 'Cepheids used', value: rows.length, pass: rows.length >= 5 },
        { type: 'value', label: 'Range of log P', value: +spanWide.toFixed(2), pass: spanWide > 0.3,
          help: 'The slope needs both short and long periods.' },
        { type: 'value', label: 'M_V at 10 days', value: `${out.zero.toFixed(2)} ± ${out.zeroErr.toFixed(2)}`, pass: out.zeroErr < 0.12,
          help: 'How bright a Cepheid of ten days really is. The Sun is +4.8.' },
        ...(free === 2 ? [{ type: 'value' as const, label: 'Slope', value: `${out.slope.toFixed(2)} ± ${out.slopeErr.toFixed(2)}`, unit: 'mag per tenfold period',
          pass: out.slope < 0 && out.slopeErr < 0.8 }] : []),
        { type: 'value', label: 'Scatter about the line', value: out.scatter, unit: 'mag',
          help: 'Cepheids of one period differ a little in temperature, and so in brightness.' },
        { type: 'curve', label: 'Luminosity against period', x: out.stars.map(s => +Math.log10(s.period).toFixed(4)), y: out.stars.map(s => s.absV),
          xLabel: 'log₁₀ period (days)', yLabel: 'M_V', pointsOnly: true, magnitudes: true,
          fit: { x: grid.map(x => +(x + PIVOT).toFixed(3)), y: grid.map(x => +(a * x + b).toFixed(3)) } },
      ],
    }
  },
}

/**
 * Where the fit starts, and the slope used if there are too few stars to
 * measure one: −2.76, from hundreds of Cepheids in the Large Magellanic
 * Cloud (Udalski 2000, Acta Astron. 50, 279).
 */
const START_SLOPE = -2.76
