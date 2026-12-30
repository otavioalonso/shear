import { DEG } from '../../sim/astro/constants'
import { correlateMaps, gravityModes, type ShearPixels } from '../../sim/pipeline/correlations'
import { chance } from '../../sim/pipeline/sampler'
import type { Stage } from '../../sim/pipeline/stage'
import { FIELD_FILL } from '../../sim/survey'
import { GRID } from '../../sim/sky/patch'
import { KIND, type ShearCorrelations, type ShearFields } from '../products'

const ARCMIN = DEG / 60
/** Filters of E and B. */
const FILTERS = 6

/**
 * How alike the stretch of two galaxies is, by how far apart they are and how
 * distant (sim/pipeline/correlations.ts): the measurement that carries what
 * cosmic shear knows of the universe.
 *
 * Checked on what gravity cannot do. Round lumps of matter galaxies are
 * stretched in circles, and out from voids in rays (E); a pattern at 45° to
 * that (B) can only be the telescope's, or a mistake. Of noise there is as
 * much in the one as in the other, so B must be noise and nothing more: χ²
 * over six filters of distance.
 */
export const stage: Stage = {
  id: 'shear-correlations',
  version: '1',
  name: 'Shear correlations',
  description:
    'Two galaxies close together on the sky are bent by the same matter. Compare the stretch of every galaxy with that of '
    + 'every other, by how far apart they are and how distant: trillions of pairs. How fast the likeness fades tells how lumpy the universe is.',
  requires: ['weak-lensing'],
  inputs: [{ name: 'shear', label: 'Measured survey', kind: KIND.SHEAR_FIELDS, accepts: p => !!p.qa?.passed }],
  params: {
    from: { type: 'number', label: 'Closest pairs', default: 6, min: 4, max: 30, step: 1, unit: '′', help: 'The maps have pixels of 1.9′: closer than two of them there is nothing to see.' },
    to: { type: 'number', label: 'Farthest pairs', default: 200, min: 60, max: 240, step: 10, unit: '′' },
    bins: { type: 'number', label: 'Steps of distance', default: 9, min: 4, max: 14, step: 1 },
  },
  outputKinds: [KIND.SHEAR_CORRELATIONS],
  run(inputs, params) {
    const f = inputs.shear[0].data as ShearFields, bins = params.bins as number, a = Math.log((params.from as number) * ARCMIN), b = Math.log((params.to as number) * ARCMIN)
    const maps: ShearPixels[] = f.slices.map(s => ({ count: s.count, g1: Float32Array.from(s.g1, v => v * f.step), g2: Float32Array.from(s.g2, v => v * f.step) }))
    const edges = Array.from({ length: bins + 1 }, (_, k) => Math.exp(a + (k * (b - a)) / bins))
    const c = correlateMaps(maps, f.size, f.pixel, edges, GRID.n)
    const data: ShearCorrelations = { survey: f.survey, area: f.area * DEG ** 2 * FIELD_FILL, ...c, recipe: f.recipe }

    // All slices together, each galaxy by the inverse of its variance (the counts then are weights).
    const n = f.size * f.size, count = new Float64Array(n), g1 = new Float64Array(n), g2 = new Float64Array(n)
    maps.forEach((m, s) => {
      const w = 1 / f.recipe.slices[s].sigma ** 2
      for (let k = 0; k < n; k++) { const q = w * m.count[k]; count[k] += q; g1[k] += q * m.g1[k]; g2[k] += q * m.g2[k] }
    })
    for (let k = 0; k < n; k++) if (count[k]) { g1[k] /= count[k]; g2[k] /= count[k] }
    const modes = gravityModes({ count, g1, g2 }, f.size, f.pixel, (params.from as number) * ARCMIN, (params.to as number) * ARCMIN, FILTERS, GRID.n)
    const B = modes.b.reduce((s, v) => s + v * v, 0), p = chance(B, FILTERS), E = modes.e.reduce((s, v) => s + v * v, 0)
    const passed = p > 0.001 && E > 25
    const last = c.plus.length - 1, arcmin = c.theta.map(t => +(t / ARCMIN).toFixed(1)), S = f.recipe.slices[f.slices.length - 1].sigma
    const err = c.pairs[last].map(w => (2 * S * S) / Math.sqrt(w))
    return {
      outputs: [{ kind: KIND.SHEAR_CORRELATIONS, data }],
      passed,
      diagnostics: [
        { type: 'value', label: 'Pairs of galaxies compared', value: `${(c.pairs.reduce((s, w) => s + w.reduce((t, v) => t + v, 0), 0) / 1e12).toFixed(2)} trillion` },
        { type: 'value', label: 'Pattern that gravity makes (E)', value: +Math.sqrt(E).toFixed(1), unit: 'σ', pass: E > 25, help: 'How far above noise. A larger survey gives more.' },
        { type: 'value', label: 'Pattern that it cannot make (B), by chance', value: +(100 * p).toFixed(1), unit: '%', pass: p > 0.001, help: 'How often noise alone would give as much. Under a tenth of a per cent means something else is in your data.' },
        { type: 'curve', label: 'Likeness ξ₊ of the farthest slice, × 10⁵ × distance', x: arcmin, y: c.plus[last].map((v, k) => +(v * 1e5 * arcmin[k]).toPrecision(4)), xLabel: 'arcminutes apart', yLabel: 'ξ₊ θ / 10⁻⁵ ′', logX: true, pointsOnly: true,
          fit: { x: arcmin, y: err.map((v, k) => +(v * 1e5 * arcmin[k]).toPrecision(4)) }, fitLabel: 'its noise' },
        { type: 'curve', label: 'Six filters: E, and B (dashed), by their noise', x: modes.e.map((_, k) => k + 1), y: modes.e.map(v => +v.toFixed(2)), xLabel: 'filter', yLabel: '× its noise', pointsOnly: true,
          fit: { x: modes.b.map((_, k) => k + 1), y: modes.b.map(v => +v.toFixed(2)) }, fitLabel: 'B' },
      ],
    }
  },
}
