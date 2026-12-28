import { gaussian } from '../random'

/** Lower triangle L with L Lᵀ = m, for a symmetric positive-definite matrix; null if it is not. */
export function cholesky(m: ArrayLike<number>[]): Float64Array[] | null {
  const n = m.length, L = Array.from({ length: n }, () => new Float64Array(n))
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
    let s = m[i][j]
    for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k]
    if (i === j) { if (!(s > 0)) return null; L[i][i] = Math.sqrt(s) } else L[i][j] = s / L[j][j]
  }
  return L
}

/** χ² = rᵀ (L Lᵀ)⁻¹ r. */
export function chiSquare(L: Float64Array[], r: ArrayLike<number>): number {
  const n = L.length, y = new Float64Array(n)
  let sum = 0
  for (let i = 0; i < n; i++) {
    let s = r[i]
    const row = L[i]
    for (let k = 0; k < i; k++) s -= row[k] * y[k]
    y[i] = s / row[i]
    sum += y[i] * y[i]
  }
  return sum
}

/** The chance of a χ² at least this large with `dof` degrees of freedom (Wilson & Hilferty 1931: to 0.001 for dof > 10). */
export function chance(chi2: number, dof: number): number {
  const x = ((chi2 / dof) ** (1 / 3) - (1 - 2 / (9 * dof))) / Math.sqrt(2 / (9 * dof))
  // Upper tail of the normal distribution (Abramowitz & Stegun 7.1.26).
  const z = Math.abs(x) / Math.SQRT2, t = 1 / (1 + 0.3275911 * z)
  const tail = 0.5 * t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-z * z)
  return x > 0 ? tail : 1 - tail
}

export interface Chain {
  /** Samples of all walks, one after the other, [sample][parameter]. */
  samples: number[][]
  best: { p: number[], logP: number }
  accepted: number
  /** Gelman & Rubin's R of each parameter: 1 when the walks agree on where to be. */
  r: number[]
}

/**
 * Samples of a probability by a random walk (Metropolis et al. 1953), whose
 * steps learn their size and direction from where it has been (Haario,
 * Saksman & Tamminen 2001). `walks` of them start apart; of each, the first
 * third, in which the steps are still learning, is thrown away.
 */
export function sample(logP: (p: number[]) => number, start: number[], width: number[], rng: () => number, steps: number, walks = 2): Chain {
  const d = start.length, learn = Math.floor(steps / 3)
  let best = { p: start, logP: -Infinity }, accepted = 0
  const all = Array.from({ length: walks }, () => {
    let p = start, v = -Infinity
    for (let k = 0; k < 200 && v === -Infinity; k++) { const q = start.map((s, i) => s + 1.5 * width[i] * gaussian(rng)); const u = logP(q); if (u > -Infinity) { p = q; v = u } }
    let L: Float64Array[] = width.map((w, i) => Float64Array.from({ length: d }, (_, j) => (i === j ? w : 0))), scale = 2.38 / Math.sqrt(d) / 2
    const path: number[][] = []
    let recent = 0
    for (let k = 0; k < steps; k++) {
      const u = Array.from({ length: d }, () => gaussian(rng))
      const q = p.map((x, i) => { let s = 0; for (let j = 0; j <= i; j++) s += L[i][j] * u[j]; return x + scale * s })
      const w = logP(q)
      if (Math.log(rng()) < w - v) { p = q; v = w; recent++; if (k >= learn) accepted++; if (v > best.logP) best = { p, logP: v } }
      path.push(p)
      if (k < learn && k % 100 === 99) {
        // A quarter of the steps taken is about right (Roberts, Gelman & Gilks 1997).
        scale *= Math.exp(Math.max(-0.7, Math.min(0.7, 2 * (recent / 100 - 0.25))))
        recent = 0
        const last = path.slice(Math.floor(path.length / 2))
        if (path.length >= 100 * Math.max(3, d / 2)) {
          const { cov } = moments(last), small = width.map(s => (1e-3 * s) ** 2)
          const next = cholesky(cov.map((row, i) => row.map((c, j) => c + (i === j ? small[i] : 0))))
          if (next) { if (path.length < 100 * Math.max(3, d / 2) + 100) scale = 2.38 / Math.sqrt(d); L = next }
        }
      }
    }
    return path.slice(learn)
  })
  const parts = all.map(moments), n = steps - learn
  const r = start.map((_, i) => {
    const within = parts.reduce((s, m) => s + m.cov[i][i], 0) / walks, mid = parts.reduce((s, m) => s + m.mean[i], 0) / walks
    const between = parts.reduce((s, m) => s + (m.mean[i] - mid) ** 2, 0) / Math.max(1, walks - 1)
    return Math.sqrt((within * (n - 1)) / n / within + between / within)
  })
  return { samples: all.flat(), best, accepted: accepted / (walks * n), r }
}

export function moments(samples: number[][]): { mean: number[], cov: number[][] } {
  const d = samples[0].length, mean = new Array(d).fill(0), cov = Array.from({ length: d }, () => new Array(d).fill(0))
  for (const s of samples) for (let i = 0; i < d; i++) mean[i] += s[i] / samples.length
  for (const s of samples) for (let i = 0; i < d; i++) for (let j = 0; j <= i; j++) cov[i][j] += ((s[i] - mean[i]) * (s[j] - mean[j])) / (samples.length - 1)
  for (let i = 0; i < d; i++) for (let j = i + 1; j < d; j++) cov[i][j] = cov[j][i]
  return { mean, cov }
}
