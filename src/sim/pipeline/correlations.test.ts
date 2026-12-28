import { describe, it, expect } from 'vitest'
import { gaussian, seedRandom } from '../random'
import { correlateMaps, cosebiWeights, gravityModes, type ShearPixels } from './correlations'
import { chance, chiSquare, cholesky, moments, sample } from './sampler'

const PIXEL = 0.001

describe('shear correlations', () => {
  it('are what counting every pair by hand gives', () => {
    const n = 12, rng = seedRandom('pairs')
    const map = (): ShearPixels => ({
      count: Array.from({ length: n * n }, () => Math.floor(3 * rng())), g1: Array.from({ length: n * n }, () => gaussian(rng)), g2: Array.from({ length: n * n }, () => gaussian(rng)),
    })
    const maps = [map(), map()], edges = [0.5, 2.5, 5.2].map(v => v * PIXEL), c = correlateMaps(maps, n, PIXEL, edges, 32)
    ;[[0, 0], [0, 1], [1, 1]].forEach(([i, j], p) => [0, 1].forEach(b => {
      let plus = 0, minus = 0, w = 0
      for (let a = 0; a < n * n; a++) for (let q = 0; q < n * n; q++) {
        const dx = (q % n) - (a % n), dy = Math.floor(q / n) - Math.floor(a / n), r = Math.hypot(dx, dy) * PIXEL
        if (r < edges[b] || r >= edges[b + 1]) continue
        // Tangential and cross parts about the line that joins the two; the line's position angle from north to east.
        const pa = Math.atan2(dx, dy), t = (m: ShearPixels, k: number) => [-(m.g1[k] * Math.cos(2 * pa) + m.g2[k] * Math.sin(2 * pa)), m.g1[k] * Math.sin(2 * pa) - m.g2[k] * Math.cos(2 * pa)]
        const [t1, x1] = t(maps[i], a), [t2, x2] = t(maps[j], q), n12 = maps[i].count[a] * maps[j].count[q]
        plus += n12 * (t1 * t2 + x1 * x2); minus += n12 * (t1 * t2 - x1 * x2); w += n12
      }
      expect(c.pairs[p][b]).toBeCloseTo(w, 6)
      expect(c.plus[p][b]).toBeCloseTo(plus / w, 9)
      expect(c.minus[p][b]).toBeCloseTo(minus / w, 9)
    }))
  })

  /** Shear of round lumps, as gravity makes it: tangential, κ̄ − κ of a Gaussian lump; turned by 45° if asked. */
  const lumps = (n: number, turned: boolean): ShearPixels => {
    const rng = seedRandom('lumps'), g1 = new Float64Array(n * n), g2 = new Float64Array(n * n), s = 3
    for (let l = 0; l < 150; l++) {
      const x0 = n * (1.4 * rng() - 0.2), y0 = n * (1.4 * rng() - 0.2), sign = rng() < 0.5 ? -0.1 : 0.1
      for (let k = 0; k < n * n; k++) {
        const x = (k % n) - x0, y = Math.floor(k / n) - y0, u = (x * x + y * y) / (2 * s * s)
        if (u < 1e-9) continue
        const t = sign * ((1 - Math.exp(-u)) / u - Math.exp(-u)), c = (y * y - x * x) / (x * x + y * y), q = (2 * x * y) / (x * x + y * y)
        g1[k] -= turned ? -t * q : t * c; g2[k] -= turned ? t * c : t * q
      }
    }
    return { count: new Float64Array(n * n).fill(400), g1, g2 }
  }
  it('tell what gravity can do from what it cannot', () => {
    const n = 100, square = (v: number[]) => v.reduce((s, x) => s + x * x, 0)
    const right = gravityModes(lumps(n, false), n, PIXEL, 3 * PIXEL, 50 * PIXEL, 5, 256), wrong = gravityModes(lumps(n, true), n, PIXEL, 3 * PIXEL, 50 * PIXEL, 5, 256)
    expect(square(right.e)).toBeGreaterThan(100 * square(right.b))
    expect(square(wrong.b)).toBeGreaterThan(100 * square(wrong.e))
  }, 60_000)
  it('filter out a shear that is the same everywhere', () => {
    const at = Array.from({ length: 60 }, (_, k) => 5 + 2 * k), { plus } = cosebiWeights(at, 5, 120, 5)
    // ξ+ constant, or growing as θ²: neither says anything of E or B within these distances.
    for (const p of plus) {
      const size = Math.sqrt(p.reduce((s, v) => s + v * v, 0) * at.length)
      expect(Math.abs(p.reduce((s, v) => s + v, 0)) / size).toBeLessThan(1e-9)
      expect(Math.abs(p.reduce((s, v, k) => s + (v * at[k] ** 2) / 120 ** 2, 0)) / size).toBeLessThan(2e-3)
    }
  })
})

describe('the walk among universes', () => {
  it('finds a Gaussian\'s middle, width and slant', () => {
    const C = [[0.04, 0.03], [0.03, 0.09]], L = cholesky(C)!
    expect(chiSquare(L, [0.2, 0.3])).toBeCloseTo((0.09 * 0.04 - 2 * 0.03 * 0.06 + 0.04 * 0.09) / (0.04 * 0.09 - 0.03 ** 2), 9)
    const c = sample(p => -0.5 * chiSquare(L, [p[0] - 1, p[1] + 2]), [0, 0], [0.5, 0.5], seedRandom('walk'), 20000), { mean, cov } = moments(c.samples)
    expect(mean[0]).toBeCloseTo(1, 1); expect(mean[1]).toBeCloseTo(-2, 1)
    expect(cov[0][0] / 0.04).toBeCloseTo(1, 0); expect(cov[0][1] / 0.03).toBeCloseTo(1, 0); expect(cov[1][1] / 0.09).toBeCloseTo(1, 0)
    expect(c.accepted).toBeGreaterThan(0.1); expect(c.accepted).toBeLessThan(0.5)
    expect(Math.max(...c.r)).toBeLessThan(1.05)
  })
  it('knows the chance of a χ² (tables: 5 % at 18.31 for 10 and 124.3 for 100)', () => {
    expect(chance(18.31, 10)).toBeCloseTo(0.05, 2); expect(chance(124.34, 100)).toBeCloseTo(0.05, 2); expect(chance(99.33, 100)).toBeCloseTo(0.5, 2)
    expect(cholesky([[1, 2], [2, 1]])).toBeNull()
  })
})
