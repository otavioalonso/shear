import { median } from './imageops'
import { standardToPixel } from '../sky/projection'

/**
 * Matching a frame's detections to known stars, given roughly where the
 * telescope pointed: vote on the offset, over a range of small rotations,
 * then fit a linear plate solution to the matches and repeat.
 */
export interface FieldStar { xi: number, eta: number, vmag: number } // standard coordinates, rad

export interface FieldSolution {
  /** (ξ, η) = (a₀ dx + a₁ dy + a₂, a₃ dx + a₄ dy + a₅), dx, dy pixels from the frame's centre. */
  a: [number, number, number, number, number, number]
  matches: { d: number, r: number }[]
  /** Scatter of the matches about the solution, rad. */
  rms: number
  /** Standard coordinates → pixel. */
  predict: (xi: number, eta: number) => [number, number]
}

/** Least-squares fit of v = a x + b y + c. */
function fitPlane(xs: number[], ys: number[], vs: number[]): [number, number, number] {
  let sxx = 0, sxy = 0, syy = 0, sx = 0, sy = 0, n = 0, sxv = 0, syv = 0, sv = 0
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i], y = ys[i], v = vs[i]
    sxx += x * x; sxy += x * y; syy += y * y; sx += x; sy += y; n++
    sxv += x * v; syv += y * v; sv += v
  }
  // Solve the 3×3 normal equations by Cramer's rule.
  const m = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]]
  const r = [sxv, syv, sv]
  const det = (a: number[][]) =>
    a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0])
    + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0])
  const D = det(m)
  const col = (k: number) => m.map((row, i) => row.map((v, j) => (j === k ? r[i] : v)))
  return [det(col(0)) / D, det(col(1)) / D, det(col(2)) / D]
}

/**
 * Detections and stars that vote: enough that the two lists overlap. In a
 * long exposure hundreds of the brightest stars are saturated and left out,
 * and in a cluster of galaxies the brightest of what is left are no stars.
 */
const VOTERS = 250
const CANDIDATES = 2000
const BIN = 3 // pixels

export function solveField(
  /** Clean detections, brightest first: pixel positions. */
  det: { x: number, y: number }[],
  stars: FieldStar[],
  opts: { scale: number, rotation: number, w: number, h: number, searchPx: number, maxRotation: number, matchRadius: number },
): FieldSolution {
  const { scale, w, h, searchPx, matchRadius } = opts
  const bright = det.slice(0, VOTERS)
  // Only stars that can be in the frame, wherever within the search it really is.
  const reach = searchPx + 0.5 * Math.hypot(w, h)
  const candidates = stars.filter(s => Math.hypot(s.xi, s.eta) / scale < reach).sort((a, b) => a.vmag - b.vmag).slice(0, CANDIDATES)

  let best = { votes: 0, rot: opts.rotation, dx: 0, dy: 0 }
  const half = Math.ceil(searchPx / BIN) + 1, side = 2 * half + 1
  const votes = new Uint16Array(side * side)
  for (let dr = -opts.maxRotation; dr <= opts.maxRotation + 1e-9; dr += 0.25) {
    votes.fill(0)
    for (const s of candidates) {
      const [px, py] = standardToPixel(s.xi, s.eta, scale, opts.rotation + dr, w, h)
      for (const d of bright) {
        const dx = d.x - px, dy = d.y - py
        if (Math.abs(dx) > searchPx || Math.abs(dy) > searchPx) continue
        const bx = Math.round(dx / BIN), by = Math.round(dy / BIN)
        const n = ++votes[(by + half) * side + bx + half]
        if (n > best.votes) best = { votes: n, rot: opts.rotation + dr, dx: bx * BIN, dy: by * BIN }
      }
    }
  }

  // Detections by position, for matching.
  const cell = Math.max(8, 2 * matchRadius)
  const grid = new Map<number, number[]>()
  const key = (gx: number, gy: number) => gy * 65536 + gx
  det.forEach((d, i) => {
    const k = key(Math.floor(d.x / cell), Math.floor(d.y / cell))
    const list = grid.get(k)
    if (list) list.push(i)
    else grid.set(k, [i])
  })

  const cx = (w - 1) / 2, cy = (h - 1) / 2
  let predict = (xi: number, eta: number): [number, number] => {
    const [x, y] = standardToPixel(xi, eta, scale, best.rot, w, h)
    return [x + best.dx, y + best.dy]
  }
  let a: FieldSolution['a'] = [0, 0, 0, 0, 0, 0]
  let matches: FieldSolution['matches'] = []
  let rms = Infinity
  // The vote is good to a bin and an eighth of a degree: match loosely first, then tighten.
  for (let iter = 0; iter < 5; iter++) {
    const R = iter === 0 ? Math.max(matchRadius, 1.5 * BIN) : matchRadius
    const pairs: { d: number, r: number, dist: number }[] = []
    const used = new Set<number>()
    for (let r = 0; r < stars.length; r++) {
      const [px, py] = predict(stars[r].xi, stars[r].eta)
      if (!(px >= 0 && py >= 0 && px <= w - 1 && py <= h - 1)) continue
      let bestD = -1, bestDist = R
      const gx = Math.floor(px / cell), gy = Math.floor(py / cell)
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        for (const d of grid.get(key(gx + i, gy + j)) ?? []) {
          const dist = Math.hypot(det[d].x - px, det[d].y - py)
          if (dist < bestDist) { bestDist = dist; bestD = d }
        }
      }
      if (bestD >= 0 && !used.has(bestD)) { used.add(bestD); pairs.push({ d: bestD, r, dist: bestDist }) }
    }
    if (pairs.length < 3) break
    // Clip outliers beyond 3× the median distance (after the first pass).
    const medDist = median(pairs.map(p => p.dist))
    const kept = iter === 0 ? pairs : pairs.filter(p => p.dist < Math.max(0.3, 3 * medDist))
    const dxs = kept.map(p => det[p.d].x - cx), dys = kept.map(p => det[p.d].y - cy)
    const A = a = [...fitPlane(dxs, dys, kept.map(p => stars[p.r].xi)), ...fitPlane(dxs, dys, kept.map(p => stars[p.r].eta))]
    const D = A[0] * A[4] - A[1] * A[3]
    predict = (xi, eta) => {
      const u = xi - A[2], v = eta - A[5]
      return [cx + (A[4] * u - A[1] * v) / D, cy + (-A[3] * u + A[0] * v) / D]
    }
    matches = kept.map(({ d, r }) => ({ d, r }))
    let ss = 0
    kept.forEach((p, k) => {
      ss += (A[0] * dxs[k] + A[1] * dys[k] + A[2] - stars[p.r].xi) ** 2 + (A[3] * dxs[k] + A[4] * dys[k] + A[5] - stars[p.r].eta) ** 2
    })
    rms = Math.sqrt(ss / kept.length)
  }
  return { a, matches, rms, predict }
}
