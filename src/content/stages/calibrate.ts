import { Vector3 } from 'three'
import type { Stage } from '../../sim/pipeline/stage'
import { MASK } from '../../sim/pipeline/image'
import { median } from '../../sim/pipeline/imageops'
import { ARCSEC, DEG } from '../../sim/astro/constants'
import { vectorToRadec } from '../../sim/astro/frames'
import { apparentDirection } from '../../sim/sky/apparent'
import { fromStandard, standardToPixel, tangentPlane, toStandard } from '../../sim/sky/projection'
import { KIND, type CalibratedCatalog, type SourceCatalog, type Wcs } from '../products'

/**
 * Tie a catalog to the sky. The mount reports roughly where it pointed;
 * known stars from the reference catalog are projected there, the pattern
 * of detections is matched to them by voting on the offset (over a range of
 * small rotations), and a linear astrometric solution is fitted to the
 * matches. The same matches give the photometric zero point: the magnitude
 * of a source that gives 1 e⁻ per second.
 */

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

export const stage: Stage = {
  id: 'calibrate',
  version: '1',
  name: 'Plate solve (automatic)',
  description:
    'Match your detections to known stars to find exactly where the telescope pointed, turn pixel positions into '
    + 'sky coordinates, and fluxes into magnitudes.',
  inputs: [{ name: 'sources', label: 'Source catalog', kind: KIND.SOURCE_CATALOG }],
  // The automatic version of plate solving: earned by doing it by hand first (plate-solve).
  requires: ['plate-solving'],
  params: {
    searchRadius: { type: 'number', label: 'Pointing search radius', default: 1, min: 0.1, max: 5, step: 0.1, unit: '°',
      help: 'How far from the reported pointing to look for the pattern of known stars.' },
    maxRotation: { type: 'number', label: 'Rotation search', default: 3, min: 0, max: 15, step: 0.5, unit: '°' },
    matchRadius: { type: 'number', label: 'Match radius', default: 2, min: 0.5, max: 10, step: 0.5, unit: 'pixels' },
    minMatches: { type: 'number', label: 'Minimum matches', default: 10, min: 3, max: 200, step: 1 },
  },
  outputKinds: [KIND.CALIBRATED_CATALOG],
  run(inputs, params, ctx) {
    const product = inputs.sources[0]
    const cat = product.data as SourceCatalog
    const { header, width: w, height: h } = cat
    const scale = header.pixelScale * ARCSEC
    const { ra: ra0, dec: dec0, rotation: rot0 } = header.pointing
    const tp = tangentPlane(ra0, dec0)
    const midJD = header.startJD + header.exposure / 2 / 86400
    const observer = new Vector3(...header.observerAU)

    // Known stars around the reported pointing, at their positions on the observation date.
    const fieldRadius = 0.5 * Math.hypot(w, h) * scale + (params.searchRadius as number) * DEG
    const refs = ctx.sky.reference({ ra: ra0 * DEG, dec: dec0 * DEG, radius: fieldRadius, magLimit: 99 })
    const dir = new Vector3()
    const refStd = refs.map(s => {
      apparentDirection(s.ra, s.dec, s.pmra, s.pmdec, s.parallax, midJD, observer, dir)
      return toStandard(tp, dir)
    })

    // Usable detections: not saturated, not on an edge, brightest first.
    const good = cat.x.map((_, i) => i)
      .filter(i => !(cat.flags[i] & (MASK.SATURATED | MASK.EDGE)) && cat.flux[i] > 0)
      .sort((a, b) => cat.flux[b] - cat.flux[a])
    const bright = good.slice(0, 60)
    const brightRefs = refs.map((s, i) => ({ s, i })).filter(({ i }) => refStd[i])
      .sort((a, b) => a.s.vmag - b.s.vmag).slice(0, 80)

    // Vote on (rotation, offset): every pair of bright detection and bright reference star.
    const searchPx = ((params.searchRadius as number) * DEG) / scale
    const bin = 3
    let best = { votes: 0, rot: rot0, dx: 0, dy: 0 }
    const maxRot = params.maxRotation as number
    for (let dr = -maxRot; dr <= maxRot + 1e-9; dr += 0.5) {
      const votes = new Map<string, number>()
      const pred = brightRefs.map(({ i }) => {
        const [x, y] = standardToPixel(refStd[i]![0], refStd[i]![1], scale, rot0 + dr, w, h)
        return { x, y }
      })
      for (const d of bright) for (const p of pred) {
        const dx = cat.x[d] - p.x, dy = cat.y[d] - p.y
        if (Math.abs(dx) > searchPx || Math.abs(dy) > searchPx) continue
        const key = `${Math.round(dx / bin)},${Math.round(dy / bin)}`
        const n = (votes.get(key) ?? 0) + 1
        votes.set(key, n)
        if (n > best.votes) {
          const [bx, by] = key.split(',').map(Number)
          best = { votes: n, rot: rot0 + dr, dx: bx * bin, dy: by * bin }
        }
      }
    }

    // Initial solution from the vote, then iterate: match, fit, clip.
    const cx = (w - 1) / 2, cy = (h - 1) / 2
    // Sky (standard coordinates) → pixel: first the vote's rotation and offset, then the fitted solution's inverse.
    let predict = (xi: number, eta: number): [number, number] => {
      const [x, y] = standardToPixel(xi, eta, scale, best.rot, w, h)
      return [x + best.dx, y + best.dy]
    }
    let a: Wcs['a'] = [0, 0, 0, 0, 0, 0]
    let matches: { d: number, r: number }[] = []
    const matchR = params.matchRadius as number
    let rms = Infinity
    const toStd = (x: number, y: number): [number, number] =>
      [a[0] * (x - cx) + a[1] * (y - cy) + a[2], a[3] * (x - cx) + a[4] * (y - cy) + a[5]]
    for (let iter = 0; iter < 4; iter++) {
      const pairs: { d: number, r: number, dist: number }[] = []
      const used = new Set<number>()
      for (let r = 0; r < refs.length; r++) {
        const st = refStd[r]
        if (!st) continue
        const [px, py] = predict(st[0], st[1])
        if (px < 0 || py < 0 || px > w - 1 || py > h - 1) continue
        let bestD = -1, bestDist = matchR
        for (const d of good) {
          const dist = Math.hypot(cat.x[d] - px, cat.y[d] - py)
          if (dist < bestDist) { bestDist = dist; bestD = d }
        }
        if (bestD >= 0 && !used.has(bestD)) {
          used.add(bestD)
          pairs.push({ d: bestD, r, dist: bestDist })
        }
      }
      if (pairs.length < 3) break
      // Clip outliers beyond 3× the median distance (after the first pass).
      const medDist = median(pairs.map(p => p.dist))
      const kept = iter === 0 ? pairs : pairs.filter(p => p.dist < Math.max(0.3, 3 * medDist))
      const dxs = kept.map(p => cat.x[p.d] - cx)
      const dys = kept.map(p => cat.y[p.d] - cy)
      const ax = fitPlane(dxs, dys, kept.map(p => refStd[p.r]![0]))
      const ay = fitPlane(dxs, dys, kept.map(p => refStd[p.r]![1]))
      a = [ax[0], ax[1], ax[2], ay[0], ay[1], ay[2]]
      const det = a[0] * a[4] - a[1] * a[3]
      const A = a
      predict = (xi, eta) => {
        const u = xi - A[2], v = eta - A[5]
        return [cx + (A[4] * u - A[1] * v) / det, cy + (-A[3] * u + A[0] * v) / det]
      }
      matches = kept
      let ss = 0
      for (const p of kept) {
        const [xi, eta] = toStd(cat.x[p.d], cat.y[p.d])
        ss += (xi - refStd[p.r]![0]) ** 2 + (eta - refStd[p.r]![1]) ** 2
      }
      rms = Math.sqrt(ss / kept.length) / ARCSEC
    }

    // Photometric zero point from matched stars with good signal.
    const t = header.exposure
    const zps = matches
      .filter(p => cat.flux[p.d] > 20 * cat.fluxErr[p.d])
      .map(p => refs[p.r].vmag + 2.5 * Math.log10(cat.flux[p.d] / t))
    const zp = zps.length ? median(zps) : NaN
    const zpScatter = zps.length > 2 ? 1.4826 * median(zps.map(z => Math.abs(z - zp))) : NaN

    // Calibrate every source.
    const out: CalibratedCatalog = {
      sources: product.id, ra: [], dec: [], mag: [], magErr: [], x: [...cat.x], y: [...cat.y], match: [],
      wcs: { crval: [ra0, dec0], crpix: [cx, cy], a }, zeroPoint: zp, zeroPointScatter: zpScatter,
      astrometricRms: rms, epochJD: midJD,
    }
    const matchOf = new Map(matches.map(p => [p.d, refs[p.r].id]))
    const v = new Vector3()
    for (let i = 0; i < cat.x.length; i++) {
      const [xi, eta] = toStd(cat.x[i], cat.y[i])
      const { ra, dec } = vectorToRadec(fromStandard(tp, xi, eta, v))
      out.ra.push(+(ra / DEG).toFixed(7))
      out.dec.push(+(dec / DEG).toFixed(7))
      const f = cat.flux[i]
      out.mag.push(f > 0 ? +(zp - 2.5 * Math.log10(f / t)).toFixed(4) : NaN)
      out.magErr.push(f > 0 ? +((1.0857 * cat.fluxErr[i]) / f).toFixed(4) : NaN)
      out.match.push(matchOf.get(i) ?? '')
    }

    // Where the field centre really is, versus where the mount said.
    const centre = fromStandard(tp, a[2], a[5], new Vector3())
    const offset = Math.acos(Math.min(1, centre.dot(tp.centre))) / DEG
    const n = matches.length
    const pixRms = (rms * ARCSEC) / scale
    const minMatches = params.minMatches as number
    const passed = n >= minMatches && pixRms < 0.5 && zpScatter < 0.15
    return {
      outputs: [{ kind: KIND.CALIBRATED_CATALOG, data: out }],
      passed,
      diagnostics: [
        { type: 'value', label: 'Known stars matched', value: n, pass: n >= minMatches },
        { type: 'value', label: 'Astrometric scatter', value: +rms.toFixed(2), unit: '″', pass: pixRms < 0.5,
          help: `The distance between where the solution puts each matched star and where it is: ${pixRms.toFixed(2)} pixels.` },
        { type: 'value', label: 'Mount pointing error', value: +offset.toFixed(3), unit: '°',
          help: 'How far the field really was from where the mount said it pointed.' },
        { type: 'value', label: 'Photometric zero point', value: +zp.toFixed(3), unit: 'mag',
          help: 'The magnitude of a source giving 1 e⁻ per second.' },
        { type: 'value', label: 'Zero-point scatter', value: +zpScatter.toFixed(3), unit: 'mag', pass: zpScatter < 0.15 },
      ],
    }
  },
}
