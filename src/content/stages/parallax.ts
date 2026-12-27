import type { Stage } from '../../sim/pipeline/stage'
import { MASK } from '../../sim/pipeline/image'
import { median } from '../../sim/pipeline/imageops'
import { ARCSEC, DEG } from '../../sim/astro/constants'
import { radecToVector, vectorToRadec } from '../../sim/astro/frames'
import { fromStandard, pixelToStandard, tangentPlane } from '../../sim/sky/projection'
import {
  KIND, isPointlike, type AstrometricCatalog, type ParallaxSolution, type StarAstrometry,
} from '../products'

/**
 * Trigonometric parallax and proper motion from repeated frames of one
 * field, measured against the field's own background stars: relative
 * astrometry, as ground-based parallax programmes have done since
 * Schlesinger (1910) and CCD programmes since Monet et al. (1992, AJ 103, 638).
 *
 * 1. Every frame's positions are put on the standard coordinates (ξ east,
 *    η north) its header nominally implies (pixel scale, field rotation),
 *    then aligned to a master frame by voting on offsets of bright stars.
 * 2. Reference stars: faint, unnamed, point-like sources seen in most
 *    frames (galaxies are left out: their centres are measured worse than
 *    their errors say). Their distances are unknown and are not assumed; they
 *    are far (most field stars fainter than V = 15 are a kiloparsec or more
 *    away). Each frame gets a plate solution (linear: offset, scale,
 *    rotation, shear) that maps its reference stars onto their places at
 *    that date, and their mean positions and proper motions are re-derived
 *    from all frames, iterated with outlier clipping.
 *    The positions are thus tied to the background, never to catalog
 *    positions that already contain the parallax (the calibrate stage's
 *    solution does exactly that, which is fine for a map and useless here).
 * 3. The scatter of the reference stars about their mean positions, beyond
 *    their photon-noise errors, measures an error floor (here mostly
 *    faint neighbours and the flat field's own noise; in real data, also guiding and
 *    optical distortions). It is added in quadrature to every position.
 * 4. Each target (a named star, seen in at least three frames, not saturated)
 *    gets the five-parameter fit
 *      ξ(t) = ξ₀ + μα* τ + ϖ Pα(t),   η(t) = η₀ + μδ τ + ϖ Pδ(t),
 *    τ in years from the mean epoch, with the parallax factors from the
 *    observer's heliocentric position (X, Y, Z) in AU at each mid-exposure
 *    (e.g. Green, Spherical Astronomy, §11; the Hipparcos Catalogue vol. 1,
 *    §1.2.8):
 *      Pα = X sin α − Y cos α,   Pδ = X cos α sin δ + Y sin α sin δ − Z cos δ.
 *    From 35 AU out the parallax factors are up to 35 times the
 *    Earth's; but over a small part of the orbit they grow almost linearly
 *    with time, like a proper motion, and only their curvature counts.
 *
 * What is left out, and how large it is: the parallax and proper motion are
 * relative to the reference stars. Their mean parallax (about 0.5 mas for
 * the simulated stars) and mean proper motion are absorbed by the
 * plate solutions, so the parallax comes out short by that much (the
 * "correction to absolute parallax", which real programmes take from a
 * Galactic model). It is below the errors here and is not applied. Differential aberration (a scale change of about 1e-4
 * between epochs) is absorbed by the linear plate solution.
 */

const DAYS_PER_YEAR = 365.25
const CATALOG_ERROR = 0.1 // mas: Gaia DR3 gives these stars' parallaxes to 0.05-0.1

type Vec2 = [number, number]

/** Plate models: rows of the design matrix for ξ and η of a point (u, v). */
const MODELS: Record<string, { n: number, rows: (u: number, v: number) => [number[], number[]] }> = {
  // ξ' = a u + b v + c,  η' = d u + e v + f
  linear: { n: 6, rows: (u, v) => [[u, v, 1, 0, 0, 0], [0, 0, 0, u, v, 1]] },
  // ξ' = a u − b v + c,  η' = b u + a v + d  (offset, rotation, scale)
  similarity: { n: 4, rows: (u, v) => [[u, -v, 1, 0], [v, u, 0, 1]] },
}

