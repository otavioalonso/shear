import { Vector3 } from 'three'
import type { Stage } from '../../sim/pipeline/stage'
import { parsePairs } from '../../sim/pipeline/stage'
import type { ImageHeader } from '../../sim/pipeline/image'
import { MASK } from '../../sim/pipeline/image'
import { median } from '../../sim/pipeline/imageops'
import { ARCSEC, DEG } from '../../sim/astro/constants'
import { vectorToRadec } from '../../sim/astro/frames'
import { apparentDirection } from '../../sim/sky/apparent'
import type { SkyModel } from '../../sim/sky/model'
import { fromStandard, tangentPlane, toStandard } from '../../sim/sky/projection'
import { KIND, NO_MAG, type CalibratedCatalog, type SourceCatalog } from '../products'

/**
 * Plate solving by hand. You pair detections in your frame with stars you
 * know; the stage fits the plate solution (pixel → sky) to your pairs and
 * judges it as an astronomer would:
 *
 * - the scatter of the pairs about the fit;
 * - the same, predicting each pair from a fit made without it (leave-one-
 *   out cross-validation): a model with more freedom than your pairs can
 *   pin down fits them well and predicts them badly;
 * - how many other known stars land on a detection when the solution
 *   places them (independent confirmation that the pairs are right).
 *
 * The output is a calibrated catalog, as the automatic stage (calibrate)
 * makes, with the photometric zero point from all matched stars. The fit
 * and the chart of known stars are exported so the solving tool shows
 * exactly what the stage will compute.
 */

/** How far beyond the frame the chart of known stars reaches, deg (room for a mount far off). */
export const CHART_MARGIN = 0.04
/** Pixel offsets are divided by this before fitting, so the terms are of order 1 (conditioning). */
const NORM = 512

export type PlateModel = 'linear' | 'quadratic'
const TERMS: Record<PlateModel, number> = { linear: 3, quadratic: 6 }

/** A known star on the chart: standard coordinates (rad) on the tangent plane at the reported pointing. */
export interface PlateRef { id: string, vmag: number, /** Its brightness does not change. */ steady: boolean, xi: number, eta: number }

/** The known stars around a frame, where they were on its date, seen from where it was taken. */
export function plateReferences(sky: SkyModel, header: ImageHeader, w: number, h: number): PlateRef[] {
  const { ra, dec } = header.pointing
  const tp = tangentPlane(ra, dec)
  const scale = header.pixelScale * ARCSEC
  const radius = 0.5 * Math.hypot(w, h) * scale + CHART_MARGIN * DEG
  const midJD = header.startJD + header.exposure / 2 / 86400
  const observer = new Vector3(...header.observerAU)
  const dir = new Vector3()
  const out: PlateRef[] = []
  for (const s of sky.reference({ ra: ra * DEG, dec: dec * DEG, radius, magLimit: 99 })) {
    apparentDirection(s.ra, s.dec, s.pmra, s.pmdec, s.parallax, midJD, observer, dir)
    const st = toStandard(tp, dir)
    if (st) out.push({ id: s.id, vmag: s.vmag, steady: !s.variable, xi: st[0], eta: st[1] })
  }
  return out.sort((a, b) => a.vmag - b.vmag)
}

function terms(model: PlateModel, u: number, v: number): number[] {
  return model === 'linear' ? [u, v, 1] : [u, v, 1, u * u, u * v, v * v]
}

/** A fitted plate solution: ξ = Σ cξ·t(u, v), η = Σ cη·t(u, v), with u, v the centred, scaled pixel offsets. */
export interface PlateFit {
  model: PlateModel
  cx: number
  cy: number
  cxi: number[]
  ceta: number[]
}

/** Solve the normal equations A c = b (small and symmetric) by Gaussian elimination with pivoting. */
function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length
  const M = A.map((row, i) => [...row, b[i]])
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r
    if (Math.abs(M[p][c]) < 1e-12) return null
    ;[M[c], M[p]] = [M[p], M[c]]
    for (let r = 0; r < n; r++) {
      if (r === c) continue
      const f = M[r][c] / M[c][c]
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]
    }
  }
  return M.map((row, i) => row[n] / row[i])
}

export interface PlatePoint { x: number, y: number, xi: number, eta: number }

