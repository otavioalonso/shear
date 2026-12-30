import { describe, it, expect } from 'vitest'
import { comovingDistance } from './distances'
import { fft2 } from './fft'
import { matterPower } from './power'
import { ELL, bessel0, bessel1, bessel4, besselTable, correlate, correlationMatrix, shearSpectra, spectrumAt } from './shear'

/**
 * Two universes worked out by CAMB 2.0.5 (Lewis, Challinor & Lasenby 2000),
 * the code that the field uses, with Takahashi et al.'s halofit. `p`: h, Ωm,
 * Ωb h², ns, σ8, w0, wa. Growth at z = 0, 0.5, 1, 2; comoving distances to z =
 * 0.5, 1, 2, Mpc/h; matter power (Mpc/h)³ at k = 0.01, 0.1, 0.3, 1, 3, 10 h/Mpc,
 * nonlinear at z = 0 and 1; lensing spectra of sources at z = 0.6 and 1 (σ 0.05), 11, 12
 * and 22, at ℓ = 30, 100, 300, 1000, 2000.
 */
const CAMB = [
  {
    p: [0.7, 0.3, 0.0224, 0.965, 0.8, -1, 0] , growth: [1.0, 0.7732, 0.6119, 0.4215] , chi: [1322.0, 2312.5, 3625.3] ,
    linear: [[20980.0, 5271.0, 860.1, 65.82, 4.709, 0.2171]] , nonlinear: [[20850.0, 5329.0, 1300.0, 384.0, 94.73, 9.445], [7835.0, 1993.0, 395.9, 78.94, 20.22, 2.397]] ,
    cl: [[1.068e-08, 2.683e-09, 6.653e-10, 1.633e-10, 6.092e-11], [1.453e-08, 3.82e-09, 9.202e-10, 2.262e-10, 8.768e-11], [2.417e-08, 7.283e-09, 1.697e-09, 3.965e-10, 1.634e-10]] ,
  },
  {
    p: [0.68, 0.33, 0.0224, 0.965, 0.76, -0.8, -0.6] , growth: [1.0, 0.7694, 0.6078, 0.4171] , chi: [1283.4, 2233.4, 3496.7] ,
    linear: [[16310.0, 4736.0, 791.7, 62.56, 4.539, 0.2112]] , nonlinear: [[16210.0, 4767.0, 1158.0, 335.1, 86.08, 8.876], [6008.0, 1759.0, 349.1, 67.5, 17.57, 2.181]] ,
    cl: [[1.035e-08, 2.657e-09, 6.558e-10, 1.611e-10, 6.086e-11], [1.401e-08, 3.769e-09, 9.056e-10, 2.221e-10, 8.706e-11], [2.299e-08, 7.103e-09, 1.662e-09, 3.857e-10, 1.601e-10]] ,
  },
]
const K = [0.01, 0.1, 0.3, 1, 3, 10]
const of = ([h, omegaM, omegaBh2, ns, sigma8, w0, wa]: number[]) => ({ h0: 100 * h, omegaM, omegaBh2, ns, sigma8, w0, wa })
const off = (a: number, b: number) => Math.abs(a / b - 1)

describe('a universe against CAMB', () => {
  for (const ref of CAMB) {
    const c = of(ref.p), h = ref.p[0]
    it(`grows and stretches as it should with w = ${ref.p[5]}, ${ref.p[6]}`, () => {
      const m = matterPower(c)
      ;[0, 0.5, 1, 2].forEach((z, i) => expect(off(m.growth(z), ref.growth[i])).toBeLessThan(0.001))
      ;[0.5, 1, 2].forEach((z, i) => expect(off(comovingDistance(z, c) * h, ref.chi[i])).toBeLessThan(0.001))
    })
    it(`has the power it should with w = ${ref.p[5]}, ${ref.p[6]}`, () => {
      const m = matterPower(c)
      K.forEach((k, j) => {
        expect(off(m.linear(k, 0), ref.linear[0][j])).toBeLessThan(0.035)
        ;[0, 1].forEach((z, i) => expect(off(m.nonlinear(z)(k), ref.nonlinear[i][j])).toBeLessThan(0.05))
      })
    })
    it(`bends light as it should with w = ${ref.p[5]}, ${ref.p[6]}`, () => {
      const at = (m: number) => {
        const n = Array.from({ length: 40 }, (_, k) => Math.exp(-0.5 * (((k + 0.5) * 0.05 - m) / 0.05) ** 2)), s = n.reduce((a, b) => a + b)
        return n.map(v => v / s)
      }
      const C = shearSpectra(c, { dz: 0.05, n: [at(0.6), at(1)] })
      ref.cl.forEach((want, p) => [30, 100, 300, 1000, 2000].forEach((l, j) => expect(off(spectrumAt(C[p], l), want[j])).toBeLessThan(0.03)))
    })
  }
})

describe('the mathematics under it', () => {
  it('Bessel functions agree with the tables (Abramowitz & Stegun, 9.1 and 9.2)', () => {
    for (const [x, j0, j1, j4] of [[1, 0.7651977, 0.4400506, 0.0024766], [5, -0.1775968, -0.3275791, 0.3912324], [10, -0.2459358, 0.0434727, -0.2196027]]) {
      expect(bessel0(x)).toBeCloseTo(j0, 5); expect(bessel1(x)).toBeCloseTo(j1, 5); expect(bessel4(x)).toBeCloseTo(j4, 5)
    }
  })
  it('Fourier transforms a wave to one point, and back', () => {
    const n = 32, re = Float64Array.from({ length: n * n }, (_, i) => Math.cos((2 * Math.PI * (3 * (i % n) + 5 * Math.floor(i / n))) / n)), im = new Float64Array(n * n), was = re.slice()
    fft2(re, im, n)
    expect(re[5 * n + 3]).toBeCloseTo((n * n) / 2, 6)
    expect(re.reduce((s, v, i) => s + Math.hypot(v, im[i]), 0)).toBeCloseTo(n * n, 5)
    fft2(re, im, n, true)
    for (let i = 0; i < n * n; i += 7) expect(re[i] / (n * n)).toBeCloseTo(was[i], 10)
  })
  it('turns spectra into correlations: of C = e^(−ℓ²s²/2), a Gaussian', () => {
    const s = 0.004, r = [0.002, 0.004, 0.01], t = besselTable(r.map(v => ({ r: [v], w: [1] })), 6 / s), m = correlationMatrix(t, () => 1)
    const C = Float64Array.from(ELL, l => Math.exp((-l * l * s * s) / 2)), plus = correlate(m.plus, C), minus = correlate(m.minus, C)
    r.forEach((v, i) => {
      const x = (v * v) / (2 * s * s), g = 1 / (2 * Math.PI * s * s)
      expect(plus[i] / (g * Math.exp(-x))).toBeCloseTo(1, 1)
      // ξ− against the plain sum over every ℓ.
      let sum = 0
      for (let l = 0.5; l < 6 / s; l++) sum += (l * bessel4(l * v) * Math.exp((-l * l * s * s) / 2)) / (2 * Math.PI)
      expect(Math.abs(minus[i] - sum)).toBeLessThan(0.02 * g)
    })
  })
})
