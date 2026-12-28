import { ARCSEC, DEG } from '../../sim/astro/constants'
import { fft2 } from '../../sim/cosmology/fft'
import type { Stage } from '../../sim/pipeline/stage'
import { gaussian, poisson } from '../../sim/random'
import { FIELD_FILL, FIELD_STEP, surveyArea } from '../../sim/survey'
import { GRID } from '../../sim/sky/patch'
import { around, neighbours } from '../lensing'
import { KIND, type GalaxySlices, type ShearFields, type SurveyData } from '../products'
import { mapSize } from '../survey'

const N = GRID.n
/** Shear per unit of the stored maps. */
const STEP = 1e-4
/** Square arcminutes of a pixel. */
const PIXEL_AREA = (GRID.pixel / DEG * 60) ** 2
/** Pixels: σ of the picture's smoothing, 7.5′. */
const SMOOTH = 4

/**
 * Your pipeline on every field of the survey: the shear of its millions of
 * galaxies, averaged in pixels of 1.9′, slice by slice.
 *
 * A stand-in, and the only one: three thousand fields of four pictures of 17
 * million pixels would keep this machine busy for days. So the pictures of the
 * survey are not made. Your calibration field was, and was measured, pixel by
 * pixel; every other field is taken to do as well: each slice has as many
 * galaxies to the square arcminute, with shapes as noisy, at the true
 * redshifts of those you put in it, and answers to shear as your method does
 * (as far off as its test allows, which no one knows). What shears them is
 * the sky's own matter (sim/sky/structure.ts), the same that shears the
 * galaxies in any picture you take there.
 *
 * Left out by this: bright stars that hide a per cent or two of the sky,
 * fields worse than others, and what is left of the telescope's own stretch
 * (under 0.001 with a passing model of the star images; its square, 1e-6, is
 * at most a tenth of the signal at 10′).
 */
