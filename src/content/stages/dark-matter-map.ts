import { ARCSEC, DEG } from '../../sim/astro/constants'
import { angularDistance, criticalSurfaceDensity } from '../../sim/cosmology/distances'
import { haloShape, surfaceDensity } from '../../sim/cosmology/nfw'
import type { Stage } from '../../sim/pipeline/stage'
import { LENS_CLUSTERS } from '../../sim/sky/clusters'
import { around, neighbours } from '../lensing'
import { KIND, fieldNamed, type ColourImage, type MassMap, type PhotometricRedshifts, type ShapeCatalog, type ShearTest } from '../products'

/** Arcsec: a shape and a redshift belong to one galaxy if they lie this close. */
const MATCH = 0.8
/** Map: pixels on a side, and arcminutes across: the camera's field. */
const N = 72, WIDTH = 28
/** Arcmin: the fit goes out to the edge of the field, in this many rings for the plot. */
const OUTER = 14, RINGS = 8
/** σ: enough to weigh a cluster whose place is known; to discover one anywhere in the sky takes five. */
const SURE = 4
/** Pixels on a side of the picture. */
const PICTURE = 1024
/** Contours, in units of the map's noise. */
const LEVELS = [2, 4, 6, 8, 10, 12, 14]

/**
 * What bends the light of the galaxies behind a cluster, mapped and weighed.
 *
 * Map (Kaiser & Squires 1993, ApJ 404, 441): a lump of matter stretches
 * everything round it along circles, so the surface density at a place is
 * the sum over all galaxies of their stretch round it over the distance
 * squared; smoothed with a Gaussian of width s, the kernel becomes
 * [1 − (1 + r²/2s²) exp(−r²/2s²)] / π r². Made with the shapes turned by
 * 45°, which no gravity can do, the same map shows only noise.
 *
 * Mass: the stretch in rings about the cluster, fitted by the dark matter
 * halo of Navarro, Frenk & White (cosmology/nfw.ts), each galaxy with its
 * own redshift. Its reduced shear γ / (1 − κ) is used, as shapes show it.
 *
 * Left out: matter elsewhere on the line of sight (some 1e14 solar masses
 * for one field, Hoekstra 2003), the spread of each photometric redshift,
 * and cluster galaxies taken for ones behind it, which weaken the signal in
 * the middle: hence the inner limit.
 */
