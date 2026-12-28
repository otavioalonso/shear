import { describe, it, expect } from 'vitest'
import { DEG } from '../astro/constants'
import { fft2 } from '../cosmology/fft'
import { shearSpectra, spectrumAt } from '../cosmology/shear'
import { GRID, fromPlane, northOnPlane } from './patch'
import { hiddenUniverse, matterLens, pixelWindow, shearMaps } from './structure'

const N = GRID.n, DZ = 0.05
const around = (m: number, s: number) => {
  const n = Array.from({ length: 50 }, (_, k) => Math.exp(-0.5 * (((k + 0.5) * DZ - m) / s) ** 2)), t = n.reduce((a, b) => a + b)
  return n.map(v => v / t)
}

describe('the hidden universe', () => {
  it('is another for every seed, and always the same for one', () => {
    const a = hiddenUniverse('a'), b = hiddenUniverse('b')
    expect(hiddenUniverse('a')).toEqual(a)
    expect(a.omegaM).not.toBe(b.omegaM)
    for (const u of [a, b]) { expect(u.sigma8 * Math.sqrt(u.omegaM / 0.3)).toBeCloseTo(u.s8, 12); expect(u.omegaM).toBeGreaterThan(0.2); expect(u.w0 + u.wa).toBeLessThan(0) }
  })

  it('shears what is behind it with the power that its cosmology asks for, and never against gravity', () => {
    const u = { ...hiddenUniverse('power'), alignment: 0.5 }, n = [around(0.4, 0.1), around(1, 0.15)]
    const maps = shearMaps('power', n.map(q => ({ dz: DZ, n: q })), u), C = shearSpectra(u, { dz: DZ, n }, u.alignment)
    const waves = maps.map(m => { const re = Float64Array.from(m.g1, v => -v), im = Float64Array.from(m.g2); fft2(re, im, N); return { re, im } })
    const E = [0, 0, 0], B = [0, 0], want = [0, 0, 0]
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const lx = ((x < N / 2 ? x : x - N) * 2 * Math.PI) / GRID.side, ly = ((y < N / 2 ? y : y - N) * 2 * Math.PI) / GRID.side, l = Math.hypot(lx, ly)
      if (l < 300 || l > 2000) continue
      const i = y * N + x, c = (lx * lx - ly * ly) / l / l, s = (2 * lx * ly) / l / l, w = pixelWindow(l)
      const e = waves.map(f => [f.re[i] * c + f.im[i] * s, f.im[i] * c - f.re[i] * s])
      ;[[0, 0], [0, 1], [1, 1]].forEach(([a, b], k) => { E[k] += e[a][0] * e[b][0] + e[a][1] * e[b][1]; want[k] += spectrumAt(C[k], l) * w })
      // The transform of a real E alone is its own mirror image; what is not, is B.
      const j = ((N - y) % N) * N + ((N - x) % N)
      waves.forEach((f, q) => { const o = [f.re[j] * c + f.im[j] * s, f.im[j] * c - f.re[j] * s]; B[q] += ((e[q][0] - o[0]) ** 2 + (e[q][1] + o[1]) ** 2) / 4 })
    }
    // 100 000 waves; rare high peaks add their own scatter.
    E.forEach((v, k) => expect((v * GRID.side ** 2) / N ** 4 / want[k]).toBeCloseTo(1, 1))
    B.forEach((v, q) => expect(v / E[2 * q]).toBeLessThan(1e-6))
  }, 60_000)

  it('bends single galaxies in the patch as the maps say, more the farther they are, and none outside', () => {
    const seed = 'one', x = 30.5 * GRID.pixel, y = -40.5 * GRID.pixel, u = fromPlane(x, y), z = 1
    const got = matterLens(seed, u, z)!
    const k = Math.round(z / 0.02), n = Array.from({ length: k + 1 }, (_, q) => +(q === k))
    const m = shearMaps(seed, [{ dz: 0.02, n }], { ...hiddenUniverse(seed), alignment: 0 })[0], i = (N / 2 - 41) * N + N / 2 + 30
    expect(got.kappa).toBeCloseTo(m.kappa[i], 6)
    // The same strength; its angle now from true north.
    expect(Math.hypot(got.g1, got.g2)).toBeCloseTo(Math.hypot(m.g1[i], m.g2[i]), 6)
    const turned = (Math.atan2(m.g2[i], m.g1[i]) - Math.atan2(got.g2, got.g1)) / 2
    expect(Math.sin(2 * (turned - northOnPlane(u)))).toBeCloseTo(0, 4)
    // Spread of the convergence over a line of galaxies grows with their distance.
    const spread = (q: number) => Math.sqrt(Array.from({ length: 30 }, (_, t) => matterLens(seed, fromPlane(x, y + 2 * t * GRID.pixel - 30 * GRID.pixel), q)!.kappa ** 2).reduce((a, b) => a + b) / 30)
    expect(spread(1.2)).toBeGreaterThan(1.5 * spread(0.4))
    expect(matterLens(seed, fromPlane(20 * DEG, 0), z)).toBeNull()
  }, 60_000)
})
