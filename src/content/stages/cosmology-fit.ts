import { DEG } from '../../sim/astro/constants'
import { besselTable, correlate, correlationMatrix, pairsOf, shearSpectra, type Sources } from '../../sim/cosmology/shear'
import { matterPower, type MatterCosmology } from '../../sim/cosmology/power'
import { shearCovariance } from '../../sim/pipeline/correlations'
import { chance, chiSquare, cholesky, moments, sample } from '../../sim/pipeline/sampler'
import type { Stage } from '../../sim/pipeline/stage'
import { FINEST, pixelWindow } from '../../sim/sky/structure'
import { KIND, type CosmologyFit, type ShearCorrelations } from '../products'

const ARCMIN = DEG / 60
const MODELS = ['constant (Einstein\'s Λ)', 'free (w)'] as const

/** What is fitted: its name, where it may lie (evenly likely), where to begin and by what steps. */
const PARAMETERS = [
  { name: 'S₈', range: [0.4, 1.2], start: 0.8, step: 0.03 },
  { name: 'Ωₘ', range: [0.1, 0.7], start: 0.3, step: 0.05 },
  { name: 'h', range: [0.6, 0.8], start: 0.7, step: 0.04 },
  { name: 'nₛ', range: [0.92, 1.01], start: 0.965, step: 0.02 },
  { name: 'A', range: [-3, 3], start: 0.3, step: 0.3 },
  { name: 'w', range: [-2, -0.33], start: -1, step: 0.2 },
] as const

/** Ωb h² = 0.0224, which the light elements and the microwave background agree on; lensing says nothing of it. */
const cosmologyOf = (p: number[]): MatterCosmology =>
  ({ h0: 100 * p[2], omegaM: p[1], omegaBh2: 0.0224, ns: p[3], sigma8: p[0] * Math.sqrt(0.3 / p[1]), w0: p[5] ?? -1 })

/**
 * Which universes would give these correlations? A walk among them, going
 * more often where they fit better (sim/pipeline/sampler.ts): every step
 * makes a universe, grows its structure, bends its light
 * (sim/cosmology/) and compares ξ± with yours, given their covariance.
 *
 * S₈ = σ₈ √(Ωₘ / 0.3), what lensing measures best; Ωₘ; the Hubble constant h
 * and the slope nₛ of the first ripples, held within what is known; A, how
 * much galaxies are lined up with the matter around them; and, if asked, w,
 * the pressure of dark energy over its density. What is uncertain of the
 * method (the shear test's m, the distances of each slice, known from a few
 * hundred spectra) goes into the covariance, as errors common to many
 * numbers (Bridle et al. 2002, MNRAS 335, 1193).
 *
 * The answer is sealed. Whoever sees it before the work is done is tempted
 * to stop when it looks right; so surveys hide it from themselves until
 * nothing is left to change (Muir et al. 2020, MNRAS 494, 4454). Shown are how sure it is
 * and how well it fits, never the values.
 */
