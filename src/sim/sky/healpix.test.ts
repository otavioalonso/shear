import { describe, it, expect } from 'vitest'
import { maxPixelRadius, pixelCount, pixToVec, queryCone, vecToPix } from './healpix'

const DEG = Math.PI / 180
const vec = (raDeg: number, decDeg: number): [number, number, number] => {
  const ra = raDeg * DEG, dec = decDeg * DEG
  return [Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)]
}
const angle = (a: number[], b: number[]) =>
  Math.atan2(Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]),
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2])

// Reference values from healpy 1.20.1 (ang2pix / pix2ang with nest=True,
// lonlat=True; max_pixrad), the HEALPix reference implementation's Python
// binding.
const POINTS: [number, number][] = [
  [0.5, 0.5], [83.8, -5.4], [56.75, 24.12], [192.86, 27.13], [359.999, 89.99], [123.4, -89.95],
  [266.4, -28.94], [45, 41.81], [10, -41.82], [300, 60], [180, -30], [271.3, 66.6],
]
const PIX: Record<number, number[]> = {
  0: [4, 5, 0, 6, 3, 9, 7, 0, 8, 3, 6, 3],
  3: [304, 334, 7, 439, 255, 576, 450, 15, 554, 248, 385, 250],
  5: [4864, 5359, 115, 7037, 4095, 9216, 7207, 255, 8869, 3974, 6170, 4010],
  8: [311301, 343034, 7415, 450392, 262143, 589824, 461282, 16383, 567642, 254343, 394922, 256684],
  13: [318772357, 351267401, 7593298, 461202106, 268435453, 603979815, 472353229, 16777215, 581266004, 260448225, 404400810, 262844723],
}
const CENTRES: [number, number, number, number][] = [
  [0, 0, 45.0, 41.81031489577859],
  [0, 4, 0.0, 0.0],
  [0, 11, 315.0, -41.81031489577862],
  [5, 0, 45.0, 1.1937484371410676],
  [5, 4095, 315.0, 88.5380288373519],
  [5, 5000, 345.9375, 13.24801490567694],
  [5, 12287, 315.0, -1.1937484371410818],
  [5, 8000, 281.24999999999994, 10.806922874860334],
  [8, 123456, 115.5988023952096, 59.109407183843885],
  [13, 700000000, 234.66796875, -36.41777910933871],
]
const MAX_PIXRAD = [0.8410686705679302, 0.48146047147606696, 0.2543334045529589, 0.13042543553450464,
  0.06601476143251347, 0.033206666811769106, 0.01665302521141051, 0.00833892084368468,
  0.004172560737300081, 0.002087055235497685, 0.0010437213083341575, 0.0005219090735712368,
  0.0002609666412327938, 0.00013048634667784872]

describe('HEALPix (nested)', () => {
  it('assigns pixels as healpy does', () => {
    for (const [order, expected] of Object.entries(PIX)) {
      expect(POINTS.map(([ra, dec]) => vecToPix(Number(order), ...vec(ra, dec)))).toEqual(expected)
    }
  })

  it('puts pixel centres where healpy does', () => {
    for (const [order, pix, ra, dec] of CENTRES) {
      expect(angle(pixToVec(order, pix), vec(ra, dec))).toBeLessThan(1e-12)
    }
  })

  it('has the maximum pixel radius healpy gives', () => {
    MAX_PIXRAD.forEach((r, order) => expect(maxPixelRadius(order)).toBeCloseTo(r, 12))
  })

  it('round-trips every pixel centre at order 3, and covers the sphere equally', () => {
    const order = 3
    for (let p = 0; p < pixelCount(order); p++) expect(vecToPix(order, ...pixToVec(order, p))).toBe(p)
    // Equal area: a uniform grid on the sphere fills every pixel alike
    // (4π / 768 sr each); with 200 000 points, ±4σ of Poisson.
    const counts = new Array(pixelCount(order)).fill(0)
    const n = 200000
    for (let i = 0; i < n; i++) {
      const z = -1 + (2 * (i + 0.5)) / n, phi = i * 2.399963229728653 // golden-angle spiral
      const s = Math.sqrt(1 - z * z)
      counts[vecToPix(order, s * Math.cos(phi), s * Math.sin(phi), z)]++
    }
    const mean = n / pixelCount(order)
    for (const c of counts) expect(Math.abs(c - mean)).toBeLessThan(4 * Math.sqrt(mean))
  })

  it('finds every pixel a cone touches', () => {
    const order = 5
    for (const [ra, dec, r] of [[83.8, -5.4, 7], [0, 89.5, 3], [200, -60, 0.5], [45, 41.8, 2]]) {
      const c = vec(ra, dec)
      const found = new Set(queryCone(order, ...c, r * DEG))
      // Brute force: sample the cone densely; every pixel hit must be found.
      for (let i = 0; i < 20000; i++) {
        const rho = r * DEG * Math.sqrt((i + 0.5) / 20000), phi = i * 2.399963229728653
        // point at angle rho from c, direction phi around it
        const [x, y, z] = c
        const e1 = Math.abs(z) < 0.9 ? [-y, x, 0] : [1, 0, 0]
        const n1 = Math.hypot(...e1)
        const u = e1.map(v => v / n1)
        const w = [y * u[2] - z * u[1], z * u[0] - x * u[2], x * u[1] - y * u[0]]
        const d = [0, 1, 2].map(k => Math.cos(rho) * c[k] + Math.sin(rho) * (Math.cos(phi) * u[k] + Math.sin(phi) * w[k]))
        expect(found.has(vecToPix(order, d[0], d[1], d[2]))).toBe(true)
      }
      // ...and it is not wildly more than needed.
      const area = 2 * Math.PI * (1 - Math.cos(r * DEG))
      expect(found.size).toBeLessThan(4 + 4 * area / (4 * Math.PI / pixelCount(order)) + 40)
    }
  })
})
