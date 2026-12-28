import { median } from '../../sim/pipeline/imageops'
import type { Stage } from '../../sim/pipeline/stage'
import { KIND, type GalaxyDistance, type PeriodLuminosity, type VariableCatalog } from '../products'
import { PIVOT } from './period-luminosity'

/**
 * The distance of a galaxy from its Cepheids: each one's period gives its
 * true luminosity by the period–luminosity relation, its measured
 * brightness the distance modulus μ = V − A_V − M_V, and
 * d = 10^(μ/5 + 1) parsecs. This is how Hubble showed in 1925 that the
 * spiral nebulae are other galaxies.
 *
 * Left out: that Cepheids poor in heavy elements may be slightly fainter
 * (at most about 0.1–0.2 mag here), and other stars' light mixed into a Cepheid's.
 */
export const stage: Stage = {
  id: 'galaxy-distance',
  version: '1',
  name: 'Distance to a galaxy',
  description:
    'Compare how bright another galaxy\'s Cepheids look with how bright your relation says stars of their periods are. '
    + 'The difference is the distance.',
  inputs: [
    { name: 'relation', label: 'Period–luminosity relation', kind: KIND.PERIOD_LUMINOSITY, accepts: p => p.qa?.passed !== false },
    {
      name: 'stars', label: 'Cepheids in the galaxy', kind: KIND.VARIABLE_CATALOG,
      accepts: p => (p.data as VariableCatalog).stars.some(s => !s.charted),
    },
  ],
  params: {
    minPeriod: { type: 'number', label: 'Shortest period', default: 5, min: 1, max: 30, step: 0.5, unit: 'days',
      help: 'Short periods are faint: near the limit of your frames you only see the ones that are too bright for their period.' },
    ebv: { type: 'number', label: 'Reddening E(B−V)', default: 0.025, min: 0, max: 1, step: 0.005, unit: 'mag',
      help: 'Dust on the way. Towards IC 1613 there is little: 0.025 from maps of our galaxy\'s dust (Schlegel et al. 1998).' },
    clip: { type: 'number', label: 'Leave out beyond', default: 3, min: 1.5, max: 10, step: 0.5, unit: 'σ',
      help: 'Blends and other kinds of variable stars stand off the relation.' },
  },
  outputKinds: [KIND.GALAXY_DISTANCE],
  run(inputs, params) {
    const rel = inputs.relation[0].data as PeriodLuminosity
    const cat = inputs.stars[0].data as VariableCatalog
    const all = cat.stars.filter(s => !s.charted && s.period >= (params.minPeriod as number))
    // One galaxy at a time: the field with most of them.
    const count = new Map<string, number>()
    for (const s of all) count.set(s.field, (count.get(s.field) ?? 0) + 1)
    const field = [...count].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0] ?? ''
    const stars = all.filter(s => s.field === field).map(s => {
      const x = Math.log10(s.period) - PIVOT
      return { s, x, mu: s.meanV - rel.rv * (params.ebv as number) - (rel.slope * x + rel.zero), used: true }
    })
    if (stars.length < 3) throw new Error('needs at least 3 Cepheids in one galaxy')
    let scatter = 0
    for (let i = 0; i < 10; i++) {
      const used = stars.filter(s => s.used).map(s => s.mu)
      const m = median(used)
      scatter = Math.max(0.05, 1.4826 * median(used.map(v => Math.abs(v - m))))
      for (const s of stars) s.used = Math.abs(s.mu - m) <= (params.clip as number) * scatter
    }
    const used = stars.filter(s => s.used)
    const n = used.length
    const mu = used.reduce((s, v) => s + v.mu, 0) / n
    const rms = Math.sqrt(used.reduce((s, v) => s + (v.mu - mu) ** 2, 0) / Math.max(1, n - 1))
    const x = used.reduce((s, v) => s + v.x, 0) / n
    // The relation's own error, at the periods used, is shared by all of them.
    const shared = Math.sqrt(Math.max(0, rel.zeroErr ** 2 + 2 * x * rel.cov + (x * rel.slopeErr) ** 2))
    const err = Math.hypot(rms / Math.sqrt(n), shared)
    const parsecs = 10 ** (mu / 5 + 1)
    const out: GalaxyDistance = {
      field, modulus: +mu.toFixed(4), modulusErr: +err.toFixed(4), parsecs: Math.round(parsecs), scatter: +rms.toFixed(3),
      stars: stars.map(({ s, mu: m, used: u }) => ({ name: s.name, period: s.period, meanV: s.meanV, modulus: +m.toFixed(3), used: u })),
    }
    const lx = stars.map(v => v.x)
    const line = [Math.min(...lx), Math.max(...lx)]
    const passed = n >= 8 && err < 0.2
    const kpc = parsecs / 1000, kpcErr = kpc * err * 0.2 * Math.LN10
    return {
      outputs: [{ kind: KIND.GALAXY_DISTANCE, data: out }],
      passed,
      diagnostics: [
        { type: 'value', label: 'Cepheids used', value: n, pass: n >= 8 },
        { type: 'value', label: 'Left out', value: stars.length - n },
        { type: 'value', label: 'Distance modulus', value: `${mu.toFixed(2)} ± ${err.toFixed(2)}`, unit: 'mag', pass: err < 0.2 },
        { type: 'value', label: 'Distance', value: `${kpc.toFixed(0)} ± ${kpcErr.toFixed(0)}`, unit: 'thousand parsecs',
          help: `${(parsecs * 3.2616 / 1e6).toFixed(2)} million light years. Our own galaxy is about 30 thousand parsecs across.` },
        { type: 'value', label: 'Scatter of single stars', value: out.scatter, unit: 'mag' },
        { type: 'curve', label: `Cepheids in ${field}`, x: stars.map(v => +(v.x + PIVOT).toFixed(4)), y: stars.map(v => v.s.meanV),
          xLabel: 'log₁₀ period (days)', yLabel: 'V', pointsOnly: true, magnitudes: true,
          fit: { x: line.map(v => +(v + PIVOT).toFixed(3)), y: line.map(v => +(rel.slope * v + rel.zero + mu + rel.rv * (params.ebv as number)).toFixed(3)) } },
      ],
    }
  },
}