/** Inverse of a small symmetric positive-definite matrix (Gauss–Jordan with partial pivoting), or null if singular. */
function invert(m: number[][]): number[][] | null {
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
function leastSquares(rows: number[][], targets: number[], weights: number[], n: number): { p: number[], cov: number[][] } | null {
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

interface Plate { p: number[], cov: number[][] }

const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i], 0)

function applyPlate(model: typeof MODELS[string], plate: Plate, u: number, v: number): Vec2 {
  const [rx, ry] = model.rows(u, v)
  return [dot(rx, plate.p), dot(ry, plate.p)]
}

/** Variance (per axis, mean of ξ and η) of a plate-transformed position, from the plate's own uncertainty. */
function plateVariance(model: typeof MODELS[string], plate: Plate, u: number, v: number): number {
  const [rx, ry] = model.rows(u, v)
  const q = (r: number[]) => dot(r, plate.cov.map(row => dot(row, r)))
  return 0.5 * (q(rx) + q(ry))
}

function fitPlate(model: typeof MODELS[string], pts: { u: number, v: number, X: number, Y: number, w: number }[]): Plate | null {
  if (pts.length < model.n) return null
  const rows: number[][] = [], t: number[] = [], w: number[] = []
  for (const q of pts) {
    const [rx, ry] = model.rows(q.u, q.v)
    rows.push(rx, ry); t.push(q.X, q.Y); w.push(q.w, q.w)
  }
  return leastSquares(rows, t, w, model.n)
}

const identity = (model: typeof MODELS[string], dx: number, dy: number): Plate => ({
  p: model.n === 6 ? [1, 0, dx, 0, 1, dy] : [1, 0, dx, dy],
  cov: Array.from({ length: model.n }, () => new Array(model.n).fill(0)),
})

/** Parallax factors (AU) of a star at (α, δ) for an observer at heliocentric ICRS position (X, Y, Z) in AU. */
export function parallaxFactors(raDeg: number, decDeg: number, obs: readonly number[]): Vec2 {
  const a = raDeg * DEG, d = decDeg * DEG
  const [X, Y, Z] = obs
  return [
    X * Math.sin(a) - Y * Math.cos(a),
    X * Math.cos(a) * Math.sin(d) + Y * Math.sin(a) * Math.sin(d) - Z * Math.cos(d),
  ]
}

/** Positions less their best straight line in time (least squares). */
function bend(pts: { day: number, x: number, y: number }[]): { day: number, dx: number, dy: number }[] {
  const mean = (f: (p: typeof pts[number]) => number) => pts.reduce((a, p) => a + f(p), 0) / pts.length
  const t0 = mean(p => p.day), x0 = mean(p => p.x), y0 = mean(p => p.y)
  const tt = mean(p => (p.day - t0) ** 2) || 1
  const vx = mean(p => (p.day - t0) * (p.x - x0)) / tt, vy = mean(p => (p.day - t0) * (p.y - y0)) / tt
  return pts.map(p => ({
    day: +p.day.toFixed(2), dx: +(p.x - x0 - vx * (p.day - t0)).toFixed(2), dy: +(p.y - y0 - vy * (p.day - t0)).toFixed(2),
  }))
}

interface Frame {
  id: string
  cat: AstrometricCatalog
  u: number[]       // arcsec, nominal standard coordinates
  v: number[]
  s2: number[]      // arcsec², centroid variance per axis
  good: boolean[]
}

