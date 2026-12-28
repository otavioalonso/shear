import { C_KMS, hubble } from './distances'
import type { MatterCosmology, MatterPower } from './power'
import { matterPower } from './power'

/**
 * What matter between us and distant galaxies does to their shapes, on
 * average: cosmic shear, from the matter's power spectrum (power.ts).
 * Review: Kilbinger 2015 (Rep. Prog. Phys. 78, 086901).
 *
 * Sources are given in slices ("bins"), each by how many of its galaxies lie
 * at each redshift. All distances here in Mpc/h, comoving, space flat.
 *
 * Limber's approximation: only waves across the line of sight count, so that
 * C(ℓ) = ∫ dχ q_i q_j / χ² P((ℓ + ½) / χ), good to a per cent at ℓ > 20
 * (Kilbinger et al. 2017). Shear for reduced shear, a per cent too.
 */

/** Redshift distributions: `n[bin][k]`, the share of a bin's galaxies in the k-th interval of width `dz`. */
export interface Sources { dz: number, n: ArrayLike<number>[] }

/** Matter surrounding galaxies as they form lines them up with it: strength C1 ρ_crit (Brown et al. 2002), for amplitude 1. */
export const ALIGNMENT = 0.0134

/** Middles of the redshift intervals, and what lies there. */
export interface Planes { z: Float64Array, chi: Float64Array, dchi: Float64Array, growth: Float64Array }
export function planesOf(c: MatterCosmology, power: MatterPower, dz: number, count: number): Planes {
  const z = new Float64Array(count), chi = new Float64Array(count), dchi = new Float64Array(count), growth = new Float64Array(count)
  const inv = (q: number) => (C_KMS * c.h0) / 100 / hubble(q, c) // dχ/dz, Mpc/h
  let edge = 0
  for (let k = 0; k < count; k++) {
    z[k] = (k + 0.5) * dz
    const a = inv(k * dz), m = inv(z[k]), b = inv((k + 1) * dz)
    // Simpson's rule over the interval, and to its middle a parabola.
    dchi[k] = ((a + 4 * m + b) * dz) / 6
    chi[k] = edge + (dz * (5 * a + 8 * m - b)) / 24
    edge += dchi[k]
    growth[k] = power.growth(z[k])
  }
  return { z, chi, dchi, growth }
}

/** Lensing efficiency of matter in each interval for each bin: q = (3/2) Ωm (H0/c)² χ (1 + z) ⟨(χs − χ) / χs⟩. */
export function lensingKernels(c: MatterCosmology, p: Planes, s: Sources): Float64Array[] {
  const A = 1.5 * c.omegaM * (100 / C_KMS) ** 2
  return s.n.map(n => {
    const q = new Float64Array(p.z.length)
    let share = 0, over = 0 // Σ n, Σ n / χs, of what is behind
    for (let k = p.z.length - 1; k >= 0; k--) {
      const own = n[k] ?? 0
      // Half of the interval's own galaxies are behind its middle, a quarter of its depth on average.
      q[k] = A * p.chi[k] * (1 + p.z[k]) * (share - p.chi[k] * over + (own * p.dchi[k]) / (8 * p.chi[k]))
      share += own; over += own / p.chi[k]
    }
    return q
  })
}

/** How far each bin's galaxies are lined up with matter in their own interval, for amplitude 1 (negative: they point at it, where shear goes round it). */
export const alignmentKernels = (c: MatterCosmology, p: Planes, s: Sources): Float64Array[] =>
  s.n.map(n => Float64Array.from(p.z, (_, k) => (-ALIGNMENT * c.omegaM * (n[k] ?? 0)) / (p.growth[k] * p.dchi[k])))

/** Pairs of bins, i ≤ j, in the order used everywhere: 11, 12, … 22, 23 … */
export const pairsOf = (bins: number): [number, number][] =>
  Array.from({ length: bins }, (_, i) => Array.from({ length: bins - i }, (_, d): [number, number] => [i, i + d])).flat()

/** The spectra are worked out at these ℓ, evenly spaced in ln ℓ. */
const ELL0 = 3, DLNELL = 0.24, ELLS = 37
export const ELL = Float64Array.from({ length: ELLS }, (_, k) => ELL0 * Math.exp(k * DLNELL)) // to 17 000

/**
 * Angular power of the shear between each pair of bins, [pair][ℓ node]: what
 * lensing makes, and with `alignment` (its amplitude) also what the galaxies'
 * own alignment adds (Bridle & King 2007, with today's nonlinear power).
 */
export function shearSpectra(c: MatterCosmology, s: Sources, alignment = 0, power = matterPower(c)): Float64Array[] {
  const count = Math.max(...s.n.map(n => { let k = n.length; while (k > 0 && !(n[k - 1] > 0)) k--; return k }))
  const p = planesOf(c, power, s.dz, count), q = lensingKernels(c, p, s)
  if (alignment) alignmentKernels(c, p, s).forEach((a, b) => a.forEach((v, k) => { q[b][k] += alignment * v }))
  const pairs = pairsOf(s.n.length), out = pairs.map(() => new Float64Array(ELLS))
  const w = pairs.map(([i, j]) => Float64Array.from(p.z, (_, k) => (q[i][k] * q[j][k] * p.dchi[k]) / p.chi[k] ** 2))
  for (let k = 0; k < count; k++) {
    if (w.every(v => v[k] === 0)) continue
    const P = power.nonlinear(p.z[k])
    for (let e = 0; e < ELLS; e++) {
      const kk = (ELL[e] + 0.5) / p.chi[k]
      if (kk > 250) break
      const v = P(kk)
      for (let i = 0; i < out.length; i++) out[i][e] += w[i][k] * v
    }
  }
  return out
}