/** Least-squares plate solution through the points; null if they cannot determine it. */
export function fitPlate(points: PlatePoint[], model: PlateModel, cx: number, cy: number): PlateFit | null {
  const n = TERMS[model]
  if (points.length < n) return null
  const A = Array.from({ length: n }, () => new Array(n).fill(0))
  const bx = new Array(n).fill(0), by = new Array(n).fill(0)
  for (const p of points) {
    const t = terms(model, (p.x - cx) / NORM, (p.y - cy) / NORM)
    for (let i = 0; i < n; i++) {
      bx[i] += t[i] * p.xi
      by[i] += t[i] * p.eta
      for (let j = 0; j < n; j++) A[i][j] += t[i] * t[j]
    }
  }
  const cxi = solve(A, bx), ceta = solve(A, by)
  return cxi && ceta ? { model, cx, cy, cxi, ceta } : null
}

/** Pixel → standard coordinates (rad). */
export function plateToSky(f: PlateFit, x: number, y: number): [number, number] {
  const t = terms(f.model, (x - f.cx) / NORM, (y - f.cy) / NORM)
  let xi = 0, eta = 0
  for (let i = 0; i < t.length; i++) { xi += f.cxi[i] * t[i]; eta += f.ceta[i] * t[i] }
  return [xi, eta]
}

/** Standard coordinates → pixel: the linear part inverted, then Newton steps for the distortion terms. */
export function skyToPlate(f: PlateFit, xi: number, eta: number): [number, number] {
  const [a, b, c] = f.cxi, [d, e, g] = f.ceta
  const det = a * e - b * d
  let u = (e * (xi - c) - b * (eta - g)) / det
  let v = (-d * (xi - c) + a * (eta - g)) / det
  if (f.model !== 'linear') {
    for (let k = 0; k < 6; k++) {
      const [px, py] = plateToSky(f, f.cx + u * NORM, f.cy + v * NORM)
      // Jacobian of the quadratic model in (u, v).
      const j11 = f.cxi[0] + 2 * f.cxi[3] * u + f.cxi[4] * v, j12 = f.cxi[1] + f.cxi[4] * u + 2 * f.cxi[5] * v
      const j21 = f.ceta[0] + 2 * f.ceta[3] * u + f.ceta[4] * v, j22 = f.ceta[1] + f.ceta[4] * u + 2 * f.ceta[5] * v
      const dj = j11 * j22 - j12 * j21
      const rx = xi - px, ry = eta - py
      u += (j22 * rx - j12 * ry) / dj
      v += (-j21 * rx + j11 * ry) / dj
    }
  }
  return [f.cx + u * NORM, f.cy + v * NORM]
}

/** How well a set of pairs pins a model down: scatter about the fit, and leave-one-out, in pixels. */
export interface PlateScore {
  fit: PlateFit | null
  /** Per pair: where the solution puts the known star, minus the detection (pixels). */
  residuals: [number, number][]
  rms: number
  /** Each pair predicted by the fit to all the others; NaN until there are enough pairs. */
  loo: number
}

export function scorePlate(points: PlatePoint[], model: PlateModel, cx: number, cy: number): PlateScore {
  const fit = fitPlate(points, model, cx, cy)
  if (!fit) return { fit: null, residuals: [], rms: NaN, loo: NaN }
  const residuals = points.map(p => {
    const [x, y] = skyToPlate(fit, p.xi, p.eta)
    return [x - p.x, y - p.y] as [number, number]
  })
  const rms = Math.sqrt(residuals.reduce((s, [dx, dy]) => s + dx * dx + dy * dy, 0) / points.length)
  let loo = NaN
  if (points.length > TERMS[model]) {
    let ss = 0
    for (let i = 0; i < points.length; i++) {
      const f = fitPlate(points.filter((_, j) => j !== i), model, cx, cy)
      if (!f) return { fit, residuals, rms, loo: NaN }
      const [x, y] = skyToPlate(f, points[i].xi, points[i].eta)
      ss += (x - points[i].x) ** 2 + (y - points[i].y) ** 2
    }
    loo = Math.sqrt(ss / points.length)
  }
  return { fit, residuals, rms, loo }
}

/** Minimum pairs for a solution to count, whatever the model. */
export const MIN_PAIRS = 6

