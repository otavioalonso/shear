/** Linear least squares, for the stages that fit models to measurements. */

/** Inverse of a small symmetric positive-definite matrix (Gauss–Jordan with partial pivoting), or null if singular. */
export function invert(m: number[][]): number[][] | null {
  const n = m.length
  const a = m.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))])
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r
    if (!(Math.abs(a[p][c]) > 1e-300)) return null
    ;[a[c], a[p]] = [a[p], a[c]]
    const d = a[c][c]
    for (let j = 0; j < 2 * n; j++) a[c][j] /= d
    for (let r = 0; r < n; r++) {
      if (r === c) continue
      const f = a[r][c]
      if (f === 0) continue
      for (let j = 0; j < 2 * n; j++) a[r][j] -= f * a[c][j]
    }
  }
  return a.map(row => row.slice(n))
}

/** Weighted linear least squares: rows with targets and weights; returns parameters and their covariance. */
export function leastSquares(rows: number[][], targets: number[], weights: number[], n: number): { p: number[], cov: number[][] } | null {
  const N = Array.from({ length: n }, () => new Array(n).fill(0))
  const b = new Array(n).fill(0)
  for (let k = 0; k < rows.length; k++) {
    const r = rows[k], w = weights[k]
    for (let i = 0; i < n; i++) {
      if (r[i] === 0) continue
      b[i] += w * r[i] * targets[k]
      for (let j = 0; j < n; j++) N[i][j] += w * r[i] * r[j]
    }
  }
  const cov = invert(N)
  if (!cov) return null
  const p = cov.map(row => row.reduce((s, v, j) => s + v * b[j], 0))
  return { p, cov }
}
