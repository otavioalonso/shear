import { invert } from './leastsq'
import { chance } from './sampler'
import { amplitude, peakMagnitude, saltCovers, saltFlux, type SaltBand, type SaltView } from '../sky/salt'
import { viewAt } from '../sky/supernovae'

/**
 * Fitting the light curve of a type Ia supernova: when it peaked, how
 * bright (x0, or its peak in B, mB), how slowly it faded (x1) and how red it
 * is (c), by the SALT3 model at its redshift (sky/salt.ts). Least squares
 * from a grid of first guesses (Levenberg-Marquardt).
 */
export interface Photometry {
  jd: ArrayLike<number>
  band: readonly string[]
  /** nJy */
  flux: ArrayLike<number>
  err: ArrayLike<number>
  /** nJy: by how much all fluxes in a filter may be off together, since all were measured against the same reference picture. */
  offset?: Record<string, number>
}

export interface SaltFit {
  t0: number
  t0Err: number
  x0: number
  mB: number
  x1: number
  c: number
  /** Covariance of mB, x1 and c. */
  cov: number[][]
  chi2: number
  dof: number
  /** Days from the peak, its own, of the first and the last measurement used. */
  first: number
  last: number
  /** What each filter's fluxes were found to be off by, nJy. */
  shift: Record<string, number>
}

/** Days from the peak in which the model is to be trusted. */
export const PHASES = [-15, 45] as const

/** Knowledge of supernovae in general, for a fit that needs help: a middle and a width of x1 and of c. */
export interface Usual { x1: [number, number], c: [number, number] }

/** Null if too little of it can be used. */
export function fitSalt(data: Photometry, z: number, usual?: Usual): SaltFit | null {
  const view = viewAt(z), rows: number[] = []
  for (let i = 0; i < data.jd.length; i++) if (saltCovers(data.band[i] as SaltBand, z)) rows.push(i)
  if (rows.length < 6) return null
  const bands = [...new Set(rows.map(i => data.band[i]))]

  // First guesses: a peak every 3 days about the brightest measurements, three colours; for each the best x0 follows at once.
  let from = Infinity, to = -Infinity, best = -Infinity
  for (const i of rows) { const s = data.flux[i] / data.err[i]; if (s > best) best = s }
  if (best < 4) return null
  for (const i of rows) if (data.flux[i] / data.err[i] > 0.5 * best) { from = Math.min(from, data.jd[i]); to = Math.max(to, data.jd[i]) }
  let start = { chi: Infinity, t0: 0, x0: 0, c: 0 }
  for (let t0 = from - 15 * (1 + z); t0 <= to + 6; t0 += 3) for (const c of [-0.1, 0.1, 0.35]) {
    let fm = 0, mm = 0, ff = 0
    for (const i of rows) {
      const m = saltFlux(view, data.band[i] as SaltBand, (data.jd[i] - t0) / (1 + z), 0, c).f, w = 1 / data.err[i] ** 2
      fm += w * m * data.flux[i]; mm += w * m * m; ff += w * data.flux[i] ** 2
    }
    if (fm <= 0) continue
    const chi = ff - (fm * fm) / mm
    if (chi < start.chi) start = { chi, t0, x0: fm / mm, c }
  }
  if (!start.x0) return null

  // Twice: the second time with the days that the first peak leaves within the model's.
  const p = [start.t0, 1, 0, start.c, ...bands.map(() => 0)]
  let unit = start.x0, fit: { chi: number, inv: number[][], used: number[] } | null = null
  for (let round = 0; round < 2; round++) {
    const near = rows.filter(i => { const d = (data.jd[i] - p[0]) / (1 + z); return d > PHASES[0] && d < PHASES[1] })
    if (near.length < 6) return null
    fit = minimise(data, view, near, bands, unit, p, usual)
    if (!fit) return null
    unit *= p[1]; p[1] = 1
  }
  const { chi, inv, used } = fit!
  if (!(unit > 0)) return null
  // From x0 (in units of itself) to mB: dmB = −1.086 dx0 / x0.
  const J = [-2.5 / Math.LN10, 1, 1], cov = [1, 2, 3].map((a, i) => [1, 2, 3].map((b, j) => J[i] * J[j] * inv[a][b]))
  const days = used.map(i => (data.jd[i] - p[0]) / (1 + z))
  return {
    t0: p[0], t0Err: Math.sqrt(inv[0][0]), x0: unit, mB: peakMagnitude(unit), x1: p[2], c: p[3], cov, chi2: chi, dof: used.length - 4 + (usual ? 2 : 0),
    first: Math.min(...days), last: Math.max(...days), shift: Object.fromEntries(bands.map((b, k) => [b, p[4 + k]])),
  }
}

