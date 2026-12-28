import type { Vector3 } from 'three'
import { DEG } from '../astro/constants'
import { C_KMS, comovingDistance } from '../cosmology/distances'
import { fft2 } from '../cosmology/fft'
import { matterPower, type MatterCosmology } from '../cosmology/power'
import { ALIGNMENT } from '../cosmology/shear'
import { contentHash } from '../hash'
import { gaussian, seedRandom } from '../random'
import { GRID, PATCH, northOnPlane, toPlane } from './patch'

/**
 * The matter of the universe in front of the survey's patch of sky, and what
 * its gravity does to the shapes of everything behind it.
 *
 * Every universe has its own cosmology, drawn from its seed. No one in it
 * knows it: finding it out is what the survey is for. From it follow the
 * lumps in the matter (cosmology/power.ts), here in shells 90 to 280 Mpc/h
 * deep, each a random field with just that power, and lognormal: never
 * emptier than empty, with rare high peaks, which is close to how matter is
 * really spread (Hilbert, Hartlap & Schneider 2011, A&A 536, A85; the Dark
 * Energy Survey tests its analysis on such skies, Xavier, Abdalla & Joachimi
 * 2016). The shear's power comes out within 2 % of what theory expects.
 *
 * The convergence before a galaxy at χs is
 *   κ = (3/2) Ωm (H0/c)² Σ δ χ (χs − χ) / χs (1 + z) Δχ,
 * and the shear follows from it wave by wave.
 *
 * Left out: that shells next to each other belong together (waves along the
 * line of sight, which hardly matter); that galaxies gather where matter is;
 * structure finer than a pixel, 1.9′, or larger than the grid, 32°.
 */
export interface HiddenUniverse extends MatterCosmology {
  w0: number
  wa: number
  s8: number
  /** Strength with which galaxies are lined up with the matter around them (cosmology/shear.ts). */
  alignment: number
}

/**
 * Drawn evenly over what observations of our own universe leave open, and
 * more: Ωm and S8 = σ8 √(Ωm / 0.3) around the values of galaxy surveys and the
 * microwave background; dark energy from Einstein's constant to one that
 * thins out, as DESI's sound waves with supernovae hint (DESI Collaboration
 * 2025). Ωb h² is what the light elements say (Cooke et al. 2018), ns Planck's.
 */
export function hiddenUniverse(seed: string): HiddenUniverse {
  const rng = seedRandom(contentHash({ seed, cosmology: 1 }))
  const between = (a: number, b: number) => a + (b - a) * rng()
  const omegaM = between(0.26, 0.37), s8 = between(0.74, 0.88), h = between(0.66, 0.74), w0 = between(-1.05, -0.65), wa = between(-1, 0.3)
  return {
    h0: 100 * h, omegaM, omegaBh2: 0.0224, ns: 0.965, sigma8: s8 * Math.sqrt(0.3 / omegaM), s8, w0, wa, alignment: between(0, 1),
  }
}

/** Mpc/h: where the shells begin and end, thinner nearby, where what they do changes faster; the last at z ≈ 2.7, beyond which hardly any source lies. */
const EDGES = [...steps(0, 90, 10), ...steps(900, 150, 8), ...steps(2100, 280, 8), 4340]
function steps(from: number, step: number, count: number): number[] { return Array.from({ length: count }, (_, k) => from + k * step) }
const SHELLS = EDGES.length - 1 // even
const middle = (s: number) => (EDGES[s] + EDGES[s + 1]) / 2, depth = (s: number) => EDGES[s + 1] - EDGES[s]
const N = GRID.n

/** Redshift as a function of comoving distance (Mpc/h), by steps of 0.005. */
function redshiftAt(c: MatterCosmology): (chi: number) => number {
  const step = 0.02, h = c.h0 / 100, t = [0]
  for (let k = 1; t[k - 1] < EDGES[SHELLS]; k++) t.push(comovingDistance(k * step, c) * h)
  return chi => {
    let lo = 0, hi = t.length - 1
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (t[m] <= chi) lo = m; else hi = m }
    return step * (lo + (chi - t[lo]) / (t[hi] - t[lo]))
  }
}

