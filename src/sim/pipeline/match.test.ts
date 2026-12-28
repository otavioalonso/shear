import { describe, it, expect } from 'vitest'
import { seedRandom } from '../random'
import { standardToPixel } from '../sky/projection'
import { solveField } from './match'

describe('matching a frame to known stars', () => {
  it('works in a long exposure of a crowded field: bright stars saturated, bright galaxies in their place', () => {
    const rng = seedRandom('match'), scale = 2e-6, w = 2048, h = 2048, span = 3000 * scale
    const stars = Array.from({ length: 1500 }, (_, k) => ({ xi: (rng() - 0.5) * span, eta: (rng() - 0.5) * span, vmag: 14 + k / 200 }))
    // The mount is off by 60 and −45 pixels, and turned by half a degree; the 300 brightest stars are saturated and left out.
    const seen = stars.slice(300).map(s => standardToPixel(s.xi, s.eta, scale, 0.5, w, h)).map(([x, y]) => ({ x: x + 60, y: y - 45 }))
      .filter(p => p.x > 0 && p.y > 0 && p.x < w && p.y < h)
    const galaxies = Array.from({ length: 150 }, () => ({ x: rng() * w, y: rng() * h }))
    const s = solveField([...galaxies, ...seen], stars, { scale, rotation: 0, w, h, searchPx: 400, maxRotation: 1.5, matchRadius: 2 })
    expect(s.matches.length).toBeGreaterThan(0.95 * seen.length)
    expect(s.rms / scale).toBeLessThan(0.1)
  })
})
