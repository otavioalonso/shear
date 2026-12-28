import { Vector3 } from 'three'
import { ARCSEC, DEG } from '../../sim/astro/constants'
import { radecToVector } from '../../sim/astro/frames'
import { MASK } from '../../sim/pipeline/image'
import { median } from '../../sim/pipeline/imageops'
import type { Stage } from '../../sim/pipeline/stage'
import { GALAXY_TYPES, galaxyColour } from '../../sim/sky/photometry'
import { KIND, abMagnitude, type ColourCatalog, type PhotometricRedshifts } from '../products'

const DZ = 0.02
const Z_MAX = 3
const NZ = Math.round(Z_MAX / DZ) + 1
/** Steps between neighbouring template spectra. */
const PER_TYPE = 4
const NT = (GALAXY_TYPES - 1) * PER_TYPE + 1
/** Width of the bins of the redshift histogram. */
const BIN = 0.1

/**
 * What to expect before looking at a galaxy's colours, given its i: the prior of
 * Benítez (2000, ApJ 536, 571, table 1), from the redshifts of the Hubble
 * Deep Field: p(T | m) falls as exp(−k (m − 20)) for ellipticals and
 * spirals, and p(z | T, m) ∝ z^α exp(−(z / z_m)^α), z_m = z₀ + k_m (m − 20).
 */
const CLASSES = [
  { share: 0.35, kt: 0.147, alpha: 2.465, z0: 0.431, km: 0.0913 },
  { share: 0.5, kt: 0.45, alpha: 1.806, z0: 0.39, km: 0.0636 },
  { share: 0, kt: 0, alpha: 0.906, z0: 0.0626, km: 0.123 },
]
const classOf = (type: number) => (type < 0.5 ? 0 : type < 2.5 ? 1 : 2)
/** ln p(z, T | m) on the grid, [type × NZ + z]. */
function logPrior(mag: number): Float64Array {
  const m = Math.max(0, Math.min(12, mag - 20))
  const share = CLASSES.map(c => c.share * Math.exp(-c.kt * m))
  share[2] = 1 - share[0] - share[1]
  const counts = [0, 0, 0]
  for (let t = 0; t < NT; t++) counts[classOf(t / PER_TYPE)]++
  const byClass = CLASSES.map((c, k) => {
    const zm = c.z0 + c.km * m
    const p = Float64Array.from({ length: NZ }, (_, j) => { const z = Math.max(DZ / 4, j * DZ); return z ** c.alpha * Math.exp(-((z / zm) ** c.alpha)) })
    const total = p.reduce((a, b) => a + b, 0)
    return p.map(v => Math.log((v / total) * (share[k] / counts[k]) + 1e-12))
  })
  const out = new Float64Array(NT * NZ)
  for (let t = 0; t < NT; t++) out.set(byClass[classOf(t / PER_TYPE)], t * NZ)
  return out
}

/**
 * Photometric redshifts. The expansion of space stretches a galaxy's
 * spectrum by 1 + z; the step at 400 nm that old stars leave in it, and its
 * general slope, move through the filters and change its colours. So the
 * measured spectra of six nearby galaxies, elliptical to starburst (and
 * mixtures of neighbours), are stretched by every redshift, and each result
 * compared with a galaxy's light in all filters: χ² over the filters, with
 * the brightness free. exp(−χ²/2), times what one expects from its
 * magnitude alone, is how probable each redshift is.
 *
 * Tested on galaxies whose redshift was measured with a spectrograph, as
 * every survey does: the scatter, the bias and the share of plain failures
 * of Δz = (z_phot − z_spec)/(1 + z_spec).
 */