/** Changes `p`: t0, x0 / unit, x1, c, and every filter's offset. */
function minimise(data: Photometry, view: SaltView, used: number[], bands: string[], unit: number, p: number[], usual?: Usual) {
  const n = p.length, { z } = view
  const sums = (q: number[], want: boolean) => {
    const A = Array.from({ length: n }, () => new Array<number>(n).fill(0)), b = new Array<number>(n).fill(0), d = new Array<number>(n).fill(0)
    let chi = 0
    for (const i of used) {
      const k = 4 + bands.indexOf(data.band[i]), m = saltFlux(view, data.band[i] as SaltBand, (data.jd[i] - q[0]) / (1 + z), q[2], q[3])
      const x0 = unit * q[1], r = data.flux[i] - x0 * m.f - q[k], w = 1 / data.err[i] ** 2
      chi += w * r * r
      if (!want) continue
      const at = [0, 1, 2, 3, k]
      d[0] = (-x0 * m.dp) / (1 + z); d[1] = unit * m.f; d[2] = x0 * m.dx1; d[3] = x0 * m.dc; d[k] = 1
      for (const u of at) { b[u] += w * d[u] * r; for (const v of at) A[u][v] += w * d[u] * d[v] }
    }
    const hold = (k: number, mid: number, width: number) => { const w = 1 / width ** 2; chi += w * (q[k] - mid) ** 2; A[k][k] += w; b[k] -= w * (q[k] - mid) }
    bands.forEach((f, k) => hold(4 + k, 0, Math.max(1e-3, data.offset?.[f] ?? 0)))
    if (usual) { hold(2, ...usual.x1); hold(3, ...usual.c) }
    return { chi, A, b }
  }
  let now = sums(p, true), damp = 1e-3
  for (let step = 0; step < 60; step++) {
    const inv = invert(now.A.map((row, i) => row.map((v, j) => (i === j ? v * (1 + damp) : v))))
    if (!inv) return null
    const q = p.map((v, i) => v + inv[i].reduce((s, a, j) => s + a * now.b[j], 0))
    // Held to where supernovae can be, with room.
    q[2] = Math.max(-6, Math.min(6, q[2])); q[3] = Math.max(-0.8, Math.min(1.2, q[3]))
    const next = q[1] > 0 ? sums(q, true) : null
    if (next && next.chi <= now.chi) {
      const gain = now.chi - next.chi
      p.splice(0, n, ...q); now = next; damp = Math.max(1e-9, damp / 5)
      if (gain < 1e-3) break
    } else { damp *= 5; if (damp > 1e8) break }
  }
  const inv = invert(now.A)
  return inv && [0, 1, 2, 3].every(k => inv[k][k] > 0) ? { chi: now.chi, inv, used } : null
}

/**
 * Is it a type Ia, measured well enough to tell its distance? The cuts of the
 * Dark Energy Survey and most others (Betoule et al. 2014, table 6; Vincenzi
 * et al. 2024): x1 within ±3 and c within ±0.3, where the model was trained;
 * x1 good to 1.5 and the peak to 2 days; seen before (or just at) the peak
 * and well after; and a light curve that the model can explain. The reasons
 * against it, none if it is good.
 */
export function objections(f: SaltFit): string[] {
  const out: string[] = []
  if (Math.abs(f.x1) > 3) out.push('no type Ia fades at that pace')
  if (Math.abs(f.c) > 0.3) out.push(f.c > 0 ? 'too red' : 'too blue')
  if (!(Math.sqrt(f.cov[1][1]) < 1.5) || !(f.t0Err < 2)) out.push('too few measurements')
  if (f.first > 2) out.push('its rise was missed')
  if (f.last < 10) out.push('its decline was missed')
  if (chance(f.chi2, Math.max(1, f.dof)) < 0.001) out.push('not the light curve of a type Ia')
  return out
}

/** A light curve as the model has it, nJy. */
export const saltCurve = (z: number, f: Pick<SaltFit, 't0' | 'mB' | 'x1' | 'c'>, band: string, jd: number) =>
  amplitude(f.mB) * saltFlux(viewAt(z), band as SaltBand, (jd - f.t0) / (1 + z), f.x1, f.c).f
