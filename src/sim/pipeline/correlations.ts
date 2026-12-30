import { fft2 } from '../cosmology/fft'
import { cholesky } from './sampler'
import { pairsOf, spectrumAt, type BesselTable, type Separations } from '../cosmology/shear'

/**
 * How alike the shears of galaxies are, by how far apart they lie: the
 * two-point functions ξ+ and ξ− of cosmic shear, from maps of the shear.
 *
 * For every two pixels a separation Δ apart, at the angle φ:
 *   ξ+ = ⟨γ* γ′⟩,  ξ− = Re ⟨γ γ′ exp(−4iφ)⟩,
 * each pixel counting by its galaxies (Schneider, van Waerbeke, Kilbinger &
 * Mellier 2002, A&A 396, 1). The sums over all pixels are correlations, which
 * Fourier transforms give at once, whatever the shape of the area: what is
 * empty weighs nothing. The usual tree codes count the same pairs one by one.
 */
export interface ShearPixels {
  /** Galaxies in each pixel. */
  count: ArrayLike<number>
  /** Their mean shear, position angle from +y (north) to +x (east). */
  g1: ArrayLike<number>
  g2: ArrayLike<number>
}

export interface PairCounts {
  /** Mean separation, rad. */
  theta: number[]
  separations: Separations[]
  /** [pair of slices][separation]; pairs in the order of pairsOf. */
  plus: number[][]
  minus: number[][]
  /** Pairs of galaxies, each counted from both ends. */
  pairs: number[][]
}

/**
 * `size`: pixels on a side of the maps; `pixel`: rad; `edges`: of the
 * separation bins, rad. `grid`: the side of the transforms, a power of two,
 * at least `size` and the largest separation together, since they repeat.
 */
export function correlateMaps(maps: ShearPixels[], size: number, pixel: number, edges: number[], grid: number): PairCounts {
  const far = Math.ceil(edges[edges.length - 1] / pixel)
  if (size + far > grid) throw new Error('separations too large for the grid')
  const M = grid * grid, bins = edges.length - 1
  // Which separations belong to which bin.
  const lags: { at: number, bin: number, cos4: number, sin4: number }[] = [], radii = Array.from({ length: bins }, () => new Map<number, number>())
  for (let y = -far; y <= far; y++) for (let x = -far; x <= far; x++) {
    const r = Math.hypot(x, y) * pixel, bin = edges.findIndex((e, k) => k < bins && r >= e && r < edges[k + 1])
    if (bin < 0) continue
    const c = (x * x - y * y) / (x * x + y * y), s = (2 * x * y) / (x * x + y * y) // cos 2φ, sin 2φ
    lags.push({ at: ((y + grid) % grid) * grid + ((x + grid) % grid), bin, cos4: c * c - s * s, sin4: 2 * c * s })
    radii[bin].set(x * x + y * y, (radii[bin].get(x * x + y * y) ?? 0) + 1)
  }
  // Transforms of count × shear, with angles from x to y (which turns the sign of g1), and of the counts.
  const spread = (f: (i: number) => [number, number]) => {
    const re = new Float64Array(M), im = new Float64Array(M)
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const i = y * grid + x; [re[i], im[i]] = f(y * size + x) }
    fft2(re, im, grid)
    return { re, im }
  }
  const shear = maps.map(m => spread(i => [-m.count[i] * m.g1[i], m.count[i] * m.g2[i]]))
  const count = maps.map(m => spread(i => [m.count[i], 0]))
  const opposite = Int32Array.from({ length: M }, (_, i) => ((grid - Math.floor(i / grid)) % grid) * grid + ((grid - (i % grid)) % grid))
  const plus: number[][] = [], minus: number[][] = [], pairs: number[][] = []
  const re = new Float64Array(M), im = new Float64Array(M)
  for (const [i, j] of pairsOf(maps.length)) {
    const A = shear[i], B = shear[j], P = new Array(bins).fill(0), Q = new Array(bins).fill(0), W = new Array(bins).fill(0)
    // How many pairs.
    const C = count[i], D = count[j]
    for (let k = 0; k < M; k++) { re[k] = C.re[k] * D.re[k] + C.im[k] * D.im[k]; im[k] = C.re[k] * D.im[k] - C.im[k] * D.re[k] }
    fft2(re, im, grid, true)
    for (const q of lags) W[q.bin] += re[q.at] / M
    for (let k = 0; k < M; k++) { re[k] = A.re[k] * B.re[k] + A.im[k] * B.im[k]; im[k] = A.re[k] * B.im[k] - A.im[k] * B.re[k] }
    fft2(re, im, grid, true)
    for (const q of lags) P[q.bin] += re[q.at] / M
    for (let k = 0; k < M; k++) {
      const o = opposite[k]
      re[k] = A.re[o] * B.re[k] - A.im[o] * B.im[k]; im[k] = A.re[o] * B.im[k] + A.im[o] * B.re[k]
    }
    fft2(re, im, grid, true)
    for (const q of lags) Q[q.bin] += (re[q.at] * q.cos4 + im[q.at] * q.sin4) / M
    plus.push(P.map((v, b) => v / W[b])); minus.push(Q.map((v, b) => v / W[b])); pairs.push(W)
  }
  // Separations: at most 40 a bin, each standing for its neighbours.
  const separations = radii.map(m => {
    const all = [...m].sort((a, b) => a[0] - b[0]), step = Math.ceil(all.length / 40), r: number[] = [], w: number[] = []
    for (let k = 0; k < all.length; k += step) {
      const some = all.slice(k, k + step), n = some.reduce((s, q) => s + q[1], 0)
      w.push(n); r.push((pixel * some.reduce((s, q) => s + q[1] * Math.sqrt(q[0]), 0)) / n)
    }
    return { r, w }
  })
  const theta = separations.map(({ r, w }) => r.reduce((s, v, k) => s + v * w[k], 0) / w.reduce((s, v) => s + v, 0))
  return { theta, separations, plus, minus, pairs }
}