export const stage: Stage = {
  id: 'photo-z',
  version: '2',
  name: 'Photometric redshifts',
  description:
    'A galaxy\'s light reaches us stretched by the expansion of space, more the farther it is, and that changes its '
    + 'colours. Compare every galaxy\'s with spectra of nearby galaxies, stretched, to find how far each must be.',
  inputs: [{ name: 'catalog', label: 'Colour catalog', kind: KIND.COLOUR_CATALOG }],
  params: {
    limit: { type: 'number', label: 'Faintest galaxy', default: 23, min: 18, max: 25, step: 0.25, unit: 'i mag',
      help: 'Fainter galaxies are more, and farther, but their colours are noisier and their redshifts worse.' },
    prior: { type: 'boolean', label: 'Use the magnitude too', default: true,
      help: 'Bright galaxies are rarely very far. Without this, some nearby and some distant galaxies of the same colour are confused.' },
    odds: { type: 'number', label: 'Leave out those less sure than', default: 0, min: 0, max: 0.95, step: 0.05,
      help: 'Some galaxies\' colours fit two redshifts, near and far. This is the least probability (Benítez\'s odds) that the true one is close to the best.' },
    floor: { type: 'number', label: 'Least error of a flux', default: 2, min: 0, max: 20, step: 0.5, unit: '%',
      help: 'Zero points and spectra are never perfect. Without a floor, bright galaxies trust them too much.' },
  },
  outputKinds: [KIND.PHOTOMETRIC_REDSHIFTS],
  run(inputs, params, ctx) {
    const product = inputs.catalog[0]
    const cat = product.data as ColourCatalog
    const nb = cat.filters.length, iBand = cat.filters.indexOf('i')
    // Every template at every redshift: flux in each filter, for i = 1.
    const model = new Float64Array(NT * NZ * nb)
    for (let t = 0; t < NT; t++) for (let j = 0; j < NZ; j++) for (let b = 0; b < nb; b++) {
      model[(t * NZ + j) * nb + b] = 10 ** (-0.4 * galaxyColour(t / PER_TYPE, j * DZ, cat.filters[b]))
    }
    const flat = new Float64Array(NT * NZ)
    const priors = new Map<number, Float64Array>()
    const priorAt = (mag: number) => {
      if (!params.prior) return flat
      const k = Math.round(mag * 10)
      let p = priors.get(k)
      if (!p) { p = logPrior(k / 10); priors.set(k, p) }
      return p
    }
    const limit = params.limit as number, floor = (params.floor as number) / 100
    let chosen: number[] = []
    for (let k = 0; k < cat.star.length; k++) {
      if (!cat.star[k] && !(cat.flags[k] & (MASK.SATURATED | MASK.COSMIC | MASK.EDGE)) && abMagnitude(cat.flux[iBand][k]) < limit) chosen.push(k)
    }
    let n = chosen.length
    let out: PhotometricRedshifts = {
      catalog: product.id, field: cat.field, index: Uint32Array.from(chosen),
      ra: Float64Array.from(chosen, k => cat.ra[k]), dec: Float64Array.from(chosen, k => cat.dec[k]), redshift: new Float32Array(n), low: new Float32Array(n),
      high: new Float32Array(n), type: new Float32Array(n), odds: new Float32Array(n), nz: new Array(Math.round(Z_MAX / BIN)).fill(0), dz: BIN,
    }
    const log = new Float64Array(NT * NZ), p = new Float64Array(NZ)
    const F = new Float64Array(nb), W = new Float64Array(nb)
    chosen.forEach((row, g) => {
      let ff = 0
      for (let b = 0; b < nb; b++) {
        F[b] = cat.flux[b][row]
        W[b] = 1 / (cat.fluxErr[b][row] ** 2 + (floor * F[b]) ** 2)
        ff += W[b] * F[b] * F[b]
      }
      const prior = priorAt(abMagnitude(F[iBand]))
      let top = -Infinity, best = 0
      for (let m = 0; m < NT * NZ; m++) {
        let fm = 0, mm = 0
        for (let b = 0; b < nb; b++) { const q = model[m * nb + b]; fm += W[b] * F[b] * q; mm += W[b] * q * q }
        // The best brightness for this template, fm / mm, put into χ².
        const v = -0.5 * (ff - (fm * fm) / mm) + prior[m]
        log[m] = v
        if (v > top) { top = v; best = m }
      }
      p.fill(0)
      let total = 0
      for (let m = 0; m < NT * NZ; m++) { const q = Math.exp(log[m] - top); p[m % NZ] += q; total += q }
      let peak = 0
      for (let j = 0; j < NZ; j++) { p[j] /= total; if (p[j] > p[peak]) peak = j }
      const z = peak * DZ
      let sum = 0, odds = 0, low = 0, high = Z_MAX
      for (let j = 0; j < NZ; j++) {
        if (sum < 0.16 && sum + p[j] >= 0.16) low = j * DZ
        if (sum < 0.84 && sum + p[j] >= 0.84) high = j * DZ
        sum += p[j]
        if (Math.abs(j * DZ - z) <= 0.06 * (1 + z) + 1e-9) odds += p[j]
      }
      if (odds >= (params.odds as number)) for (let j = 0; j < NZ; j++) out.nz[Math.min(out.nz.length - 1, Math.floor((j * DZ) / BIN + 1e-9))] += p[j]
      out.redshift[g] = z; out.low[g] = low; out.high[g] = high; out.odds[g] = odds
      out.type[g] = Math.floor(best / NZ) / PER_TYPE
    })
    const sure = [...chosen.keys()].filter(g => out.odds[g] >= (params.odds as number))
    if (sure.length < n) {
      const of = (a: Float32Array) => Float32Array.from(sure, g => a[g]), at = (a: Float64Array) => Float64Array.from(sure, g => a[g])
      out = {
        ...out, index: Uint32Array.from(sure, g => chosen[g]), ra: at(out.ra!), dec: at(out.dec!), redshift: of(out.redshift),
        low: of(out.low), high: of(out.high), type: of(out.type), odds: of(out.odds),
      }
      chosen = [...out.index]; n = sure.length
    }
    out.nz = out.nz.map(v => +v.toFixed(2))

    // Against the spectroscopic survey, where there is one.
    const survey = ctx.sky.redshifts?.({ ra: cat.ra0 * DEG, dec: cat.dec0 * DEG, radius: 0.4 * DEG }) ?? []
    const pairs = matchPlaces(survey.map(s => radecToVector(s.ra, s.dec)),
      chosen.map(k => radecToVector(cat.ra[k] * DEG, cat.dec[k] * DEG)), 0.8 * ARCSEC)
    const spec = pairs.map(([s, g]) => ({ z: survey[s].redshift, phot: out.redshift[g] }))
    const dz = spec.map(s => (s.phot - s.z) / (1 + s.z))
    const enough = spec.length >= 50
    const bias = enough ? median(dz) : NaN
    const sorted = dz.map(d => Math.abs(d - bias)).sort((a, b) => a - b)
    const sigma = enough ? sorted[Math.floor(0.68 * sorted.length)] : NaN
    const failed = enough ? dz.filter(d => Math.abs(d) > 0.15).length / dz.length : NaN
    const passed = enough && Math.abs(bias) < 0.02 && sigma < 0.1 && failed < 0.2
    const shown = (v: number, d: number) => (Number.isFinite(v) ? +v.toFixed(d) : '—')
    const plot = spec.filter((_, k) => k % Math.ceil(spec.length / 800) === 0)
    return {
      outputs: [{ kind: KIND.PHOTOMETRIC_REDSHIFTS, data: out }],
      passed,
      diagnostics: [
        { type: 'value', label: 'Galaxies', value: n },
        { type: 'value', label: 'Typical redshift', value: n ? +median(out.redshift).toFixed(2) : '—' },
        { type: 'value', label: 'With a measured redshift', value: spec.length, pass: enough,
          help: 'Galaxies here that a spectrograph has measured. Only the deep fields and the great clusters have them, and without them nothing can be checked.' },
        { type: 'value', label: 'Bias', value: shown(bias, 4), pass: Math.abs(bias) < 0.02, help: 'The median of Δz = (photometric − measured) / (1 + measured).' },
        { type: 'value', label: 'Scatter (68 %)', value: shown(sigma, 3), pass: sigma < 0.1, help: 'Two thirds of the Δz are within this of the median.' },
        { type: 'value', label: 'Failures (|Δz| > 0.15)', value: shown(100 * failed, 1), unit: '%', pass: failed < 0.2,
          help: 'Mostly galaxies whose colours fit two redshifts. Leaving out the unsure ones helps.' },
        ...(plot.length ? [{ type: 'curve' as const, label: 'Photometric against measured', x: plot.map(s => +s.z.toFixed(3)), y: plot.map(s => +s.phot.toFixed(3)),
          xLabel: 'measured redshift', yLabel: 'photometric redshift', pointsOnly: true, fit: { x: [0, 1.5], y: [0, 1.5] }, fitLabel: 'the line where both agree' }] : []),
        { type: 'curve', label: 'How many, how far', x: out.nz.map((_, k) => +((k + 0.5) * BIN).toFixed(2)), y: out.nz.map(v => Math.round(v)),
          xLabel: 'redshift', yLabel: 'galaxies' },
      ],
    }
  },
}

/** Pairs (index in a, index in b) of nearest directions closer than `radius` (rad), each b used once. */
function matchPlaces(a: Vector3[], b: Vector3[], radius: number): [number, number][] {
  const cells = new Map<string, number[]>()
  const key = (x: number, y: number, z: number) => `${x},${y},${z}`
  const c = (v: number) => Math.floor(v / radius)
  b.forEach((v, k) => { const q = key(c(v.x), c(v.y), c(v.z)); cells.set(q, [...(cells.get(q) ?? []), k]) })
  const used = new Set<number>()
  const out: [number, number][] = []
  a.forEach((v, i) => {
    let best = -1, d = radius
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
      for (const k of cells.get(key(c(v.x) + x, c(v.y) + y, c(v.z) + z)) ?? []) {
        const r = b[k].distanceTo(v)
        if (r < d && !used.has(k)) { d = r; best = k }
      }
    }
    if (best >= 0) { used.add(best); out.push([i, best]) }
  })
  return out
}