// --- Correlation functions ---------------------------------------------------

/** Bessel functions J0, J1 (Abramowitz & Stegun 9.4, to 1e-7), and from them J4. */
export function bessel0(x: number): number {
  if (x < 3) {
    const t = (x / 3) ** 2
    return 1 + t * (-2.2499997 + t * (1.2656208 + t * (-0.3163866 + t * (0.0444479 + t * (-0.0039444 + t * 0.00021)))))
  }
  const t = 3 / x
  const f = 0.79788456 + t * (-0.00000077 + t * (-0.0055274 + t * (-0.00009512 + t * (0.00137237 + t * (-0.00072805 + t * (0.00029333 + t * (-0.00004125 + t * 0.00013558)))))))
  const a = x - 0.78539816 + t * (-0.04166397 + t * (-0.00003954 + t * (0.00262573 + t * (-0.00054125 + t * (-0.00029333 + t * 0.00013558)))))
  return (f * Math.cos(a)) / Math.sqrt(x)
}
export function bessel1(x: number): number {
  if (x < 3) {
    const t = (x / 3) ** 2
    return x * (0.5 + t * (-0.56249985 + t * (0.21093573 + t * (-0.03954289 + t * (0.00443319 + t * (-0.00031761 + t * 0.00001109))))))
  }
  const t = 3 / x
  const f = 0.79788456 + t * (0.00000156 + t * (0.01659667 + t * (0.00017105 + t * (-0.00249511 + t * (0.00113653 + t * -0.00020033)))))
  const a = x - 2.35619449 + t * (0.12499612 + t * (0.0000565 + t * (-0.00637879 + t * (0.00074348 + t * (0.00079824 + t * -0.00029166)))))
  return (f * Math.cos(a)) / Math.sqrt(x)
}
export function bessel4(x: number): number {
  // The recurrence loses digits at small x: there the series.
  if (x < 1.5) { const q = (x * x) / 4; return ((q * q) / 24) * (1 - q / 5 + (q * q) / 60 - (q * q * q) / 1260) }
  const j1 = bessel1(x), j2 = (2 / x) * j1 - bessel0(x), j3 = (4 / x) * j2 - j1
  return (6 / x) * j3 - j2
}

/** Pairs of points this far apart (rad), and how many (relative). */
export interface Separations { r: number[], w: number[] }

/**
 * J0 and J4, averaged over each set of separations, at ℓ = 2 + k step up to
 * `lmax`: fine enough that they turn by a quarter of a radian a step at most.
 */
export interface BesselTable { step: number, l: Float64Array, j0: Float64Array[], j4: Float64Array[] }
export function besselTable(bins: Separations[], lmax: number): BesselTable {
  const step = Math.min(8, 0.25 / Math.max(...bins.flatMap(b => b.r)))
  const l = Float64Array.from({ length: Math.ceil((lmax - 2) / step) }, (_, k) => 2 + k * step)
  const mean = (f: (x: number) => number) => bins.map(({ r, w }) => {
    const total = w.reduce((a, v) => a + v, 0)
    return l.map(q => { let s = 0; for (let i = 0; i < r.length; i++) s += w[i] * f(q * r[i]); return s / total })
  })
  return { step, l, j0: mean(bessel0), j4: mean(bessel4) }
}

/**
 * Matrices that turn spectra at the ELL nodes into ξ+ and ξ− averaged over
 * each set of separations: ξ± = ∫ ℓ dℓ / 2π J0,4(ℓ θ) C(ℓ). `beam`: by what
 * the map's pixels multiply C(ℓ).
 */
export function correlationMatrix(t: BesselTable, beam: (l: number) => number): { plus: Float64Array[], minus: Float64Array[] } {
  const plus = t.j0.map(() => new Float64Array(ELLS)), minus = t.j0.map(() => new Float64Array(ELLS))
  t.l.forEach((l, k) => {
    const f = (l * t.step * beam(l)) / (2 * Math.PI)
    // ℓ C(ℓ) between nodes: a cubic in ln ℓ through the four nearest.
    const u = Math.log(l / ELL0) / DLNELL, i = Math.max(1, Math.min(ELLS - 3, Math.floor(u))), q = u - i
    const c = [(-q * (q - 1) * (q - 2)) / 6, ((q + 1) * (q - 1) * (q - 2)) / 2, (-(q + 1) * q * (q - 2)) / 2, ((q + 1) * q * (q - 1)) / 6]
    for (let n = 0; n < 4; n++) {
      const g = (f * c[n] * ELL[i - 1 + n]) / l
      for (let b = 0; b < plus.length; b++) { plus[b][i - 1 + n] += g * t.j0[b][k]; minus[b][i - 1 + n] += g * t.j4[b][k] }
    }
  })
  return { plus, minus }
}

/** A spectrum as correlation functions, by `correlationMatrix`. */
export const correlate = (m: Float64Array[], c: Float64Array): Float64Array =>
  Float64Array.from(m, row => { let s = 0; for (let k = 0; k < ELLS; k++) s += row[k] * c[k]; return s })

/** A spectrum between its nodes. */
export function spectrumAt(c: Float64Array, l: number): number {
  const u = Math.log(l / ELL0) / DLNELL, i = Math.max(0, Math.min(ELLS - 2, Math.floor(u))), t = u - i
  return c[i] > 0 && c[i + 1] > 0 ? Math.exp(Math.log(c[i]) * (1 - t) + Math.log(c[i + 1]) * t) : c[i] * (1 - t) + c[i + 1] * t
}
