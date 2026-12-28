import { DEG } from '../../sim/astro/constants'
import type { Stage } from '../../sim/pipeline/stage'
import { DEEP_FIELDS } from '../../sim/sky/fields'
import { around, neighbours } from '../lensing'
import { KIND, fieldNamed, type GalaxySlices, type PhotometricRedshifts, type ShapeCatalog, type ShearTest } from '../products'

/** Arcsec: catalogs of one field agree on places within this. */
const MATCH = 0.8
const DZ = 0.05
const NZ = 60
/** Fewest galaxies with a spectrum that a slice's distances may rest on. */
const LEAST = 100

/**
 * The faint galaxies sorted by distance ("tomography", Hu 1999, ApJ 522,
 * L21): matter bends the light of far ones more than that of near ones, and
 * by how much more says how fast the universe grew.
 *
 * Which slice a galaxy goes into is for its photometric redshift to say. How
 * far a slice's galaxies really are is not: that comes from those among them
 * that a spectrograph measured, each counting by its weight in the shapes
 * and by how few of its brightness have a spectrum (Lima et al. 2008, MNRAS
 * 390, 118; brightness here by signal to noise, in four steps).
 *
 * A survey photographs every field in the same way, so what is learned here,
 * how many galaxies, how noisy, how far, holds for all of it. Left out: that
 * shear, by changing colours' noise, moves a few galaxies between slices.
 */