export const stage: Stage = {
  id: 'dark-matter-map',
  version: '1',
  name: 'Dark matter map',
  description:
    'Matter bends light. Take the galaxies that lie behind the cluster, see how they are stretched round it, and work out '
    + 'where the matter must be, seen or not, and how much of it there is.',
  requires: ['photometric-redshifts'],
  inputs: [
    { name: 'shapes', label: 'Galaxy shapes', kind: KIND.SHAPE_CATALOG, accepts: p => !!p.qa?.passed, group: fieldNamed },
    { name: 'test', label: 'Their test', kind: KIND.SHEAR_TEST, accepts: p => !!p.qa?.passed, group: fieldNamed },
    { name: 'redshifts', label: 'Redshifts', kind: KIND.PHOTOMETRIC_REDSHIFTS, accepts: p => !!p.qa?.passed && !!(p.data as PhotometricRedshifts).ra, group: fieldNamed },
    { name: 'picture', label: 'Colour picture to draw it on (not needed)', kind: KIND.COLOUR_IMAGE, min: 0, max: 1, group: fieldNamed },
  ],
  params: {
    behind: { type: 'number', label: 'Behind the cluster by', default: 0.1, min: 0, max: 1, step: 0.05, unit: 'redshift',
      help: 'Galaxies in or before the cluster are not bent and only dilute the signal. Only those count that are farther than this with a probability of five in six.' },
    smooth: { type: 'number', label: 'Smoothing of the map (σ)', default: 1.5, min: 0.5, max: 4, step: 0.25, unit: '′',
      help: 'Each point of the map averages the galaxies within about this distance. Less shows finer things, and more noise.' },
    inner: { type: 'number', label: 'Weigh from', default: 2, min: 0.5, max: 6, step: 0.5, unit: '′ from the middle',
      help: 'Close in, the cluster\'s own galaxies hide those behind it.' },
  },
  outputKinds: [KIND.MASS_MAP],
  run(inputs, params) {
    const s = inputs.shapes[0].data as ShapeCatalog, test = inputs.test[0].data as ShearTest, z = inputs.redshifts[0].data as PhotometricRedshifts
    if (test.shapes !== inputs.shapes[0].id) throw new Error('that test was made with other shapes: test these')
    const near = LENS_CLUSTERS.map(c => ({ c, at: around(s.ra0, s.dec0, [c.ra], [c.dec]) })).find(q => Math.hypot(q.at.x[0], q.at.y[0]) < 6 * 60)
    if (!near) throw new Error('there is no known cluster in the middle of this field')
    const cluster = near.c, zl = cluster.redshift, x0 = near.at.x[0] / 60, y0 = near.at.y[0] / 60 // arcmin
    const smooth = params.smooth as number, inner = params.inner as number

    // The galaxies behind it: places in arcmin from the field's centre, and how strongly the cluster bends light from there.
    const at = around(s.ra0, s.dec0, s.ra, s.dec), zAt = around(s.ra0, s.dec0, z.ra!, z.dec!), find = neighbours(zAt.x, zAt.y, MATCH)
    const g: { x: number, y: number, e1: number, e2: number, w: number, strength: number }[] = []
    const critical = new Map<number, number>()
    let matched = 0, sw = 0, swr = 0
    for (let k = 0; k < at.x.length; k++) {
      let hit = -1, best = Infinity
      find(at.x[k], at.y[k], (q, d) => { if (d < best) { best = d; hit = q } })
      if (hit < 0) continue
      matched++
      // Not the best redshift alone: many of the cluster's own spirals look like galaxies at 0.45, but could as well be here.
      if (z.low[hit] < zl + (params.behind as number)) continue
      const zs = +z.redshift[hit].toFixed(2)
      if (zs <= zl) continue
      let strength = critical.get(zs)
      if (strength === undefined) { strength = 1 / criticalSurfaceDensity(zl, zs); critical.set(zs, strength) }
      g.push({ x: at.x[k] / 60, y: at.y[k] / 60, e1: s.e1[k], e2: s.e2[k], w: s.w[k], strength })
      sw += s.w[k]; swr += s.w[k] * s.r[k]
    }
    if (g.length < 100) throw new Error(`only ${g.length} galaxies lie behind the cluster: too few`)
    const scale = 1 / ((swr / sw + s.selection) * (1 + test.m))
    let square = 0
    for (const q of g) { q.e1 *= scale; q.e2 *= scale; square += q.w * (q.e1 ** 2 + q.e2 ** 2) }
    const noise2 = square / sw / 2 // variance of one component

    // The stretch along the circle round a place, and at 45° to it.
    const round = (q: typeof g[number], x: number, y: number): [number, number, number] => {
      const dx = q.x - x, dy = q.y - y, r2 = Math.max(1e-9, dx * dx + dy * dy), c = (dy * dy - dx * dx) / r2, d = (2 * dx * dy) / r2
      return [-(q.e1 * c + q.e2 * d), q.e1 * d - q.e2 * c, r2]
    }

    // The map, east to the left as on the sky.
    const kappa = new Float32Array(N * N), turned = new Float32Array(N * N), per = WIDTH / N, density = sw / s.area
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x = -(i - (N - 1) / 2) * per, y = (j - (N - 1) / 2) * per
      let a = 0, b = 0
      for (const q of g) {
        const [t, u, r2] = round(q, x, y), v = r2 / (2 * smooth * smooth)
        // [1 − (1 + v) e^(−v)] / r², which is v²/2 / r² for small v.
        const kernel = q.w * (v < 0.01 ? (v * v) / 2 : 1 - (1 + v) * Math.exp(-v)) / r2
        a += kernel * t; b += kernel * u
      }
      kappa[j * N + i] = a / (Math.PI * density); turned[j * N + i] = b / (Math.PI * density)
    }
    const noise = Math.sqrt(turned.reduce((sum, v) => sum + v * v, 0) / turned.length)
    let peak = 0
    for (let k = 0; k < kappa.length; k++) if (kappa[k] > kappa[peak]) peak = k
    const px = -((peak % N) - (N - 1) / 2) * per, py = (Math.floor(peak / N) - (N - 1) / 2) * per, off = Math.hypot(px - x0, py - y0)

    // The rings.
    const edge = Array.from({ length: RINGS + 1 }, (_, k) => inner * (OUTER / inner) ** (k / RINGS))
    const rings = edge.slice(1).map((to, k) => ({ from: edge[k], to, w: 0, w2: 0, r: 0, t: 0, x: 0 }))
    const used: { theta: number, t: number, w: number, strength: number, ring: typeof rings[number] }[] = []
    for (const q of g) {
      const [t, u, r2] = round(q, x0, y0), theta = Math.sqrt(r2), ring = rings.find(b => theta >= b.from && theta < b.to)
      if (!ring) continue
      ring.w += q.w; ring.w2 += q.w ** 2; ring.r += q.w * theta; ring.t += q.w * t; ring.x += q.w * u
      used.push({ theta, t, w: q.w, strength: q.strength, ring })
    }
    const full = rings.filter(b => b.w > 0).map(b => ({ b, r: b.r / b.w, t: b.t / b.w, x: b.x / b.w, e: Math.sqrt(noise2 * b.w2) / b.w }))

    // The halo: χ² over a grid of mass and concentration, both evenly in their logarithms.
    const dl = angularDistance(0, zl)
    const model = (m200: number, c200: number): number[] => {
      const { rs, rhos } = haloShape({ m200: m200 * 1e14, c200, z: zl }), sum = new Map(rings.map(b => [b, 0]))
      for (const q of used) {
        const { at: here, mean } = surfaceDensity((q.theta * 60 * ARCSEC * dl) / rs), k = rhos * rs * q.strength
        sum.set(q.ring, sum.get(q.ring)! + (q.w * k * (mean - here)) / Math.max(0.1, 1 - k * here))
      }
      return full.map(f => sum.get(f.b)! / f.b.w)
    }
    const chi2 = (of: number[]) => full.reduce((sum, f, k) => sum + ((f.t - of[k]) / f.e) ** 2, 0)
    const masses = Array.from({ length: 41 }, (_, k) => 0.8 * 100 ** (k / 40)), cs = Array.from({ length: 13 }, (_, k) => 1.5 * 8 ** (k / 12))
    const grid = masses.map(m => cs.map(c => chi2(model(m, c))))
    const least = Math.min(...grid.flat())
    const chance = grid.map(row => row.reduce((sum, v) => sum + Math.exp(-0.5 * (v - least)), 0)), total = chance.reduce((a, b) => a + b, 0)
    const quantile = (p: number) => {
      let sum = 0
      for (let k = 0; k < chance.length; k++) {
        const next = sum + chance[k] / total
        if (next >= p) return masses[k] * 100 ** (((p - sum) / (next - sum) - 0.5) / 40)
        sum = next
      }
      return masses[masses.length - 1]
    }
    const m200 = quantile(0.5), low = quantile(0.16), high = quantile(0.84)
    const c200 = Math.exp(cs.reduce((sum, c, j) => sum + Math.log(c) * grid.reduce((q, row) => q + Math.exp(-0.5 * (row[j] - least)), 0), 0) / total)
    const none = full.reduce((sum, f) => sum + (f.t / f.e) ** 2, 0), cross = full.reduce((sum, f) => sum + (f.x / f.e) ** 2, 0) / full.length
    const sigma = Math.sqrt(Math.max(0, none - least)), best = model(m200, c200)
    const passed = sigma > SURE && cross < 2.5
    const data: MassMap = {
      field: s.field, cluster: cluster.name, redshift: zl, ra: s.ra0, dec: s.dec0, n: N, width: WIDTH, kappa, noise,
      m200, m200Low: low, m200High: high, c200,
      picture: draw(kappa, noise, inputs.picture?.[0]?.data as ColourImage | undefined, s),
    }
    const off3 = (v: number) => +v.toFixed(4)
    return {
      outputs: [{ kind: KIND.MASS_MAP, data }],
      passed,
      diagnostics: [
        { type: 'value', label: 'Galaxies with shape and redshift', value: matched },
        { type: 'value', label: 'Of them behind the cluster', value: g.length },
        { type: 'value', label: 'How sure it is there', value: +sigma.toFixed(1), unit: 'σ', pass: sigma > SURE,
          help: `Under ${SURE} it could be chance. More galaxies give more: fainter ones among the redshifts, or more exposures. Heavier and nearer clusters do too.` },
        { type: 'value', label: 'The same turned by 45° (χ² per ring)', value: +cross.toFixed(2), pass: cross < 2.5, help: 'Gravity cannot make this pattern, so it must be noise alone: about 1.' },
        { type: 'value', label: 'Mass (M200)', value: `${m200.toFixed(1)}, between ${low.toFixed(1)} and ${high.toFixed(1)}`, unit: '10¹⁴ Suns',
          help: 'Inside the radius where it is 200 times denser than the universe. The range holds the truth two times in three.' },
        { type: 'value', label: 'Published', value: `${cluster.m200.toFixed(1)} ± ${cluster.error.toFixed(1)}`, unit: '10¹⁴ Suns', help: `${cluster.source}, by the same method from Earth.` },
        { type: 'value', label: 'Densest place from the brightest galaxy', value: +off.toFixed(1), unit: '′' },
        { type: 'curve', label: 'Stretch along the circle', x: full.map(f => +f.r.toFixed(2)), y: full.map(f => off3(f.t)), pointsOnly: true, logX: true,
          xLabel: 'arcminutes from the cluster', yLabel: 'shear', fit: { x: full.map(f => +f.r.toFixed(2)), y: best.map(off3) }, fitLabel: 'dark matter halo of that mass' },
        { type: 'curve', label: 'Turned by 45°: should be nothing', x: full.map(f => +f.r.toFixed(2)), y: full.map(f => off3(f.x)), pointsOnly: true, logX: true,
          xLabel: 'arcminutes from the cluster', yLabel: 'shear', fit: { x: full.map(f => +f.r.toFixed(2)), y: full.map(() => 0) }, fitLabel: 'nothing' },
      ],
    }
  },
}