export const stage: Stage = {
  id: 'survey-shear',
  version: '1',
  name: 'Measure the survey',
  description:
    'Run your whole pipeline, with the settings you proved on the deep field, over every field of the survey: shapes, '
    + 'corrections, colours, slices. The result is a map of how all those galaxies are stretched, and of the matter that does it.',
  requires: ['weak-lensing'],
  inputs: [
    { name: 'survey', label: 'Survey', kind: KIND.SURVEY },
    { name: 'slices', label: 'Recipe: the slices of a deep field', kind: KIND.GALAXY_SLICES, accepts: p => !!p.qa?.passed },
  ],
  params: {},
  outputKinds: [KIND.SHEAR_FIELDS],
  run(inputs, _params, ctx) {
    const v = inputs.survey[0].data as SurveyData, recipe = inputs.slices[0].data as GalaxySlices
    const { galaxies, ...rest } = recipe
    for (const [f, t] of Object.entries(recipe.exposures)) {
      if (!v.filters.includes(f)) throw new Error(`the survey has no ${f}, in which your shapes were measured`)
      if (Math.abs(t / v.exposure - 1) > 0.02) throw new Error(`your deep field had ${t} s in ${f}, the survey ${v.exposure} s: they must be photographed alike`)
    }
    if (v.filters.length < 4) throw new Error('without all four filters the galaxies cannot be sorted by distance')
    if (!ctx.sky.matterShear) throw new Error('this sky has no matter in it')

    // Where the galaxies of each slice really are, which only the sky knows.
    const mid = Math.floor(galaxies.ra.length / 2), ra0 = galaxies.ra[mid], dec0 = galaxies.dec[mid], at = around(ra0, dec0, galaxies.ra, galaxies.dec)
    const real = ctx.sky.galaxies({ ra: ra0 * DEG, dec: dec0 * DEG, radius: (Math.max(...Array.from(at.x, (x, k) => Math.hypot(x, at.y[k]))) + 5) * ARCSEC, magLimit: 25.5, filter: 'i' })
    const rAt = around(ra0, dec0, real.map(g => g.ra / DEG), real.map(g => g.dec / DEG)), find = neighbours(rAt.x, rAt.y, 0.8)
    const dz = 0.05, nz = recipe.slices.map(() => new Float64Array(60)), total = recipe.slices.map(() => 0)
    for (let k = 0; k < galaxies.ra.length; k++) {
      let hit = -1
      find(at.x[k], at.y[k], q => { if (hit < 0 || real[q].imag < real[hit].imag) hit = q })
      if (hit < 0) continue
      const b = galaxies.slice[k]
      nz[b][Math.min(59, Math.floor(real[hit].redshift / dz))] += galaxies.w[k]; total[b] += galaxies.w[k]
    }
    const sky = ctx.sky.matterShear(nz.map((n, b) => ({ dz, n: n.map(q => q / total[b]) })))

    // One error of the method for the whole survey: as large as its test left room for.
    const off = 1 + recipe.m + recipe.mErr * gaussian(ctx.random)
    const size = mapSize(v.across), corner = N / 2 - size / 2, taken = new Set(v.fields)
    const inField = (x: number, y: number) => {
      const place = (i: number) => Math.floor(((i + 0.5 - size / 2) * GRID.pixel) / (FIELD_STEP * DEG) + v.across / 2)
      const i = place(x), j = place(y)
      return i >= 0 && j >= 0 && i < v.across && j < v.across && taken.has(j * v.across + i)
    }
    const covered = Uint8Array.from({ length: size * size }, (_, k) => +inField(k % size, Math.floor(k / size)))
    let galaxiesSeen = 0
    const slices = recipe.slices.map((s, b) => {
      const count = new Uint8Array(size * size), g1 = new Int16Array(size * size), g2 = new Int16Array(size * size)
      const mean = s.density * PIXEL_AREA * FIELD_FILL
      for (let k = 0; k < size * size; k++) {
        if (!covered[k]) continue
        const n = Math.min(255, poisson(ctx.random, mean)), i = (corner + Math.floor(k / size)) * N + corner + (k % size)
        if (!n) continue
        const noise = s.sigma / Math.sqrt(n)
        count[k] = n; galaxiesSeen += n
        g1[k] = Math.round((off * sky[b].g1[i] + noise * gaussian(ctx.random)) / STEP)
        g2[k] = Math.round((off * sky[b].g2[i] + noise * gaussian(ctx.random)) / STEP)
      }
      return { count, g1, g2 }
    })
    const area = surveyArea(v.fields.length)
    const { kappa, noise } = matterMap(slices, recipe.slices.map(s => s.sigma), size)
    const data: ShearFields = { survey: v.survey, area, size, pixel: GRID.pixel, slices, step: STEP, recipe: rest, picture: paint(kappa, covered, size) }
    // The mean of everything: gravity's own, over so large an area, is far below a thousandth.
    let s1 = 0, s2 = 0, w = 0
    slices.forEach(q => { for (let k = 0; k < size * size; k++) { s1 += q.count[k] * q.g1[k]; s2 += q.count[k] * q.g2[k]; w += q.count[k] } })
    const mean = Math.hypot(s1, s2) * STEP / w, meanErr = Math.max(...recipe.slices.map(s => s.sigma)) / Math.sqrt(w)
    let highest = 0, spread = 0, n = 0
    for (let k = 0; k < size * size; k++) if (covered[k]) { highest = Math.max(highest, kappa[k]); spread += kappa[k] ** 2; n++ }
    return {
      outputs: [{ kind: KIND.SHEAR_FIELDS, data }],
      passed: mean < 0.0015 + 4 * meanErr,
      diagnostics: [
        { type: 'value', label: 'Fields', value: v.fields.length },
        { type: 'value', label: 'Square degrees', value: +area.toFixed(0), help: 'The full Moon, from Earth, covers a fifth of one. The whole sky has 41 253.' },
        { type: 'value', label: 'Galaxies', value: `${(galaxiesSeen / 1e6).toFixed(2)} million` },
        { type: 'value', label: 'Mean shear of all', value: `${(100 * mean).toFixed(3)} ± ${(100 * meanErr).toFixed(3)}`, unit: '%', pass: mean < 0.0015 + 4 * meanErr, help: 'Over a large area gravity stretches as much one way as the other. What is left over would be the telescope\'s.' },
        { type: 'value', label: 'Densest place in the map', value: +(highest / noise).toFixed(1), unit: '× its noise' },
        { type: 'value', label: 'Of the map\'s ups and downs, matter', value: Math.round(100 * Math.max(0, 1 - noise ** 2 / (spread / n))), unit: '%', help: 'The rest is noise: galaxies that happen to point the same way.' },
      ],
    }
  },
}