/** Wavenumber of a grid row or column, 1/rad. */
const waves = Float64Array.from({ length: N }, (_, i) => ((i < N / 2 ? i : i - N) * 2 * Math.PI) / GRID.side)
/** By what averaging over a pixel weakens each wave. */
const soften = waves.map(l => { const x = (l * GRID.pixel) / 2; return x === 0 ? 1 : Math.sin(x) / x })
/** The same for the power of waves of all directions, on average. */
export function pixelWindow(l: number): number {
  let s = 0
  for (let k = 0; k < 16; k++) {
    const a = ((k + 0.5) * Math.PI) / 32, x = (l * GRID.pixel * Math.cos(a)) / 2, y = (l * GRID.pixel * Math.sin(a)) / 2
    s += ((Math.sin(x) / x) * (Math.sin(y) / y)) ** 2
  }
  return s / 16
}
/** 1/rad: the grid's finest waves along its sides. */
export const FINEST = Math.PI / GRID.pixel

/** Something whose galaxies are at these redshifts: `n[k]`, the share in the k-th interval of width dz. */
export interface SourcePlane { dz: number, n: ArrayLike<number> }

export interface ShearMap {
  /** Ellipticity that gravity (and alignment) adds, position angle from the plane's +y to +x. [y × n + x], x to the east. */
  g1: Float32Array
  g2: Float32Array
  kappa: Float32Array
}

/**
 * Shear over the whole grid, averaged over each set of sources. The same
 * universe has the same matter, whatever is asked of it.
 */
export function shearMaps(seed: string, planes: SourcePlane[], universe = hiddenUniverse(seed)): ShearMap[] {
  const c = universe, power = matterPower(c), zAt = redshiftAt(c), h = c.h0 / 100
  const lensing = 1.5 * c.omegaM * (100 / C_KMS) ** 2
  // How much of each shell's matter goes into each map: what bends light on its way, and what lines up the galaxies in it.
  const share = planes.map(p => {
    const chi = Float64Array.from(p.n, (_, k) => comovingDistance((k + 0.5) * p.dz, c) * h)
    return Float64Array.from({ length: SHELLS }, (_, s) => {
      const x = middle(s), z = zAt(x)
      let bend = 0, own = 0
      for (let k = 0; k < chi.length; k++) {
        if (chi[k] > x) bend += p.n[k] * (1 - x / chi[k])
        if (chi[k] >= EDGES[s] && chi[k] < EDGES[s + 1]) own += p.n[k]
      }
      return lensing * x * (1 + z) * bend * depth(s) - (c.alignment * ALIGNMENT * c.omegaM * own) / power.growth(z)
    })
  })
  const sums = planes.map(() => new Float32Array(N * N))
  const re = new Float64Array(N * N), im = new Float64Array(N * N)
  const area = GRID.side ** 2
  for (let s = 0; s < SHELLS; s += 2) {
    // Two shells at a time, as the real and the imaginary part.
    const spectra = [s, s + 1].map(k => shellSpectrum(k, power.nonlinear, zAt))
    // Their power as correlation functions, ξ; the Gaussian field whose exponential has it is one with ln(1 + ξ) (Coles & Jones 1991).
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y * N + x, l = Math.hypot(waves[x], waves[y]), w = (soften[x] * soften[y]) ** 2 / area
      re[i] = i ? spectra[0](l) * w : 0; im[i] = i ? spectra[1](l) * w : 0
    }
    fft2(re, im, N, true)
    for (let i = 0; i < N * N; i++) { re[i] = Math.log(1 + re[i]); im[i] = Math.log(1 + im[i]) }
    fft2(re, im, N)
    // Random waves of that power. (Tiny negative powers, from the grid's edge, are nothing.)
    const a = new Float64Array(N * N), b = new Float64Array(N * N)
    let varA = 0, varB = 0
    for (let i = 1; i < N * N; i++) {
      const p = Math.max(0, re[i]) / (N * N), q = Math.max(0, im[i]) / (N * N)
      varA += p; varB += q
      a[i] = Math.sqrt(p); b[i] = Math.sqrt(q)
    }
    const rng = seedRandom(contentHash({ seed, matter: s }))
    for (let i = 0; i < N * N; i++) { re[i] = gaussian(rng); im[i] = gaussian(rng) }
    // White noise in both parts, taken apart into the waves of the one and of the other.
    fft2(re, im, N)
    for (let y = 0; y <= N / 2; y++) for (let x = 0; x < N; x++) {
      const i = y * N + x, j = ((N - y) % N) * N + ((N - x) % N)
      if (j < i) continue
      const r1 = (re[i] + re[j]) / 2, i1 = (im[i] - im[j]) / 2, r2 = (im[i] + im[j]) / 2, i2 = (re[j] - re[i]) / 2
      re[i] = a[i] * r1 - b[i] * i2; im[i] = a[i] * i1 + b[i] * r2
      re[j] = a[j] * r1 + b[j] * i2; im[j] = -a[j] * i1 + b[j] * r2
    }
    fft2(re, im, N, true)
    // The noise's transform has power N² a wave, so the fields come out N times too large.
    for (let i = 0; i < N * N; i++) { re[i] = Math.exp(re[i] / N - varA / 2) - 1; im[i] = Math.exp(im[i] / N - varB / 2) - 1 }
    for (let k = 0; k < planes.length; k++) {
      const u = share[k][s], v = share[k][s + 1], out = sums[k]
      if (u === 0 && v === 0) continue
      for (let i = 0; i < N * N; i++) out[i] += u * re[i] + v * im[i]
    }
  }
  return sums.map(kappa => ({ kappa, ...shearOf(kappa, re, im) }))
}