/** The map as blue light and contour lines over the field's picture, the way such maps are shown (e.g. the Bullet Cluster, Clowe et al. 2006). */
function draw(kappa: Float32Array, noise: number, photo: ColourImage | undefined, s: ShapeCatalog): MassMap['picture'] {
  const rgb = new Uint8Array(3 * PICTURE * PICTURE), per = WIDTH / PICTURE // arcmin
  const value = (i: number, j: number) => {
    const x = Math.max(0, Math.min(N - 1.001, ((i + 0.5) * N) / PICTURE - 0.5)), y = Math.max(0, Math.min(N - 1.001, ((j + 0.5) * N) / PICTURE - 0.5))
    const a = Math.floor(x), b = Math.floor(y), u = x - a, w = y - b, k = b * N + a
    return ((1 - w) * ((1 - u) * kappa[k] + u * kappa[k + 1]) + w * ((1 - u) * kappa[k + N] + u * kappa[k + N + 1])) / noise
  }
  const rows = [new Float32Array(PICTURE + 1), new Float32Array(PICTURE + 1)]
  const fill = (row: Float32Array, j: number) => { for (let i = 0; i <= PICTURE; i++) row[i] = value(i, j) }
  // The photograph's centre, seen from the map's.
  const shift = photo ? { x: (photo.ra - s.ra0) * DEG * Math.cos(s.dec0 * DEG) / ARCSEC / 60, y: (photo.dec - s.dec0) * 60 } : { x: 0, y: 0 }
  const block = photo ? Math.max(1, Math.round((per * 60) / photo.pixelScale)) : 1
  fill(rows[1], 0)
  for (let j = 0; j < PICTURE; j++) {
    rows.reverse(); fill(rows[1], j + 1)
    for (let i = 0; i < PICTURE; i++) {
      const k = 3 * (j * PICTURE + i), v = rows[0][i], c = [0, 0, 0]
      if (photo) {
        const x = -(i - (PICTURE - 1) / 2) * per, y = (j - (PICTURE - 1) / 2) * per
        const u = Math.round((photo.width - 1) / 2 - ((x - shift.x) * 60) / photo.pixelScale - (block - 1) / 2), w = Math.round((photo.height - 1) / 2 + ((y - shift.y) * 60) / photo.pixelScale - (block - 1) / 2)
        if (u >= 0 && w >= 0 && u + block <= photo.width && w + block <= photo.height) {
          for (let q = 0; q < block; q++) for (let p = 0; p < block; p++) for (let b = 0; b < 3; b++) c[b] += photo.rgb[3 * ((w + q) * photo.width + u + p) + b] / block ** 2
        }
      }
      const glow = Math.max(0, Math.min(1, (v - 1) / 9))
      const line = LEVELS.some(l => (v >= l) !== (rows[0][i + 1] >= l) || (v >= l) !== (rows[1][i] >= l))
      const tint = [40, 70, 255]
      for (let b = 0; b < 3; b++) {
        const lit = 255 - ((255 - c[b]) * (255 - 0.6 * glow * tint[b])) / 255 // light added, never past white
        rgb[k + b] = Math.round(line ? 0.35 * lit + 0.65 * [150, 190, 255][b] : lit)
      }
    }
  }
  return { width: PICTURE, height: PICTURE, rgb }
}