export const stage: Stage = {
  id: 'plate-solve',
  version: '3',
  name: 'Plate solve (by hand)',
  description:
    'Lay the chart of stars you know over your frame, pair stars with detections, and fit where each pixel '
    + 'points on the sky. Six good pairs across the frame are enough for a linear solution.',
  inputs: [{ name: 'sources', label: 'Source catalog', kind: KIND.SOURCE_CATALOG }],
  params: {
    pairs: { type: 'pairs', label: 'Your pairs', help: 'Detections paired with known stars, made on the chart.' },
    model: { type: 'select', label: 'Model', default: 'linear', options: ['linear', 'quadratic'],
      help: 'Linear: shift, rotation, scale and shear (6 numbers). Quadratic adds the corrector\'s distortion (12): '
        + 'it needs more pairs, spread to the corners, or it fits your pairs and nothing else.' },
    confirmRadius: { type: 'number', label: 'Confirm radius', default: 2, min: 0.5, max: 6, step: 0.5, unit: 'pixels',
      help: 'Other known stars count as confirmations when the solution puts them this close to a detection.' },
  },
  outputKinds: [KIND.CALIBRATED_CATALOG],
  run(inputs, params, ctx) {
    const product = inputs.sources[0]
    const cat = product.data as SourceCatalog
    const { header, width: w, height: h } = cat
    const cx = (w - 1) / 2, cy = (h - 1) / 2
    const model = params.model as PlateModel
    const refs = plateReferences(ctx.sky, header, w, h)
    const refById = new Map(refs.map((r, i) => [r.id, i]))

    // The pairs as given: unknown stars or detections are set aside, not guessed at.
    const pairs = parsePairs(params.pairs)
    const usable = pairs.filter(([i, id]) => i < cat.x.length && refById.has(id))
    const points = usable.map(([i, id]) => {
      const r = refs[refById.get(id)!]
      return { x: cat.x[i], y: cat.y[i], xi: r.xi, eta: r.eta }
    })
    const score = scorePlate(points, model, cx, cy)
    const fit = score.fit

    // Confirmation: other known stars the solution puts on a detection.
    const matched = new Map<number, number>() // detection → reference
    for (const [i, id] of usable) matched.set(i, refById.get(id)!)
    let confirmed = 0
    if (fit) {
      const cell = 8
      const grid = new Map<number, number[]>()
      const key = (gx: number, gy: number) => gy * 4096 + gx
      for (let i = 0; i < cat.x.length; i++) {
        if (cat.flags[i] & MASK.EDGE) continue
        const k = key(Math.floor(cat.x[i] / cell), Math.floor(cat.y[i] / cell))
        grid.set(k, [...(grid.get(k) ?? []), i])
      }
      const radius = params.confirmRadius as number
      const taken = new Set(matched.keys())
      const paired = new Set(matched.values())
      for (let r = 0; r < refs.length; r++) {
        if (paired.has(r)) continue
        const [x, y] = skyToPlate(fit, refs[r].xi, refs[r].eta)
        if (!(x >= 0 && y >= 0 && x <= w - 1 && y <= h - 1)) continue
        let best = -1, bestD = radius
        const gx = Math.floor(x / cell), gy = Math.floor(y / cell)
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          for (const i of grid.get(key(gx + dx, gy + dy)) ?? []) {
            const d = Math.hypot(cat.x[i] - x, cat.y[i] - y)
            if (d < bestD && !taken.has(i)) { bestD = d; best = i }
          }
        }
        if (best >= 0) { matched.set(best, r); taken.add(best); confirmed++ }
      }
    }

    // Photometric zero point from every matched star with good signal, but the known variables.
    const t = header.exposure
    const zps = [...matched].filter(([i, r]) => refs[r].steady && cat.flux[i] > 20 * cat.fluxErr[i] && !(cat.flags[i] & MASK.SATURATED))
      .map(([i, r]) => refs[r].vmag + 2.5 * Math.log10(cat.flux[i] / t))
    const zp = zps.length ? median(zps) : NaN
    const zpScatter = zps.length > 2 ? 1.4826 * median(zps.map(z => Math.abs(z - zp))) : NaN

    const tp = tangentPlane(header.pointing.ra, header.pointing.dec)
    const midJD = header.startJD + header.exposure / 2 / 86400
    // The linear part as the catalog's WCS (radians per pixel); the distortion terms beside it.
    const lin = fit ? [fit.cxi[0] / NORM, fit.cxi[1] / NORM, fit.cxi[2], fit.ceta[0] / NORM, fit.ceta[1] / NORM, fit.ceta[2]] : [NaN, NaN, NaN, NaN, NaN, NaN]
    const out: CalibratedCatalog = {
      sources: product.id, ra: [], dec: [], mag: [], magErr: [], x: [...cat.x], y: [...cat.y], match: [],
      wcs: {
        crval: [header.pointing.ra, header.pointing.dec], crpix: [cx, cy], a: lin as CalibratedCatalog['wcs']['a'],
        ...(fit && model === 'quadratic' ? { distortion: { norm: NORM, xi: fit.cxi.slice(3), eta: fit.ceta.slice(3) } } : {}),
      },
      zeroPoint: zp, zeroPointScatter: zpScatter,
      astrometricRms: score.rms * header.pixelScale, epochJD: midJD, header, flags: [...cat.flags],
    }
    const v = new Vector3()
    for (let i = 0; i < cat.x.length; i++) {
      if (fit) {
        const [xi, eta] = plateToSky(fit, cat.x[i], cat.y[i])
        const { ra, dec } = vectorToRadec(fromStandard(tp, xi, eta, v))
        out.ra.push(+(ra / DEG).toFixed(7))
        out.dec.push(+(dec / DEG).toFixed(7))
      } else { out.ra.push(NaN); out.dec.push(NaN) }
      const f = cat.flux[i]
      out.mag.push(f > 0 ? +(zp - 2.5 * Math.log10(f / t)).toFixed(4) : NO_MAG)
      out.magErr.push(f > 0 ? +((1.0857 * cat.fluxErr[i]) / f).toFixed(4) : NO_MAG)
      const r = matched.get(i)
      out.match.push(r === undefined ? '' : refs[r].id)
    }

    let offset = NaN
    if (fit) {
      const [xi, eta] = plateToSky(fit, cx, cy)
      offset = Math.acos(Math.min(1, fromStandard(tp, xi, eta, v).dot(tp.centre))) / DEG
    }
    const worst = score.residuals.map(([dx, dy], k) => ({ k, d: Math.hypot(dx, dy) })).sort((a, b) => b.d - a.d)[0]
    const enough = usable.length >= Math.max(MIN_PAIRS, TERMS[model] + 1)
    const predicts = score.loo < 0.5
    const passed = enough && predicts && confirmed >= 10 && zpScatter < 0.15
    // No solution, or no photometry: nothing worth keeping (and NaN cannot be in a product).
    const solved = fit !== null && Number.isFinite(zp) && Number.isFinite(zpScatter)
    return {
      outputs: solved ? [{ kind: KIND.CALIBRATED_CATALOG, data: out }] : [],
      passed: passed && solved,
      diagnostics: [
        { type: 'value', label: 'Pairs', value: usable.length, pass: enough,
          help: `At least ${Math.max(MIN_PAIRS, TERMS[model] + 1)} for this model, spread over the frame.` },
        ...(pairs.length > usable.length ? [{ type: 'value' as const, label: 'Pairs not understood', value: pairs.length - usable.length,
          help: 'Pairs whose detection or star is not in this catalog or chart.' }] : []),
        { type: 'value', label: 'Scatter about the fit', value: Number.isFinite(score.rms) ? +score.rms.toFixed(3) : '—', unit: 'pixels' },
        { type: 'value', label: 'Predicting each pair from the others', value: Number.isFinite(score.loo) ? +score.loo.toFixed(3) : '—',
          unit: 'pixels', pass: predicts,
          help: 'If this is much worse than the scatter about the fit, the model is too free for your pairs: add pairs, or use a simpler model.' },
        ...(worst ? [{ type: 'value' as const, label: 'Worst pair', value: `${usable[worst.k][1]}, ${worst.d.toFixed(2)} px`,
          help: 'A wrong pairing stands out as one large residual: remove it.' }] : []),
        { type: 'value', label: 'Other known stars confirmed', value: confirmed, pass: confirmed >= 10,
          help: 'Known stars you did not pair that the solution puts on a detection: independent proof the solution is right.' },
        { type: 'value', label: 'Mount pointing error', value: Number.isFinite(offset) ? +offset.toFixed(3) : '—', unit: '°' },
        { type: 'value', label: 'Photometric zero point', value: Number.isFinite(zp) ? +zp.toFixed(3) : '—', unit: 'mag' },
        { type: 'value', label: 'Zero-point scatter', value: Number.isFinite(zpScatter) ? +zpScatter.toFixed(3) : '—', unit: 'mag',
          pass: zpScatter < 0.15 },
      ],
    }
  },
}