/** Power of a shell's matter by angle: P / (χ² Δχ), averaged over its depth with the weight χ² that lensing gives it. */
function shellSpectrum(s: number, power: (z: number) => (k: number) => number, zAt: (chi: number) => number): (l: number) => number {
  const mid = middle(s), slices = [1, 3, 5, 7].map(k => { const chi = EDGES[s] + (k / 8) * depth(s); return { chi, P: power(zAt(chi)) } })
  // Smooth in ln ℓ: tabulated, as it is asked for a million times.
  const l0 = Math.log(8), dl = 0.05
  const t = Float64Array.from({ length: 150 }, (_, i) => {
    const l = Math.exp(l0 + i * dl)
    return Math.log(slices.reduce((sum, q) => sum + q.P((l + 0.5) / q.chi), 0) / (4 * mid * mid * depth(s)))
  })
  return l => { const u = Math.max(0, (Math.log(l) - l0) / dl), i = Math.min(148, Math.floor(u)); return Math.exp(t[i] + (u - i) * (t[i + 1] - t[i])) }
}

/**
 * Shear from convergence, wave by wave (Kaiser & Squires 1993): along the
 * wave (ℓx, ℓy), γ1 + iγ2 = κ (ℓx + iℓy)² / ℓ², angles from x to y. Here
 * they go from y (north) to x (east), which turns the sign of γ1.
 */
function shearOf(kappa: Float32Array, re: Float64Array, im: Float64Array): { g1: Float32Array, g2: Float32Array } {
  re.set(kappa); im.fill(0)
  fft2(re, im, N)
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x, lx = waves[x], ly = waves[y], l2 = lx * lx + ly * ly
    const c = l2 ? (lx * lx - ly * ly) / l2 : 0, s = l2 ? (2 * lx * ly) / l2 : 0, r = re[i]
    re[i] = r * c - im[i] * s; im[i] = r * s + im[i] * c
  }
  fft2(re, im, N, true)
  const g1 = new Float32Array(N * N), g2 = new Float32Array(N * N)
  for (let i = 0; i < N * N; i++) { g1[i] = -re[i] / (N * N); g2[i] = im[i] / (N * N) }
  return { g1, g2 }
}