export const stage: Stage = {
  id: 'redshift-slices',
  version: '1',
  name: 'Slices by distance',
  description:
    'Sort the galaxies of a deep field into slices, near to far, by their colours, and find from those with a measured '
    + 'spectrum how far each slice really is. This is the recipe that a survey will follow everywhere.',
  requires: ['weak-lensing'],
  inputs: [
    { name: 'shapes', label: 'Galaxy shapes of a deep field', kind: KIND.SHAPE_CATALOG, group: fieldNamed,
      accepts: p => !!p.qa?.passed && !!(p.data as ShapeCatalog).exposures && DEEP_FIELDS.some(f => f.name === (p.data as ShapeCatalog).field) },
    { name: 'test', label: 'Their test', kind: KIND.SHEAR_TEST, accepts: p => !!p.qa?.passed, group: fieldNamed },
    { name: 'redshifts', label: 'Redshifts', kind: KIND.PHOTOMETRIC_REDSHIFTS, accepts: p => !!p.qa?.passed && !!(p.data as PhotometricRedshifts).ra, group: fieldNamed },
  ],
  params: {
    slices: { type: 'number', label: 'How many slices', default: 4, min: 2, max: 5, step: 1, help: 'More show better how lensing grows with distance, but each has fewer galaxies, and fewer spectra to say how far it is.' },
    near: { type: 'number', label: 'From redshift', default: 0.2, min: 0, max: 0.6, step: 0.05, help: 'Galaxies nearer than this have hardly any matter before them.' },
    far: { type: 'number', label: 'To redshift', default: 1.4, min: 0.8, max: 2.5, step: 0.1, help: 'Beyond about 1.4 the four filters no longer hold the step in a galaxy\'s light at 400 nm, and colours say little.' },
  },
  outputKinds: [KIND.GALAXY_SLICES],
  run(inputs, params, ctx) {
    const s = inputs.shapes[0].data as ShapeCatalog, test = inputs.test[0].data as ShearTest, z = inputs.redshifts[0].data as PhotometricRedshifts
    if (test.shapes !== inputs.shapes[0].id) throw new Error('that test was made with other shapes: test these')
    const count = params.slices as number, near = params.near as number, far = Math.max(near + 0.3, params.far as number)
    const at = around(s.ra0, s.dec0, s.ra, s.dec), zAt = around(s.ra0, s.dec0, z.ra!, z.dec!), findZ = neighbours(zAt.x, zAt.y, MATCH)
    const list: { k: number, z: number }[] = []
    for (let k = 0; k < s.ra.length; k++) {
      let hit = -1, d = Infinity
      findZ(at.x[k], at.y[k], (q, r) => { if (r < d) { d = r; hit = q } })
      if (hit >= 0 && z.redshift[hit] >= near && z.redshift[hit] < far) list.push({ k, z: z.redshift[hit] })
    }
    if (list.length < 100 * count) throw new Error('too few galaxies with both a shape and a redshift')
    // Slices of equally many galaxies; those at the same redshift stay together.
    const sorted = list.map(g => g.z).sort((a, b) => a - b)
    const edges = [near, ...Array.from({ length: count - 1 }, (_, b) => +(sorted[Math.floor(((b + 1) * sorted.length) / count)] - 0.01).toFixed(2)), far]
    const sliceOf = (q: number) => edges.findIndex((e, b) => b < count && q >= e && q < edges[b + 1])

    const survey = ctx.sky.redshifts?.({ ra: s.ra0 * DEG, dec: s.dec0 * DEG, radius: 0.4 * DEG }) ?? []
    const sAt = around(s.ra0, s.dec0, survey.map(q => q.ra / DEG), survey.map(q => q.dec / DEG)), findS = neighbours(sAt.x, sAt.y, MATCH)
    const spectrum = (k: number) => {
      let hit = -1, d = Infinity
      findS(at.x[k], at.y[k], (q, r) => { if (r < d) { d = r; hit = q } })
      return hit < 0 ? null : survey[hit].redshift
    }
    const slices = Array.from({ length: count }, (_, b) => {
      const mine = list.filter(g => sliceOf(g.z) === b).map(g => g.k)
      let w = 0, w2 = 0, r = 0, e2 = 0
      for (const k of mine) { w += s.w[k]; w2 += s.w[k] ** 2; r += s.w[k] * s.r[k]; e2 += (s.w[k] ** 2 * (s.e1[k] ** 2 + s.e2[k] ** 2)) / 2 }
      const effective = (w * w) / w2, error = Math.sqrt(e2) / (r + w * s.selection)
      // Four steps of brightness; what no spectrum speaks for is taken as the rest.
      const bySnr = [...mine].sort((a, c) => s.snr[a] - s.snr[c]), nz = new Array(NZ).fill(0), nz2 = new Array(NZ).fill(0)
      let spectra = 0, sum = 0, sumZ = 0, sumZ2 = 0, sum2 = 0
      for (let q = 0; q < 4; q++) {
        const some = bySnr.slice(Math.floor((q * mine.length) / 4), Math.floor(((q + 1) * mine.length) / 4))
        const known = some.flatMap(k => { const v = spectrum(k); return v === null ? [] : [{ k, v }] })
        if (!known.length) continue
        const share = some.reduce((t, k) => t + s.w[k], 0) / known.reduce((t, g) => t + s.w[g.k], 0)
        for (const { k, v } of known) {
          const u = s.w[k] * share
          spectra++; sum += u; sumZ += u * v; sumZ2 += u * v * v; sum2 += u * u
          const at = Math.min(NZ - 1, Math.floor(v / DZ))
          nz[at] += u; nz2[at] += u * u
        }
      }
      const mean = sumZ / sum
      return {
        density: effective / s.area, sigma: error * Math.sqrt(effective), nz: nz.map(v => v / sum), nzErr: nz2.map(v => Math.sqrt(v) / sum),
        mean, meanErr: Math.sqrt(((sumZ2 / sum - mean * mean) * sum2) / (sum * sum)), spectra,
      }
    })
    const data: GalaxySlices = {
      field: s.field, exposures: s.exposures!, edges, dz: DZ, slices, m: test.m, mErr: test.mErr,
      galaxies: {
        slice: Uint8Array.from(list, g => sliceOf(g.z)), ra: Float64Array.from(list, g => s.ra[g.k]), dec: Float64Array.from(list, g => s.dec[g.k]),
        w: Float32Array.from(list, g => s.w[g.k]),
      },
    }
    const density = slices.reduce((t, q) => t + q.density, 0), fewest = Math.min(...slices.map(q => q.spectra)), worst = Math.max(...slices.map(q => q.meanErr))
    const known = slices.every(q => q.spectra > 0)
    return {
      outputs: known ? [{ kind: KIND.GALAXY_SLICES, data }] : [],
      passed: known && fewest >= LEAST && worst < 0.03,
      diagnostics: [
        { type: 'value', label: 'Galaxies', value: list.length },
        { type: 'value', label: 'To the square arcminute, by weight', value: +density.toFixed(1), help: 'With the area of the survey this decides how well it can do. The Dark Energy Survey had 5.6.' },
        { type: 'value', label: 'Slices between redshifts', value: edges.map(e => e.toFixed(2)).join(', ') },
        { type: 'value', label: 'They are really at', value: slices.map(q => q.mean.toFixed(2)).join(', '), help: 'The mean redshift of each slice, from the spectra in it.' },
        { type: 'value', label: 'Least certain of these', value: Number.isFinite(worst) ? `± ${worst.toFixed(3)}` : '—', pass: worst < 0.03,
          help: 'Lensing grows with distance, so an error here is an error in what you will find. The fit allows for it.' },
        { type: 'value', label: 'Fewest spectra in a slice', value: fewest, pass: fewest >= LEAST, help: `At least ${LEAST}. The old surveys reach i = 24: fainter galaxies have none.` },
        ...slices.map((q, b) => ({
          type: 'curve' as const, label: `Slice ${b + 1}: how far, by spectra`, x: q.nz.slice(0, 44).map((_, k) => +((k + 0.5) * DZ).toFixed(3)), y: q.nz.slice(0, 44).map(v => +(v / DZ).toFixed(3)),
          xLabel: 'redshift', yLabel: 'share per unit of it',
        })),
      ],
    }
  },
}
