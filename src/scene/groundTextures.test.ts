import { describe, it, expect } from 'vitest'
import { LAYERS, RELIEF, SLOPE_RANGE, buildGroundTexture, settle } from './groundTextures'

const N = 256
const DEG = 180 / Math.PI

describe('weathering', () => {
  const n = 64, size = 6.4, m = size / n

  it('slides a heap down to its angle of repose, losing nothing', () => {
    // A square block a metre high of loose grit.
    const h = new Float32Array(n * n)
    for (let j = 26; j < 38; j++) for (let i = 26; i < 38; i++) h[j * n + i] = 1
    const before = h.reduce((a, b) => a + b)
    settle(h, n, size, 35 / DEG, 3000)
    expect(h.reduce((a, b) => a + b)).toBeCloseTo(before, 1)
    let steepest = 0
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) steepest = Math.max(steepest, Math.abs(h[j * n + i] - h[j * n + ((i + 1) % n)]) / m)
    expect(Math.atan(steepest) * DEG).toBeLessThan(35.5)
    expect(Math.atan(steepest) * DEG).toBeGreaterThan(34)
  })

  it('moves only what is loose: grit gathers in a crack, the rock stays', () => {
    const h = new Float32Array(n * n), grit = new Float32Array(n * n).fill(0.05)
    for (let j = 0; j < n; j++) for (let i = 30; i < 34; i++) h[j * n + i] = -0.5
    const rock = h.slice()
    settle(h, n, size, 35 / DEG, 200, grit)
    for (let k = 0; k < n * n; k++) { expect(grit[k]).toBeGreaterThanOrEqual(0); expect(h[k] - grit[k]).toBeCloseTo(rock[k], 3) }
    expect((grit[30] + grit[31] + grit[32] + grit[33]) / 4).toBeGreaterThan(0.07) // in the crack: half as much again
    expect(grit[29]).toBeLessThan(0.02)   // on its lip
    expect(grit.reduce((a, b) => a + b) / (n * n)).toBeCloseTo(0.05, 3)
  })
})

describe('the ground\'s textures', () => {
  const maps = LAYERS.map((_, l) => buildGroundTexture(N, l))
  const slope = (b: number) => (b / 127.5 - 1) * SLOPE_RANGE

  it('are seamless: no jump across the edges', () => {
    for (const { relief } of maps) {
      let edge = 0, inside = 0
      for (let j = 0; j < N; j++) { edge += Math.abs(relief[j * N] - relief[j * N + N - 1]) / N; inside += Math.abs(relief[j * N + 100] - relief[j * N + 101]) / N }
      expect(edge).toBeLessThan(2 * inside + 1)
    }
  })

  it('soil, ground and mesh together are as rough as groundTextures.ts says: 13 degrees r.m.s. at 1 cm, 7 at 10 cm', () => {
    // N texels make these 1 cm (soil) and 10 cm (ground). The mesh's slope is checked in relief.test.ts.
    const square = (l: number) => {
      let s = 0
      for (let i = 0; i < N * N; i++) s += (slope(maps[l].surface[4 * i]) ** 2 + slope(maps[l].surface[4 * i + 1]) ** 2) / 2 / (N * N)
      return s
    }
    const mesh = Math.tan(4 / DEG) ** 2, total = (s: number) => Math.atan(Math.sqrt(s)) * DEG
    expect(Math.abs(total(square(1) + mesh) - 7)).toBeLessThan(1)
    expect(Math.abs(total(square(0) + square(1) + mesh) - 12.5)).toBeLessThan(1.5)
  })

  it('the relief map is the height the slopes belong to', () => {
    // Its differences follow the slopes wherever it is not clipped.
    maps.forEach(({ surface, relief }, l) => {
      let xy = 0, xx = 0, yy = 0, clipped = 0
      for (let j = 0; j < N; j++) for (let i = 1; i < N - 1; i++) {
        const k = j * N + i, a = relief[k - 1], b = relief[k + 1]
        if (Math.min(a, b) === 0 || Math.max(a, b) === 255) { clipped++; continue }
        const x = slope(surface[4 * k]), y = ((b - a) / 127.5) * RELIEF[l] / ((2 * LAYERS[l]) / N)
        xy += x * y; xx += x * x; yy += y * y
      }
      expect(xy / Math.sqrt(xx * yy)).toBeGreaterThan(0.85)
      expect(clipped / (N * N)).toBeLessThan(0.2)
    })
  })
})
