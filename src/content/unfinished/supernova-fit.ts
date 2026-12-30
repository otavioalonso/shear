import type { Stage } from '../../sim/pipeline/stage'
import { fitSalt, objections, saltCurve, type SaltFit, type Usual } from '../../sim/pipeline/lightcurve'
import { chance } from '../../sim/pipeline/sampler'
import { KIND, type SupernovaCurve, type SupernovaFit } from '../products'

/** Without a redshift on record: what type Ia are usually like has to help. */
const USUAL: Usual = { x1: [0.2, 1.2], c: [0.02, 0.1] }
const STEP = 0.02

/**
 * Is it a type Ia, and if so, how far? The SALT3 model
 * (sim/pipeline/lightcurve.ts) is laid through the light curve. If the
 * galaxy's redshift is on record it is used; if not, every redshift is tried
 * and the one that fits best kept, as is done for the thousands of supernovae
 * nobody has time to take spectra of (Kessler et al. 2010, ApJ 717, 40).
 */
export const stage: Stage = {
  id: 'supernova-fit',
  version: '1',
  name: 'Fit a type Ia supernova',
  description:
    'Lay the light curve that all type Ia supernovae share through your measurements, moved, stretched and reddened until it fits. '
    + 'If it fits, you know what exploded, and how bright it looked at its peak.',
  requires: ['photometric-redshifts'],
  inputs: [{ name: 'curve', label: 'Light curve', kind: KIND.SUPERNOVA_CURVE }],
  params: {},
  outputKinds: [KIND.SUPERNOVA_FIT],
  run(inputs) {
    const c = inputs.curve[0].data as SupernovaCurve
    const data = { jd: c.jd, band: c.filter, flux: c.flux, err: c.err, offset: Object.fromEntries(Object.entries(c.quality).map(([b, q]) => [b, q.reference])) }
    let z = c.redshift, zErr = 0, f: SaltFit | null = null
    if (z !== undefined) f = fitSalt(data, z)
    else {
      const tried: { z: number, chi: number, f: SaltFit }[] = []
      for (let q = 0.04; q < 1.1; q += STEP) { const r = fitSalt(data, q, USUAL); if (r) tried.push({ z: q, chi: r.chi2, f: r }) }
      // Each redshift leaves out other filters and days: only fits to about as many numbers can be compared.
      const most = Math.max(...tried.map(t => t.f.dof)), best = tried.filter(t => t.f.dof > 0.7 * most).sort((a, b) => a.chi / a.f.dof - b.chi / b.f.dof)[0]
      if (best) {
        let w = 0, s = 0, ss = 0
        for (const t of tried) { const p = Math.exp(-0.5 * (t.chi / t.f.dof - best.chi / best.f.dof) * best.f.dof); w += p; s += p * t.z; ss += p * t.z * t.z }
        z = s / w; zErr = Math.sqrt(Math.max(ss / w - z * z, (STEP / 2) ** 2)); f = fitSalt(data, z, USUAL)
      }
    }
    const against = f ? objections(f) : ['too faint, or too few measurements in filters that the model covers'], good = !against.length
    const err = (k: number) => (f ? Math.sqrt(f.cov[k][k]) : NaN)
    const out: SupernovaFit | null = f && z !== undefined ? {
      name: c.name, redshift: z, redshiftErr: zErr, t0: f.t0, mB: f.mB, x1: f.x1, c: f.c, cov: f.cov, chi2: f.chi2, dof: f.dof, typeIa: good, quality: c.quality,
    } : null
    const day0 = f?.t0 ?? c.jd[0], days = Array.from({ length: 60 }, (_, k) => (-18 + k * 1.1) * (1 + (z ?? 0)))
    return {
      outputs: out ? [{ kind: KIND.SUPERNOVA_FIT, data: out }] : [],
      passed: good,
      diagnostics: [
        { type: 'value', label: 'A type Ia', value: good ? 'yes' : `no: ${against.join(', ')}`, pass: good },
        ...(f && z !== undefined ? [
          { type: 'value' as const, label: 'Redshift', value: zErr ? `${z.toFixed(2)} ± ${zErr.toFixed(2)} (from its light)` : z.toFixed(4), help: 'From the surveys of the deep fields, if they measured its galaxy. If not, from the light curve itself, which will not do for cosmology.' },
          { type: 'value' as const, label: 'Peak, B', value: `${f.mB.toFixed(2)} ± ${err(0).toFixed(2)}`, unit: 'mag' },
          { type: 'value' as const, label: 'Pace, x₁', value: `${f.x1.toFixed(2)} ± ${err(1).toFixed(2)}`, help: '0 is usual. Those that fade slowly (positive) are truly brighter.' },
          { type: 'value' as const, label: 'Colour, c', value: `${f.c.toFixed(2)} ± ${err(2).toFixed(2)}`, help: 'Positive is redder than usual, and dimmer: some of it is dust.' },
          { type: 'value' as const, label: 'Misfit χ²', value: `${f.chi2.toFixed(0)} for ${f.dof}` },
          { type: 'value' as const, label: 'As bad by chance', value: +(100 * chance(f.chi2, Math.max(1, f.dof))).toFixed(1), unit: '%' },
        ] : []),
        ...Object.keys(c.quality).map(b => {
          const on = c.filter.map((v, i) => (v === b ? i : -1)).filter(i => i >= 0)
          return {
            type: 'curve' as const, label: `In ${b}`, x: on.map(i => +(c.jd[i] - day0).toFixed(2)), y: on.map(i => +((c.flux[i] - (f?.shift[b] ?? 0)) / 1000).toFixed(3)), xLabel: 'days from its peak', yLabel: 'µJy', pointsOnly: true,
            ...(f && z !== undefined && f.shift[b] !== undefined ? { fit: { x: days.map(d => +d.toFixed(1)), y: days.map(d => +(saltCurve(z!, f!, b, f!.t0 + d) / 1000).toFixed(4)) }, fitLabel: 'type Ia, SALT3' } : {}),
          }
        }),
      ],
    }
  },
}
