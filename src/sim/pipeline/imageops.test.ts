import { describe, expect, it } from 'vitest'
import { gaussian, seedRandom } from '../random'
import { apertureSum, centroid, deblend, findComponents, median, robustStats, skyLevel } from './imageops'

const W = 48, H = 48, NOISE = 3

/** Round stars (σ = 1.5 pixels) with photon and background noise. */
function picture(stars: { x: number, y: number, peak: number }[]): Float32Array {
  const rng = seedRandom('deblend')
  return Float32Array.from({ length: W * H }, (_, k) => {
    const x = k % W, y = Math.floor(k / W)
    const v = stars.reduce((a, s) => a + s.peak * Math.exp(-0.5 * ((x - s.x) ** 2 + (y - s.y) ** 2) / 1.5 ** 2), 0)
    return v + Math.sqrt(v + NOISE ** 2) * gaussian(rng)
  })
}
const sigmaAt = (v: number) => Math.sqrt(Math.max(0, v) + NOISE ** 2)
const split = (img: Float32Array, mask?: Uint8Array) =>
  findComponents(img, W, H, 5 * NOISE, 3, mask).flatMap(c => deblend(img, W, H, c, sigmaAt, mask))
    .filter(c => c.length >= 3).map(c => centroid(img, W, c)).sort((a, b) => a.x - b.x)

describe('deblending', () => {
  // Cutting at the saddle takes light from the fainter star's near side, so its centre lands a little outwards.
  it('separates two stars that touch, to within half a pixel', () => {
    const img = picture([{ x: 20, y: 24, peak: 4000 }, { x: 26.5, y: 24, peak: 1500 }])
    expect(findComponents(img, W, H, 5 * NOISE, 3)).toHaveLength(1)
    const found = split(img)
    expect(found).toHaveLength(2)
    expect(Math.abs(found[0].x - 20)).toBeLessThan(0.5)
    expect(Math.abs(found[1].x - 26.5)).toBeLessThan(0.5)
  })
  it('leaves one star whole, however bright', () => {
    for (const peak of [50, 1000, 50000]) expect(split(picture([{ x: 24.3, y: 23.8, peak }]))).toHaveLength(1)
  })
  it('does not split the ring round a masked core', () => {
    const img = picture([{ x: 24, y: 24, peak: 50000 }])
    const mask = Uint8Array.from(img, v => (v > 20000 ? 1 : 0))
    expect(split(img, mask)).toHaveLength(1)
  })
})

describe('aperture photometry', () => {
  it('measures the same area and light wherever the star falls on the pixels', () => {
    const r = 3, areas: number[] = [], sums: number[] = []
    for (let i = 0; i < 10; i++) for (let j = 0; j < 10; j++) {
      const cx = 24 + i / 10, cy = 24 + j / 10
      const star = Float32Array.from({ length: W * H }, (_, k) => Math.exp(-0.5 * ((k % W - cx) ** 2 + (Math.floor(k / W) - cy) ** 2) / 1.2 ** 2))
      const ap = apertureSum(star, W, H, cx, cy, r)
      areas.push(ap.n); sums.push(ap.sum)
    }
    for (const a of areas) expect(Math.abs(a / (Math.PI * r * r) - 1)).toBeLessThan(0.02)
    // All of a Gaussian's light but exp(−r²/2σ²) of it.
    const light = 2 * Math.PI * 1.2 ** 2 * (1 - Math.exp(-0.5 * (r / 1.2) ** 2))
    for (const s of sums) expect(Math.abs(s / light - 1)).toBeLessThan(0.012)
  })
})

describe('the sky level', () => {
  it('is right to a few hundredths of a count, though pixels are whole counts and some hold stars', () => {
    const rng = seedRandom('sky-level')
    let worst = 0, worstMedian = 0
    for (let k = 0; k <= 10; k++) {
      const level = 5 + k / 10
      // A box of the background mesh: read noise of 1.6 counts, and light of stars in 3 % of the pixels.
      const pixels = Float32Array.from({ length: 64 * 64 }, () => Math.round(level + 1.6 * gaussian(rng) + (rng() < 0.03 ? 100 * rng() : 0)))
      worst = Math.max(worst, Math.abs(skyLevel(pixels) - level))
      worstMedian = Math.max(worstMedian, Math.abs(robustStats(pixels).median - level))
    }
    expect(worst).toBeLessThan(0.15)
    expect(worstMedian).toBeGreaterThan(0.4)
  })
})

describe('median', () => {
  it('is what sorting gives, for any length, with ties, order or infinities', () => {
    const rng = seedRandom('median')
    for (let n = 1; n < 400; n += 7) for (const f of [() => rng(), () => Math.floor(5 * rng()), (_: unknown, i: number) => i, () => (rng() < 0.1 ? Infinity : rng())]) {
      const v = Array.from({ length: n }, f), s = [...v].sort((a, b) => a - b)
      expect(median(v)).toBe(n % 2 ? s[(n - 1) / 2] : 0.5 * (s[n / 2 - 1] + s[n / 2]))
    }
  })
})