/** What the errors of the correlations follow from. */
export interface Noise {
  /** sr covered. */
  area: number
  /** Galaxies per sr, and the scatter of one's shear per component, by slice. */
  density: number[]
  sigma: number[]
  /** As from correlateMaps. */
  pairs: number[][]
}

/**
 * Covariance of all correlations, in the order: ξ+ of every pair of slices
 * (each at all separations), then ξ−. For waves with random phases
 * (Joachimi, Schneider & Eifler 2008, A&A 477, 43):
 *   Cov = 1/(2πA) ∫ ℓ dℓ J J′ [C_ik C_jl + C_il C_jk], C with its noise σ² / n,
 * the part that is only noise from the pairs that were counted.
 *
 * Left out: that collapsed lumps make the phases less random, and waves larger
 * than the survey. For 120 made-up surveys of 766 square degrees χ² came out as
 * 131.5 for 130 numbers, scattering by 16.4 where 16.1 is right.
 */
export function shearCovariance(spectra: Float64Array[], t: BesselTable, beam: (l: number) => number, noise: Noise): Float64Array[] {
  const S = noise.density.length, pairs = pairsOf(S), T = t.j0.length, half = pairs.length * T, size = 2 * half
  const index = new Map(pairs.flatMap(([i, j], k) => [[i * S + j, k], [j * S + i, k]]))
  const N = noise.sigma.map((s, b) => (s * s) / noise.density[b])
  const window = t.l.map(beam)
  // ℓ dℓ (…) for every pair of spectra, taken at the table's ℓ.
  const C = spectra.map(c => t.l.map((l, k) => spectrumAt(c, l) * window[k]))
  const cov = Array.from({ length: size }, () => new Float64Array(size))
  const J = [...t.j0, ...t.j4]
  const V = new Float64Array(t.l.length), F = new Float64Array(t.l.length)
  pairs.forEach(([i, j], p) => {
    for (let q = p; q < pairs.length; q++) {
      const [k, l] = pairs[q], ik = C[index.get(i * S + k)!], jl = C[index.get(j * S + l)!], il = C[index.get(i * S + l)!], jk = C[index.get(j * S + k)!]
      const nik = i === k ? N[i] : 0, njl = j === l ? N[j] : 0, nil = i === l ? N[i] : 0, njk = j === k ? N[j] : 0
      for (let e = 0; e < V.length; e++) {
        V[e] = ((t.l[e] * t.step) / (2 * Math.PI * noise.area)) * (ik[e] * jl[e] + il[e] * jk[e] + ik[e] * njl + nik * jl[e] + il[e] * njk + nil * jk[e])
      }
      for (let a = 0; a < 2 * T; a++) {
        const ja = J[a], ra = (a < T ? 0 : half) + p * T + (a % T)
        for (let e = 0; e < V.length; e++) F[e] = V[e] * ja[e]
        for (let b = 0; b < 2 * T; b++) {
          const jb = J[b], rb = (b < T ? 0 : half) + q * T + (b % T)
          let s = 0
          for (let e = 0; e < F.length; e++) s += F[e] * jb[e]
          cov[ra][rb] = s; cov[rb][ra] = s
        }
      }
    }
    for (let a = 0; a < T; a++) {
      const v = ((i === j ? 4 : 2) * noise.sigma[i] ** 2 * noise.sigma[j] ** 2) / noise.pairs[p][a]
      cov[p * T + a][p * T + a] += v; cov[half + p * T + a][half + p * T + a] += v
    }
  })
  return cov
}