/** Convergence from the shear of all slices together, smoothed (Kaiser & Squires 1993), and the r.m.s. of its noise. */
function matterMap(slices: ShearFields['slices'], sigma: number[], size: number): { kappa: Float32Array, noise: number } {
  const re = new Float64Array(N * N), im = new Float64Array(N * N), weight = new Float64Array(N * N), none = new Float64Array(N * N)
  let sum = 0, filled = 0
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const k = y * size + x, i = y * N + x
    slices.forEach((s, b) => {
      const w = s.count[k] / sigma[b] ** 2
      re[i] -= w * s.g1[k] * STEP; im[i] += w * s.g2[k] * STEP; weight[i] += w
    })
    if (weight[i]) { sum += weight[i]; filled++ }
  }
  const wave = (i: number) => ((i < N / 2 ? i : i - N) * 2 * Math.PI) / N
  const smooth = (a: Float64Array, b: Float64Array, turn: boolean) => {
    fft2(a, b, N)
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y * N + x, lx = wave(x), ly = wave(y), l2 = lx * lx + ly * ly, f = Math.exp((-l2 * SMOOTH ** 2) / 2) / (N * N)
      const c = turn ? (l2 ? (lx * lx - ly * ly) / l2 : 0) : 1, s = turn && l2 ? (2 * lx * ly) / l2 : 0, r = a[i]
      a[i] = f * (r * c + b[i] * s); b[i] = f * (b[i] * c - r * s)
    }
    fft2(a, b, N, true)
  }
  const mean = sum / filled
  smooth(re, im, true); smooth(weight, none, false)
  const kappa = new Float32Array(size * size)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const i = y * N + x; kappa[y * size + x] = re[i] / Math.max(0.3 * mean, weight[i]) }
  // Per component σ² / n in a pixel, averaged over 4π s² pixels; the part of it that looks like matter is half of both components.
  return { kappa, noise: Math.sqrt(1 / mean / (4 * Math.PI * SMOOTH ** 2)) }
}

/** Night blue where there is little matter, through light blue to pale gold where there is most. */
const COLOURS = [[3, 5, 16], [12, 24, 66], [28, 66, 138], [88, 158, 206], [214, 226, 214], [255, 226, 158]]
function paint(kappa: Float32Array, covered: Uint8Array, size: number): ShearFields['picture'] {
  let s = 0, n = 0
  for (let k = 0; k < kappa.length; k++) if (covered[k]) { s += kappa[k] ** 2; n++ }
  const rms = Math.sqrt(s / Math.max(1, n)), times = Math.max(1, Math.floor(900 / size)), side = size * times, rgb = new Uint8Array(3 * side * side)
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    // East to the left, as in every picture of the sky; between pixels, straight lines.
    const u = Math.max(0, Math.min(size - 1.001, size - 1 - (x + 0.5) / times + 0.5)), v = Math.max(0, Math.min(size - 1.001, (y + 0.5) / times - 0.5))
    const i = Math.floor(u), j = Math.floor(v), f = u - i, g = v - j, k = j * size + i, out = 3 * (y * side + x)
    if (!covered[Math.round(v) * size + Math.round(u)]) continue
    const q = (kappa[k] * (1 - f) + kappa[k + 1] * f) * (1 - g) + (kappa[k + size] * (1 - f) + kappa[k + size + 1] * f) * g
    const t = Math.max(0, Math.min(COLOURS.length - 1.001, ((q / rms + 1.7) / 5.7) * (COLOURS.length - 1))), c = Math.floor(t)
    for (let p = 0; p < 3; p++) rgb[out + p] = COLOURS[c][p] + (t - c) * (COLOURS[c + 1][p] - COLOURS[c][p])
  }
  return { width: side, height: side, rgb }
}
