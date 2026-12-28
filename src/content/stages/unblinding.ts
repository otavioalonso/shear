import { moments } from '../../sim/pipeline/sampler'
import type { Stage } from '../../sim/pipeline/stage'
import { KIND, type CosmologyFit, type CosmologyResult } from '../products'

/**
 * Break the seal. What the fit found, and next to it what no real astronomer
 * is ever told: the numbers this universe was made with (sim/sky/structure.ts).
 *
 * Two answers, as surveys give: the average of all universes that fit, and
 * the one that fits best. They differ by some third of the error even for
 * perfect data, since Ωₘ can stray farther up than down, and S₈ falls as it
 * does (a projection effect: Joachimi et al. 2021, A&A 646, A129).
 *
 * It passes whatever comes out: the tests were before. One result in three
 * should be off by more than its error. And if dark energy here is not
 * constant, a fit that took it to be is off for that reason: with w = −0.65,
 * S₈ comes out two errors low, while χ² rises by less than one.
 */
export const stage: Stage = {
  id: 'unblinding',
  version: '1',
  name: 'Break the seal',
  description:
    'Once everything is checked and nothing is left to change, look at the answer. There is no going back: what you know, you cannot '
    + 'forget, and any change you make after this you make knowing what it does.',
  requires: ['weak-lensing'],
  inputs: [{ name: 'fit', label: 'The sealed fit', kind: KIND.COSMOLOGY_FIT, accepts: p => !!p.qa?.passed }],
  params: {},
  outputKinds: [KIND.COSMOLOGY],
  run(inputs, _params, ctx) {
    const f = inputs.fit[0].data as CosmologyFit, d = f.names.length, truth = ctx.sky.truth?.()
    if (!truth) throw new Error('this sky does not tell')
    const samples = Array.from({ length: f.samples.length / d }, (_, k) => Array.from(f.samples.subarray(k * d, (k + 1) * d)))
    const { mean, cov } = moments(samples)
    const real: Record<string, number> = { 'S₈': truth.s8, 'Ωₘ': truth.omegaM, w: truth.w0 }
    const values = f.names.flatMap((name, k) => (name in real ? [{ name, value: mean[k], error: Math.sqrt(cov[k][k]), truth: real[name] }] : []))
    const data: CosmologyResult = { survey: f.survey, model: f.model, values }
    const what: Record<string, string> = { 'S₈': 'S₈, how lumpy matter is', 'Ωₘ': 'Ωₘ, matter\'s share of everything', w: 'w, what dark energy is like' }
    const s = values[0], off = Math.abs(s.value - s.truth) / s.error, matter = values[1]
    const at = (n: string) => f.names.indexOf(n), dots = samples.filter((_, k) => k % Math.ceil(samples.length / 700) === 0)
    return {
      outputs: [{ kind: KIND.COSMOLOGY, data }],
      passed: true,
      diagnostics: [
        ...values.map(v => ({ type: 'value' as const, label: what[v.name], value: `${v.value.toFixed(3)} ± ${v.error.toFixed(3)}` })),
        { type: 'value', label: 'The one that fits best has', value: `S₈ = ${f.best[0].toFixed(3)}, Ωₘ = ${f.best[1].toFixed(3)}`, help: 'Not quite the middle of all that fit: Ωₘ can stray farther up than down, and drags S₈ with it.' },
        { type: 'value', label: 'Dark energy\'s share', value: `${(1 - matter.value).toFixed(3)} ± ${matter.error.toFixed(3)}`, help: 'Space is flat: what is not matter is dark energy.' },
        { type: 'value', label: 'This universe was made with', value: `S₈ = ${truth.s8.toFixed(3)}, Ωₘ = ${truth.omegaM.toFixed(3)}` },
        { type: 'value', label: 'You are off by', value: +off.toFixed(1), unit: 'σ', help: 'One result in three is off by more than 1 σ, one in twenty by more than 2, if the errors are right.' },
        { type: 'value', label: 'And its dark energy', value: `w = ${truth.w0.toFixed(2)} today${truth.wa ? `, ${(truth.w0 + truth.wa / 2).toFixed(2)} at redshift 1` : ''}`,
          help: 'If you took it for constant and it is not, S₈ comes out too low, by up to two of its errors, and no misfit gives it away. Lensing alone hardly tells it from Einstein\'s −1. That takes exploding stars, and the sound waves of the young universe.' },
        { type: 'curve', label: 'Universes that fit, and the one it is (dashed cross)', x: dots.map(q => +q[at('Ωₘ')].toFixed(4)), y: dots.map(q => +q[at('S₈')].toFixed(4)), xLabel: 'Ωₘ', yLabel: 'S₈', pointsOnly: true, tight: true,
          fit: cross(truth.omegaM, truth.s8, 2 * matter.error, 2 * s.error), fitLabel: 'the truth' },
      ],
    }
  },
}

/** Drawn in one stroke. */
const cross = (x: number, y: number, a: number, b: number) => ({ x: [x - a, x, x, x, x, x + a], y: [y, y, y + b, y - b, y, y] })