export const stage: Stage = {
  id: 'parallax',
  version: '2',
  name: 'Parallax and proper motion',
  description:
    'Tie repeated frames of one field to its faint background stars, then fit the bend in each nearby star\'s path '
    + '(parallax: its distance) and its steady drift (proper motion) as your world carries you around the Sun.',
  inputs: [
    { name: 'catalogs', label: 'Astrometric catalogs of one field, at several epochs', kind: KIND.ASTROMETRIC_CATALOG,
      min: 4, max: 64 },
  ],
  params: {
    plateModel: { type: 'select', label: 'Plate solution', default: 'linear', options: ['linear', 'similarity'],
      help: 'Linear: offset, scale, rotation and shear per frame (six numbers). Similarity: offset, scale and '
        + 'rotation only (four).' },
    matchRadius: { type: 'number', label: 'Match radius', default: 1.5, min: 0.3, max: 10, step: 0.1, unit: '″',
      help: 'How close a star must fall to its position in the master frame to count as the same star.' },
    refMinSnr: { type: 'number', label: 'Reference star S/N', default: 20, min: 3, max: 200, step: 1,
      help: 'Faintest reference stars used for the plate solutions.' },
    refCoverage: { type: 'number', label: 'Reference star coverage', default: 0.75, min: 0.3, max: 1, step: 0.05,
      help: 'Fraction of frames a reference star must be measured in.' },
    clip: { type: 'number', label: 'Outlier clip', default: 4, min: 2, max: 10, step: 0.5, unit: 'σ' },
    minRefs: { type: 'number', label: 'Minimum reference stars', default: 8, min: 4, max: 100, step: 1 },
    minSignificance: { type: 'number', label: 'Required significance', default: 5, min: 2, max: 50, step: 1, unit: 'σ',
      help: 'The parallax must be at least this many times its error.' },
  },
  outputKinds: [KIND.PARALLAX_SOLUTION],
  run(inputs, params, ctx) {
    const model = MODELS[params.plateModel as string] ?? MODELS.linear
    const matchR = params.matchRadius as number
    const clip = params.clip as number
    const list = inputs.catalogs
      .map(p => ({ id: p.id, cat: p.data as AstrometricCatalog }))
      .sort((a, b) => a.cat.epochJD - b.cat.epochJD || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

    // All frames must be of one field with one instrument.
    const h0 = list[0].cat.header
    const fieldWidth = Math.min(list[0].cat.width, list[0].cat.height) * h0.pixelScale // arcsec
    const c0 = radecToVector(h0.pointing.ra * DEG, h0.pointing.dec * DEG)
    for (const { cat } of list) {
      if (cat.header.instrumentId !== h0.instrumentId) {
        throw new Error('These frames were taken with different instruments. Use frames from one telescope.')
      }
      const c = radecToVector(cat.header.pointing.ra * DEG, cat.header.pointing.dec * DEG)
      if (Math.acos(Math.min(1, c.dot(c0))) / ARCSEC > 0.25 * fieldWidth) {
        throw new Error('These frames are not all of the same field. Choose repeated frames of one field.')
      }
    }

    // 1. Nominal standard coordinates of every star in every frame.
    const frames: Frame[] = list.map(({ id, cat }) => {
      const scale = cat.header.pixelScale * ARCSEC
      const u: number[] = [], v: number[] = [], s2: number[] = [], good: boolean[] = []
      for (let i = 0; i < cat.x.length; i++) {
        const [xi, eta] = pixelToStandard(cat.x[i], cat.y[i], scale, cat.header.pointing.rotation, cat.width, cat.height)
        u.push(xi / ARCSEC); v.push(eta / ARCSEC)
        s2.push(((cat.xErr[i] ** 2 + cat.yErr[i] ** 2) / 2) * cat.header.pixelScale ** 2)
        good.push(!(cat.flags[i] & (MASK.SATURATED | MASK.COSMIC | MASK.EDGE)) && Number.isFinite(cat.xErr[i]))
      }
      return { id, cat, u, v, s2, good }
    })
    const nF = frames.length
    const refMinSnr = params.refMinSnr as number
    const usable = (f: Frame, i: number) => f.good[i] && f.cat.snr[i] >= refMinSnr && !f.cat.known[i] && isPointlike(f.cat, i)
    let m = 0
    for (let f = 1; f < nF; f++) {
      if (frames[f].good.filter((_, i) => usable(frames[f], i)).length > frames[m].good.filter((_, i) => usable(frames[m], i)).length) m = f
    }
    const M = frames[m]

    // Align each frame to the master: vote on the offset between bright stars, then match and fit.
    const brightest = (f: Frame) => f.u.map((_, i) => i).filter(i => usable(f, i))
      .sort((a, b) => f.cat.flux[b] - f.cat.flux[a]).slice(0, 60)
    const masterIdx = M.u.map((_, i) => i).filter(i => M.good[i])
    const nearestMaster = (X: number, Y: number, r: number) => {
      let best = -1, bd = r
      for (const j of masterIdx) {
        const d = Math.hypot(M.u[j] - X, M.v[j] - Y)
        if (d < bd) { bd = d; best = j }
      }
      return best
    }
    const plates: Plate[] = frames.map(() => identity(model, 0, 0))
    const matchTo: number[][] = frames.map(() => [])  // frame star → master star, or −1
    const mb = brightest(M)
    for (let f = 0; f < nF; f++) {
      const F = frames[f]
      if (f !== m) {
        const bin = 2 // arcsec
        const votes = new Map<string, number>()
        let best = { n: 0, dx: 0, dy: 0 }
        for (const i of brightest(F)) for (const j of mb) {
          const bx = Math.round((M.u[j] - F.u[i]) / bin), by = Math.round((M.v[j] - F.v[i]) / bin)
          const key = `${bx},${by}`
          const n = (votes.get(key) ?? 0) + 1
          votes.set(key, n)
          if (n > best.n) best = { n, dx: bx * bin, dy: by * bin }
        }
        plates[f] = identity(model, best.dx, best.dy)
        for (let iter = 0; iter < 4; iter++) {
          const r = iter === 0 ? Math.max(matchR, 3 * bin) : matchR
          const pairs: { i: number, j: number, d: number }[] = []
          for (let i = 0; i < F.u.length; i++) {
            if (!usable(F, i)) continue
            const [X, Y] = applyPlate(model, plates[f], F.u[i], F.v[i])
            const j = nearestMaster(X, Y, r)
            if (j >= 0 && !M.cat.known[j]) pairs.push({ i, j, d: Math.hypot(M.u[j] - X, M.v[j] - Y) })
          }
          const cut = iter === 0 ? Infinity : Math.max(0.05, 3 * 1.4826 * median(pairs.map(p => p.d)))
          const fit = fitPlate(model, pairs.filter(p => p.d < cut).map(p => ({ u: F.u[p.i], v: F.v[p.i], X: M.u[p.j], Y: M.v[p.j], w: 1 })))
          if (fit) plates[f] = fit
        }
      }
      // Final one-to-one matching (nearest wins).
      const claim = new Map<number, { i: number, d: number }>()
      for (let i = 0; i < F.u.length; i++) {
        if (!F.good[i]) continue
        const [X, Y] = applyPlate(model, plates[f], F.u[i], F.v[i])
        const j = nearestMaster(X, Y, matchR)
        if (j < 0) continue
        const d = Math.hypot(M.u[j] - X, M.v[j] - Y)
        const prev = claim.get(j)
        if (!prev || d < prev.d) claim.set(j, { i, d })
      }
      matchTo[f] = new Array(F.u.length).fill(-1)
      for (const [j, { i }] of claim) matchTo[f][i] = j
    }

    // 2. Reference stars: unnamed master stars measured in most frames.
    const need = Math.max(3, Math.ceil((params.refCoverage as number) * nF))
    const byMaster = new Map<number, number[]>() // master star → index in each frame (−1 if missing)
    for (let f = 0; f < nF; f++) {
      matchTo[f].forEach((j, i) => {
        if (j < 0) return
        if (!byMaster.has(j)) byMaster.set(j, new Array(nF).fill(-1))
        byMaster.get(j)![f] = i
      })
    }
    const refs = [...byMaster.entries()]
      .filter(([j, idx]) => usable(M, j) && idx.filter((i, f) => i >= 0 && usable(frames[f], i)).length >= need)
      .map(([j, idx]) => ({ j, idx: idx.map((i, f) => (i >= 0 && usable(frames[f], i) ? i : -1)), on: true }))
    const P: Vec2[] = refs.map(r => [M.u[r.j], M.v[r.j]])
    const P0: Vec2[] = P.map(p => [p[0], p[1]])
    // Their proper motions, arcsec per year about the mean epoch: over years
    // the background stars drift too, by more than their centroid errors.
    const V: Vec2[] = refs.map(() => [0, 0])
    const jdMean = frames.reduce((a, F) => a + F.cat.epochJD, 0) / nF
    const tauOf = frames.map(F => (F.cat.epochJD - jdMean) / DAYS_PER_YEAR)
    const moving = Math.max(...tauOf) - Math.min(...tauOf) > 0.1 // weeks apart at least, or there is no motion to see
    const placeOf = (k: number, f: number): Vec2 => [P[k][0] + V[k][0] * tauOf[f], P[k][1] + V[k][1] * tauOf[f]]
    const use = refs.map(r => r.idx.map(i => i >= 0))
    let floor2 = 0 // arcsec²
    const q: Vec2[][] = refs.map(() => frames.map(() => [NaN, NaN] as Vec2))
    const frameRefs = new Array(nF).fill(0)

    const solvePlates = () => {
      for (let f = 0; f < nF; f++) {
        const F = frames[f]
        const pts = refs.flatMap((r, k) => (r.on && use[k][f])
          ? [{ u: F.u[r.idx[f]], v: F.v[r.idx[f]], X: placeOf(k, f)[0], Y: placeOf(k, f)[1], w: 1 / (F.s2[r.idx[f]] + floor2) }] : [])
        frameRefs[f] = pts.length
        const fit = pts.length >= model.n + 2 ? fitPlate(model, pts) : null
        if (fit) plates[f] = fit
        refs.forEach((r, k) => {
          q[k][f] = r.idx[f] >= 0 ? applyPlate(model, plates[f], F.u[r.idx[f]], F.v[r.idx[f]]) : [NaN, NaN]
        })
      }
    }
    for (let iter = 0; iter < 8; iter++) {
      solvePlates()
      // Each star's mean position and proper motion from every frame: a weighted straight line in time.
      refs.forEach((r, k) => {
        if (!r.on) return
        let sw = 0, st = 0, stt = 0
        const sx = [0, 0], sxt = [0, 0]
        for (let f = 0; f < nF; f++) {
          if (!use[k][f]) continue
          const w = 1 / (frames[f].s2[r.idx[f]] + floor2), t = tauOf[f]
          sw += w; st += w * t; stt += w * t * t
          for (const c of [0, 1]) { sx[c] += w * q[k][f][c]; sxt[c] += w * t * q[k][f][c] }
        }
        const det = sw * stt - st * st
        for (const c of [0, 1]) {
          V[k][c] = moving && det > 1e-6 * sw * sw ? (sw * sxt[c] - st * sx[c]) / det : 0
          P[k][c] = (sx[c] - V[k][c] * st) / sw
        }
      })
      // Pin the frame to the master's nominal axes, and to zero mean motion:
      // a plate change common to all frames, or growing steadily through
      // them, is not measurable.
      const on = refs.map((_, k) => k).filter(k => refs[k].on)
      const g = fitPlate(model, on.map(k => ({ u: P[k][0], v: P[k][1], X: P0[k][0], Y: P0[k][1], w: 1 })))
      if (g) for (const k of on) P[k] = applyPlate(model, g, P[k][0], P[k][1])
      const drift = moving ? fitPlate(model, on.map(k => ({ u: P[k][0], v: P[k][1], X: V[k][0], Y: V[k][1], w: 1 }))) : null
      if (drift) {
        for (const k of on) {
          const d = applyPlate(model, drift, P[k][0], P[k][1])
          V[k] = [V[k][0] - d[0], V[k][1] - d[1]]
        }
      }
      // Error floor: the extra variance that makes the reference stars' χ² equal its degrees of freedom.
      const res: { r2: number, s2: number }[] = []
      let nMeas = 0
      refs.forEach((r, k) => {
        if (!r.on) return
        for (let f = 0; f < nF; f++) {
          if (!use[k][f]) continue
          nMeas++
          res.push({ r2: (q[k][f][0] - placeOf(k, f)[0]) ** 2 + (q[k][f][1] - placeOf(k, f)[1]) ** 2, s2: frames[f].s2[r.idx[f]] })
        }
      })
      const free = moving ? 2 : 1 // position and motion, or position alone, per axis; the same for the frame's freedom
      const dof = 2 * nMeas - (nF - free) * model.n - 2 * free * on.length
      const chi = (s2f: number) => res.reduce((s, e) => s + e.r2 / (e.s2 + s2f), 0) - dof
      if (dof > 0 && chi(0) > 0) {
        let lo = 0, hi = 1
        while (chi(hi * hi) > 0 && hi < 100) hi *= 2
        for (let k = 0; k < 60; k++) { const mid = (lo + hi) / 2; if (chi(mid * mid) > 0) lo = mid; else hi = mid }
        floor2 = hi * hi
      } else floor2 = 0
      // Clip outlying measurements; drop stars that lose too many (they move: near stars, or blends).
      refs.forEach((r, k) => {
        if (!r.on) return
        for (let f = 0; f < nF; f++) {
          if (r.idx[f] < 0) continue
          const s = Math.sqrt(frames[f].s2[r.idx[f]] + floor2)
          use[k][f] = Math.max(Math.abs(q[k][f][0] - placeOf(k, f)[0]), Math.abs(q[k][f][1] - placeOf(k, f)[1])) < clip * s
        }
        if (use[k].filter(Boolean).length < need) r.on = false
      })
    }
    solvePlates()
    const nRefs = refs.filter(r => r.on).length
    // A frame with too few reference stars has no trustworthy plate solution: leave it out of the fits.
    const tied = frameRefs.map(n => n >= model.n + 2)
    const nTied = tied.filter(Boolean).length
    const refRms = frames.map((_, f) => {
      const d = refs.flatMap((r, k) => (r.on && use[k][f])
        ? [((q[k][f][0] - placeOf(k, f)[0]) ** 2 + (q[k][f][1] - placeOf(k, f)[1]) ** 2) / 2] : [])
      return d.length ? Math.sqrt(d.reduce((a, b) => a + b, 0) / d.length) * 1000 : NaN
    })

    // 4. Five-parameter fits of the named stars.
    const tpM = tangentPlane(M.cat.header.pointing.ra, M.cat.header.pointing.dec)
    const ids = [...new Set(frames.flatMap(F => F.cat.known.filter(Boolean)))].sort()
    const stars: (StarAstrometry & { series: { day: number, dx: number, dy: number }[] })[] = []
    const jd0 = frames[0].cat.epochJD
    for (const id of ids) {
      const obs: { f: number, X: number, Y: number, s2: number, jd: number }[] = []
      for (let f = 0; f < nF; f++) {
        const F = frames[f]
        const i = F.cat.known.indexOf(id)
        if (i < 0 || !F.good[i] || !tied[f]) continue
        const [X, Y] = applyPlate(model, plates[f], F.u[i], F.v[i])
        obs.push({ f, X, Y, jd: F.cat.epochJD, s2: F.s2[i] + floor2 + plateVariance(model, plates[f], F.u[i], F.v[i]) })
      }
      if (obs.length < 3) continue
      const where = vectorToRadec(fromStandard(tpM, obs[0].X * ARCSEC, obs[0].Y * ARCSEC))
      const ra = where.ra / DEG, dec = where.dec / DEG
      const jdRef = obs.reduce((s, o) => s + o.jd, 0) / obs.length
      let keep = obs.map(() => true)
      let fit: { p: number[], cov: number[][] } | null = null
      let chi2 = 0, dof = 0
      const design = obs.map(o => {
        const tau = (o.jd - jdRef) / DAYS_PER_YEAR
        const [pa, pd] = parallaxFactors(ra, dec, frames[o.f].cat.header.observerAU)
        return [[1, 0, tau, 0, pa], [0, 1, 0, tau, pd]]
      })
      for (let pass = 0; pass < 3; pass++) {
        const rows: number[][] = [], t: number[] = [], w: number[] = []
        obs.forEach((o, k) => {
          if (!keep[k]) return
          rows.push(design[k][0], design[k][1]); t.push(o.X, o.Y); w.push(1 / o.s2, 1 / o.s2)
        })
        fit = leastSquares(rows, t, w, 5)
        if (!fit) break
        chi2 = 0
        const next = obs.map((o, k) => {
          const rx = o.X - dot(design[k][0], fit!.p), ry = o.Y - dot(design[k][1], fit!.p)
          if (keep[k]) chi2 += (rx * rx + ry * ry) / o.s2
          return Math.max(Math.abs(rx), Math.abs(ry)) < clip * Math.sqrt(o.s2)
        })
        dof = 2 * keep.filter(Boolean).length - 5
        if (next.filter(Boolean).length < 4 || next.every((v, k) => v === keep[k])) break
        keep = next
      }
      if (!fit) continue
      const inflate = dof > 0 ? Math.max(1, Math.sqrt(chi2 / dof)) : 1
      const err = (k: number) => Math.sqrt(fit!.cov[k][k]) * inflate * 1000
      const catalogParallax = ctx.sky.nearby().find(s => s.id === id)?.parallax ?? 0
      const p = fit.p
      stars.push({
        id, ra: +ra.toFixed(6), dec: +dec.toFixed(6),
        parallax: +(p[4] * 1000).toFixed(3), parallaxErr: +err(4).toFixed(3),
        pmra: +(p[2] * 1000).toFixed(2), pmdec: +(p[3] * 1000).toFixed(2),
        pmraErr: +err(2).toFixed(2), pmdecErr: +err(3).toFixed(2),
        chi2: +chi2.toFixed(3), dof, epochs: keep.filter(Boolean).length, catalogParallax: +catalogParallax.toFixed(3),
        // For the plots: how the path bends, i.e. what is left of the
        // motion once its best straight line in time is taken out.
        series: bend(obs.map(o => ({ day: o.jd - jd0, x: o.X * 1000, y: o.Y * 1000 }))),
      })
    }
    stars.sort((a, b) => b.parallax / b.parallaxErr - a.parallax / a.parallaxErr)

    // Observer baseline: the widest separation between two epochs' observer positions.
    let baseline = 0
    for (const a of frames) for (const b of frames) {
      const [x, y, z] = a.cat.header.observerAU, [x2, y2, z2] = b.cat.header.observerAU
      baseline = Math.max(baseline, Math.hypot(x - x2, y - y2, z - z2))
    }
    const span = frames[nF - 1].cat.epochJD - frames[0].cat.epochJD

    const solution: ParallaxSolution = {
      catalogs: frames.map(F => F.id),
      instrumentId: h0.instrumentId,
      field: { ra: h0.pointing.ra, dec: h0.pointing.dec },
      referenceEpochJD: +(frames.reduce((s, F) => s + F.cat.epochJD, 0) / nF).toFixed(5),
      references: nRefs,
      errorFloor: +(Math.sqrt(floor2) * 1000).toFixed(2),
      frames: frames.map((F, f) => ({
        jd: F.cat.epochJD, observerAU: F.cat.header.observerAU, refRms: +refRms[f].toFixed(2), refs: frameRefs[f],
      })),
      stars: stars.map(({ series: _series, ...s }) => s),
    }

    const minRefs = params.minRefs as number
    const minSig = params.minSignificance as number
    const top = stars[0]
    const sig = top ? top.parallax / top.parallaxErr : 0
    const redChi = top && top.dof > 0 ? top.chi2 / top.dof : NaN
    const catDiff = top && top.catalogParallax > 0 ? Math.abs(top.parallax - top.catalogParallax) / Math.hypot(top.parallaxErr, CATALOG_ERROR) : 0
    const passed = nTied >= 4 && nRefs >= minRefs && !!top && sig >= minSig && !(redChi > 4) && catDiff < 3
    const starDiagnostics = stars.slice(0, 3).flatMap(s => {
      const d = 1000 / s.parallax
      const dErr = (d * s.parallaxErr) / s.parallax
      const sigma = s.parallax / s.parallaxErr
      return [
        { type: 'value' as const, label: `${s.id}: parallax`, value: `${s.parallax.toFixed(1)} ± ${s.parallaxErr.toFixed(1)}`,
          unit: 'mas', pass: sigma >= minSig,
          help: `${sigma.toFixed(1)}σ from ${s.epochs} frames, relative to the reference stars.` },
        ...(s.parallax > 0 ? [{ type: 'value' as const, label: `${s.id}: distance`, value: `${d.toFixed(2)} ± ${dErr.toFixed(2)}`, unit: 'pc',
          help: `${(d * 3.2616).toFixed(1)} light years.` }] : []),
        ...(s.catalogParallax > 0 ? [{ type: 'value' as const, label: `${s.id}: catalog parallax`, value: s.catalogParallax.toFixed(1),
          unit: 'mas', pass: Math.abs(s.parallax - s.catalogParallax) < 3 * Math.hypot(s.parallaxErr, CATALOG_ERROR),
          help: 'Gaia, measured from Earth\'s orbit. Yours should agree within the errors.' }] : []),
        { type: 'value' as const, label: `${s.id}: proper motion`, value: `${s.pmra.toFixed(0)}, ${s.pmdec.toFixed(0)}`, unit: 'mas/yr',
          help: `East and north, ± ${s.pmraErr.toFixed(1)} and ${s.pmdecErr.toFixed(1)}.` },
        { type: 'value' as const, label: `${s.id}: χ²/dof`, value: s.dof > 0 ? +(s.chi2 / s.dof).toFixed(2) : '—',
          pass: !(s.chi2 / s.dof > 4), help: 'About 1 if the model and the errors are right.' },
      ]
    })
    const series = stars[0]?.series ?? []
    return {
      outputs: [{ kind: KIND.PARALLAX_SOLUTION, data: solution }],
      passed,
      diagnostics: [
        { type: 'value', label: 'Frames tied to the background', value: `${nTied} of ${nF}`, pass: nTied >= 4,
          help: 'Frames with enough reference stars for a plate solution. Only these are used.' },
        { type: 'value', label: 'Time span', value: +span.toFixed(0), unit: 'days' },
        { type: 'value', label: 'Observer baseline', value: +baseline.toFixed(2), unit: 'AU',
          help: 'The widest distance between two of your observing positions. The bigger, the larger the wobble.' },
        { type: 'value', label: 'Reference stars', value: nRefs, pass: nRefs >= minRefs,
          help: 'Background stars that define the frame the targets move against.' },
        { type: 'value', label: 'Reference star scatter', value: +median(refRms.filter(Number.isFinite)).toFixed(1), unit: 'mas',
          help: 'Median over frames of the reference stars\' rms distance from their mean positions, per axis.' },
        { type: 'value', label: 'Error floor', value: +(Math.sqrt(floor2) * 1000).toFixed(1), unit: 'mas',
          help: 'Scatter beyond photon noise, measured from the reference stars and added to every position.' },
        ...(stars.length ? [] : [{ type: 'value' as const, label: 'Named stars fitted', value: 0, pass: false,
          help: 'No known star was measured, unsaturated, in at least three frames.' }]),
        ...starDiagnostics,
        ...(series.length ? [
          { type: 'curve' as const, label: `${stars[0].id}: wobble east (steady drift removed)`,
            x: series.map(s => s.day), y: series.map(s => s.dx), xLabel: 'days', yLabel: 'mas' },
          { type: 'curve' as const, label: `${stars[0].id}: wobble north (steady drift removed)`,
            x: series.map(s => s.day), y: series.map(s => s.dy), xLabel: 'days', yLabel: 'mas' },
        ] : []),
        { type: 'curve', label: 'Reference star scatter per frame', x: frames.map(F => +(F.cat.epochJD - jd0).toFixed(2)),
          y: refRms.map(r => (Number.isFinite(r) ? +r.toFixed(2) : 0)), xLabel: 'days', yLabel: 'mas' },
      ],
    }
  },
}