export const stage: Stage = {
  id: 'cosmology-fit',
  version: '1',
  name: 'Fit the universe',
  description:
    'Make universes by the thousand, each with its own amount of matter, lumpiness and dark energy, work out what your survey '
    + 'would have seen in each, and keep those that match. You will see how sure the answer is, but not the answer: it stays sealed until you are done.',
  requires: ['weak-lensing'],
  inputs: [{ name: 'correlations', label: 'Shear correlations', kind: KIND.SHEAR_CORRELATIONS, accepts: p => !!p.qa?.passed }],
  params: {
    energy: { type: 'select', label: 'Dark energy', default: MODELS[0], options: [...MODELS], help: 'Constant, as Einstein\'s Λ is, or with a pressure of its own, which has to be found too and makes everything else less sure.' },
    alignment: { type: 'boolean', label: 'Allow for galaxies lined up by nature', default: true, help: 'Galaxies form pointing at the matter around them, which looks like lensing turned round. Leave it out and the answer is surer, and wrong.' },
    plus: { type: 'number', label: 'Use ξ₊ from', default: 8, min: 4, max: 60, step: 1, unit: '′', help: 'On small scales matter is hard to predict.' },
    minus: { type: 'number', label: 'Use ξ₋ from', default: 30, min: 4, max: 120, step: 5, unit: '′', help: 'ξ₋ at a distance feels lumps several times smaller than ξ₊ does.' },
    steps: { type: 'number', label: 'Universes to try', default: 16000, min: 2000, max: 60000, step: 2000 },
  },
  outputKinds: [KIND.COSMOLOGY_FIT],
  run(inputs, params, ctx) {
    const c = inputs.correlations[0].data as ShearCorrelations, { recipe } = c, S = recipe.slices.length, T = c.theta.length, pairs = pairsOf(S)
    const free = params.energy === MODELS[1], aligned = params.alignment as boolean
    const table = besselTable(c.separations, FINEST), M = correlationMatrix(table, pixelWindow)
    const sources: Sources = { dz: recipe.dz, n: recipe.slices.map(s => s.nz) }
    /** ξ+ of every pair, then ξ−. */
    const predict = (q: MatterCosmology, a: number, s = sources, power = matterPower(q)) => {
      const spectra = shearSpectra(q, s, a, power), out = new Float64Array(2 * pairs.length * T)
      spectra.forEach((v, p) => { out.set(correlate(M.plus, v), p * T); out.set(correlate(M.minus, v), (pairs.length + p) * T) })
      return out
    }
    const used = [...Array(2 * pairs.length * T).keys()].filter(k =>
      c.theta[k % T] >= ((k < pairs.length * T ? params.plus : params.minus) as number) * ARCMIN)
    if (used.length < 10) throw new Error('too few correlations left to fit')
    // The test's own answer is taken out: measured = (1 + m) true, twice.
    const all = [...c.plus.flat(), ...c.minus.flat()].map(v => v / (1 + recipe.m) ** 2), data = used.map(k => all[k])

    const density = recipe.slices.map(s => s.density / ARCMIN ** 2), sigma = recipe.slices.map(s => s.sigma)
    /** Its Cholesky factor, for a universe near the best. */
    const errorsAt = (p: number[]) => {
      const q = cosmologyOf(p), a = p[4]
      const cov = shearCovariance(shearSpectra(q, sources, a), table, pixelWindow, { area: c.area, density, sigma, pairs: c.pairs })
      const mine = predict(q, a)
      // Every galaxy with a spectrum pulls its slice's curve of distances towards itself: how far, if there were one more or one fewer.
      const power = matterPower(q), step = 0.05
      const common = [mine.map(v => 2 * recipe.mErr * v), ...recipe.slices.flatMap((s, b) => s.nzErr.flatMap((err, j) => {
        if (!err) return []
        const moved = { ...sources, n: sources.n.map((n, i) => (i === b ? Array.from(n, (v, k) => v * (1 - step) + (k === j ? step : 0)) : n)) }
        return [predict(q, a, moved, power).map((v, k) => ((v - mine[k]) * err) / step)]
      }))]
      const L = cholesky(used.map(i => Float64Array.from(used, j => cov[i][j] + common.reduce((s, t) => s + t[i] * t[j], 0))))
      if (!L) throw new Error('these errors make no sense: use fewer correlations')
      return L
    }
    const names = PARAMETERS.filter(p => (p.name !== 'w' || free) && (p.name !== 'A' || aligned)).map(p => p.name)
    const mine = names.map(n => PARAMETERS.find(p => p.name === n)!)
    /** All six (or five), in the order of PARAMETERS. */
    const whole = (p: number[]) => PARAMETERS.slice(0, free ? 6 : 5).map(q => { const k = names.indexOf(q.name); return k < 0 ? 0 : p[k] })
    const chi = (L: Float64Array[], p: number[]) => {
      const w = whole(p), t = predict(cosmologyOf(w), w[4])
      return chiSquare(L, used.map((k, i) => data[i] - t[k]))
    }
    const walk = (L: Float64Array[], from: number[], steps: number) => sample(
      p => (p.some((v, k) => !(v > mine[k].range[0] && v < mine[k].range[1])) ? -Infinity : -0.5 * chi(L, p)),
      from, mine.map(q => q.step), ctx.random, steps)
    // The errors depend a little on the universe: first a short walk with those of a usual one, then with those of its best.
    const first = walk(errorsAt(whole(mine.map(q => q.start))), mine.map(q => q.start), 600)
    const L = errorsAt(whole(first.best.p)), chain = walk(L, first.best.p, Math.round((params.steps as number) / 2))
    const { mean, cov } = moments(chain.samples), err = mean.map((_, i) => Math.sqrt(cov[i][i]))
    const chi2 = -2 * chain.best.logP, dof = used.length - names.length + 2 // h and nₛ are held by what is known, not by the data
    const p = chance(chi2, dof), r = Math.max(...chain.r), sure = err[0] / mean[0]
    const thin = chain.samples.filter((_, k) => k % Math.ceil(chain.samples.length / 4000) === 0)
    const out: CosmologyFit = { survey: c.survey, model: free ? 'w' : 'Λ', names, samples: Float32Array.from(thin.flat()), best: chain.best.p, chi2, dof }
    const passed = p > 0.001 && r < 1.1 && sure < 0.08
    const dots = thin.filter((_, k) => k % Math.ceil(thin.length / 700) === 0), relative = (k: number) => dots.map(s => +(s[k] - mean[k]).toFixed(4))
    const last = pairs.length - 1, best = whole(chain.best.p), model = predict(cosmologyOf(best), best[4]), shown = c.theta.map((_, k) => k).filter(k => used.includes(last * T + k))
    const arcmin = shown.map(k => +(c.theta[k] / ARCMIN).toFixed(1)), up = (v: number, i: number) => +(v * 1e5 * arcmin[i]).toPrecision(4)
    return {
      outputs: [{ kind: KIND.COSMOLOGY_FIT, data: out }],
      passed,
      diagnostics: [
        { type: 'value', label: 'S₈, how lumpy matter is', value: `sealed ± ${err[0].toFixed(3)}`, pass: sure < 0.08, help: 'To pass, better than 8 %. More sky, or more galaxies to the square arcminute, make it surer.' },
        { type: 'value', label: 'Ωₘ, how much of it there is', value: `sealed ± ${err[1].toFixed(3)}` },
        ...(free ? [{ type: 'value' as const, label: 'w, what dark energy is like', value: `sealed ± ${err[names.indexOf('w')].toFixed(2)}`, help: '−1 is Einstein\'s constant.' }] : []),
        { type: 'value', label: 'Misfit χ²', value: `${chi2.toFixed(0)} for ${dof}` },
        { type: 'value', label: 'As bad by chance', value: +(100 * p).toFixed(1), unit: '%', pass: p > 0.001, help: 'Of surveys in a universe like your best, how many would fit it worse. Next to none means that something is missing.' },
        { type: 'value', label: 'Two walks agree (R)', value: +r.toFixed(3), pass: r < 1.1, help: 'Two walks that began apart must end up in the same place: 1 is perfect. If not, try more universes.' },
        { type: 'value', label: 'Steps taken', value: Math.round(100 * chain.accepted), unit: '%' },
        { type: 'curve', label: 'Universes that fit, about their middle', x: relative(1), y: relative(0), xLabel: 'Ωₘ − sealed', yLabel: 'S₈ − sealed', pointsOnly: true },
        ...(free ? [{ type: 'curve' as const, label: 'And dark energy', x: relative(1), y: relative(names.indexOf('w')), xLabel: 'Ωₘ − sealed', yLabel: 'w − sealed', pointsOnly: true }] : []),
        { type: 'curve', label: 'Farthest slice: ξ₊, and the best universe', x: arcmin, y: shown.map((k, i) => up(all[last * T + k], i)), xLabel: 'arcminutes apart', yLabel: 'ξ₊ θ / 10⁻⁵ ′', logX: true, pointsOnly: true,
          fit: { x: arcmin, y: shown.map((k, i) => up(model[last * T + k], i)) }, fitLabel: 'the best universe' },
      ],
    }
  },
}