// --- One field of it ----------------------------------------------------------

/** Redshifts at which a field's shear is kept; between them, linear. */
const LAYERS = [0.1, 0.2, 0.3, 0.45, 0.6, 0.8, 1, 1.25, 1.6, 2.2]
/** Pixels on a side of what is kept of the grid: 2.5°. */
const CROP = 80

interface Crop { x0: number, y0: number, layers: ShearMap[] }
const crops = new Map<string, Crop>()

/**
 * What the matter in front of a galaxy in the patch does to it: convergence
 * and shear (as ellipticity, position angle from true north to east) for one
 * at redshift z in direction `u`; null outside the patch. The first call in a
 * field takes a few seconds; near it, the rest are quick.
 */
export function matterLens(seed: string, u: Vector3, z: number): { kappa: number, g1: number, g2: number } | null {
  const at = toPlane(u)
  if (!at || Math.max(Math.abs(at[0]), Math.abs(at[1])) > (PATCH.side / 2) * DEG) return null
  // Pixel i covers x from (i − N/2) to (i + 1 − N/2) pixels.
  const px = at[0] / GRID.pixel + N / 2 - 0.5, py = at[1] / GRID.pixel + N / 2 - 0.5
  let crop: Crop | undefined
  for (const [key, q] of crops) if (key.startsWith(`${seed}|`) && px >= q.x0 && py >= q.y0 && px < q.x0 + CROP - 1 && py < q.y0 + CROP - 1) { crop = q; break }
  if (!crop) {
    const x0 = Math.max(0, Math.min(N - CROP, Math.round(px - CROP / 2))), y0 = Math.max(0, Math.min(N - CROP, Math.round(py - CROP / 2)))
    // A single redshift: all sources in one narrow interval about it.
    const maps = shearMaps(seed, LAYERS.map(q => ({ dz: 0.02, n: Float64Array.from({ length: Math.round(q / 0.02) + 1 }, (_, k) => (k === Math.round(q / 0.02) ? 1 : 0)) })), { ...hiddenUniverse(seed), alignment: 0 })
    const cut = (a: Float32Array) => Float32Array.from({ length: CROP * CROP }, (_, i) => a[(y0 + Math.floor(i / CROP)) * N + x0 + (i % CROP)])
    crop = { x0, y0, layers: maps.map(m => ({ g1: cut(m.g1), g2: cut(m.g2), kappa: cut(m.kappa) })) }
    if (crops.size >= 4) crops.delete(crops.keys().next().value!)
    crops.set(`${seed}|${x0}|${y0}`, crop)
  }
  const ix = Math.floor(px - crop.x0), iy = Math.floor(py - crop.y0), fx = px - crop.x0 - ix, fy = py - crop.y0 - iy
  const read = (a: Float32Array) => {
    const i = iy * CROP + ix
    return (a[i] * (1 - fx) + a[i + 1] * fx) * (1 - fy) + (a[i + CROP] * (1 - fx) + a[i + CROP + 1] * fx) * fy
  }
  // Before the first layer in proportion to z; behind the last, as there.
  let k = 0
  while (k < LAYERS.length && LAYERS[k] < z) k++
  const below = k > 0 ? crop.layers[k - 1] : null, above = crop.layers[Math.min(k, LAYERS.length - 1)]
  const f = k === LAYERS.length ? 1 : (z - (k > 0 ? LAYERS[k - 1] : 0)) / (LAYERS[k] - (k > 0 ? LAYERS[k - 1] : 0))
  const mix = (name: keyof ShearMap) => (below ? read(below[name]) * (1 - f) : 0) + read(above[name]) * f
  const g1 = mix('g1'), g2 = mix('g2'), turn = -2 * northOnPlane(u), c = Math.cos(turn), s = Math.sin(turn)
  return { kappa: mix('kappa'), g1: g1 * c - g2 * s, g2: g1 * s + g2 * c }
}