/**
 * What gravity can make of a shear map, E, and what it cannot, B: the
 * COSEBIs of Schneider, Eifler & Krause (2010, A&A 520, A116), polynomial
 * filters T± of ξ± between two separations,
 *   E, B = ½ ∫ θ dθ [T+ ξ+ ± T− ξ−],
 * made so that they part the two exactly, whatever the shape of the area.
 * (Transforming the map itself does not: at its edges E passes for B.)
 * For a map whose pixels weigh by the inverse of the variance of their shear
 * per component. Returned in units of their noise, each after what it has in
 * common with those before it is taken out: of noise alone, normal deviates.
 */
export function gravityModes(map: ShearPixels, size: number, pixel: number, from: number, to: number, count: number, grid: number): { e: number[], b: number[] } {
  // Rings a pixel wide.
  const n = Math.floor((to - from) / pixel), c = correlateMaps([map], size, pixel, Array.from({ length: n + 1 }, (_, k) => from + k * pixel), grid)
  const { plus, minus } = cosebiWeights(c.theta, from, to, count), noise = c.pairs[0].map(w => 4 / w)
  const raw = (sign: number) => plus.map((t, m) => t.reduce((s, v, k) => s + v * c.plus[0][k] + sign * minus[m][k] * c.minus[0][k], 0))
  const L = cholesky(plus.map((t, m) => plus.map((u, q) => t.reduce((s, v, k) => s + noise[k] * (v * u[k] + minus[m][k] * minus[q][k]), 0))))!
  const clean = (v: number[]) => { const y: number[] = []; v.forEach((x, i) => y.push((x - y.reduce((s, q, k) => s + L[i][k] * q, 0)) / L[i][i])); return y }
  return { e: clean(raw(1)), b: clean(raw(-1)) }
}

/**
 * By what to multiply ξ± measured at separations `at` so that the sums are the
 * integrals ½ ∫ θ dθ T± ξ± from `from` to `to`, [filter][separation], with ξ±
 * a straight line between one separation and the next.
 *
 * T+: polynomials, each orthogonal to those before it and to θ and θ³ (the
 * conditions for E and B to part). T− from it:
 *   T−(θ) = T+(θ) + 4/θ² ∫ dθ′ θ′ T+(θ′) (1 − 3 θ′² / θ²), up to θ.
 */
export function cosebiWeights(at: number[], from: number, to: number, count: number): { plus: number[][], minus: number[][] } {
  const N = 4000, step = (1 - from / to) / N, t = Array.from({ length: N }, (_, k) => from / to + (k + 0.5) * step), basis: number[][] = []
  for (const power of [1, 3, 0, 2, ...Array.from({ length: count }, (_, k) => k + 4)].slice(0, count + 2)) {
    let v = t.map(x => x ** power)
    for (let twice = 0; twice < 2; twice++) for (const b of basis) { const d = v.reduce((s, x, k) => s + x * b[k], 0); v = v.map((x, k) => x - d * b[k]) }
    const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0))
    basis.push(v.map(x => x / norm))
  }
  const plus: number[][] = [], minus: number[][] = []
  for (const p of basis.slice(2)) {
    const P = at.map(() => 0), M = at.map(() => 0)
    let a = 0, b = 0, i = 0
    for (let k = 0; k < N; k++) {
      const x = t[k], da = x * p[k] * step, db = x * x * da
      const q = p[k] + (4 * (a + da / 2)) / x ** 2 - (12 * (b + db / 2)) / x ** 4
      a += da; b += db
      while (i < at.length - 2 && x * to > at[i + 1]) i++
      const f = (x * to - at[i]) / (at[i + 1] - at[i]), w = (x * step) / 2
      P[i] += w * p[k] * (1 - f); P[i + 1] += w * p[k] * f
      M[i] += w * q * (1 - f); M[i + 1] += w * q * f
    }
    plus.push(P); minus.push(M)
  }
  return { plus, minus }
}
