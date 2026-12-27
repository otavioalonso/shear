import { Vector3 } from 'three'
import { ARCSEC, DEG } from '../../sim/astro/constants'
import { radecToVector } from '../../sim/astro/frames'
import { MASK } from '../../sim/pipeline/image'
import { median } from '../../sim/pipeline/imageops'
import type { Stage } from '../../sim/pipeline/stage'
import { BANDS, starColour } from '../../sim/sky/photometry'
import { tangentPlane, toStandard } from '../../sim/sky/projection'
import { AB_NJY, KIND, abMagnitude, fieldName, fieldOf, type ColourCatalog, type MosaicExposure } from '../products'

const NEEDED = ['g', 'r', 'i']
const BAD = MASK.SATURATED | MASK.COSMIC | MASK.EDGE

/** A source's light gathered over exposures: weighted sums. */
interface Sum { flux: number, weight: number }

/** Sources on a plane, looked up by place. */
function grid(x: Float64Array, y: Float64Array, cell: number) {
  const cells = new Map<number, number[]>()
  const key = (i: number, j: number) => i * 100003 + j
  for (let k = 0; k < x.length; k++) {
    const q = key(Math.floor(x[k] / cell), Math.floor(y[k] / cell))
    const list = cells.get(q)
    if (list) list.push(k)
    else cells.set(q, [k])
  }
  return (u: number, v: number): [number, number] | null => {
    const i = Math.floor(u / cell), j = Math.floor(v / cell)
    let best = -1, d2 = cell * cell
    for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) for (const k of cells.get(key(a, b)) ?? []) {
      const r2 = (x[k] - u) ** 2 + (y[k] - v) ** 2
      if (r2 < d2) { d2 = r2; best = k }
    }
    return best < 0 ? null : [best, Math.sqrt(d2)]
  }
}

/**
 * One catalog from exposures in several filters. The i exposures say what
 * there is; in every other filter each source's light is what was measured
 * within the match radius of its place, exposures of one filter averaged
 * with weights 1/σ². Where a chip covered the place and found nothing, the
 * flux is 0 with an error of half the 5σ detection limit: anything that
 * could have been missed lies within 2σ (photometric redshifts need this:
 * a galaxy missing in g is a distant or a red one). Places that some filter
 * did not cover are left out.
 *
 * All filters use the same aperture and all their stars are the same size
 * here (no air, so no seeing that changes with colour), so ratios of fluxes
 * are true colours, though a large galaxy's total light is underestimated.
 *
 * Check of the calibration: stars lie on a narrow line in the plane of
 * g − r and r − i, known from measured spectra; if a zero point is off, they
 * lie beside it (High et al. 2009, AJ 138, 110).
 */
export const stage: Stage = {
  id: 'colours',
  version: '1',
  name: 'Colours',
  description:
    'Match the sources of a field\'s exposures in g, r and i (and z), for one catalog of colours, and tell stars from '
    + 'galaxies. The stars check the calibration: their colours are known to follow a narrow line.',
  inputs: [{ name: 'exposures', label: 'Exposures of one field', kind: KIND.MOSAIC_EXPOSURE, min: 3, max: 24, accepts: p => !!p.qa?.passed, group: fieldOf }],
  params: {
    matchRadius: { type: 'number', label: 'Match radius', default: 0.8, min: 0.2, max: 3, step: 0.1, unit: '″',
      help: 'Too small loses faint sources, whose places are uncertain; too large takes a neighbour\'s light for theirs.' },
  },
  outputKinds: [KIND.COLOUR_CATALOG],
  run(inputs, params) {
    const exposures = inputs.exposures.map(p => p.data as MosaicExposure)
    const filters = BANDS.filter(b => exposures.some(e => e.header.filter === b))
    const missing = NEEDED.filter(b => !(filters as string[]).includes(b))
    if (missing.length) throw new Error(`no exposure in ${missing.join(' or ')} among these`)
    const { header } = exposures[0]
    const { ra: ra0, dec: dec0 } = header.pointing
    const tp = tangentPlane(ra0, dec0)
    const radius = params.matchRadius as number
    const v = new Vector3()
    // Every source on one plane, arcsec from the field's centre.
    const placed = exposures.map(e => {
      const n = e.sources.ra.length, x = new Float64Array(n), y = new Float64Array(n)
      for (let k = 0; k < n; k++) {
        const st = toStandard(tp, radecToVector(e.sources.ra[k] * DEG, e.sources.dec[k] * DEG, v))!
        x[k] = st[0] / ARCSEC; y[k] = st[1] / ARCSEC
      }
      return { e, x, y, find: grid(x, y, radius) }
    })
    const area = (e: MosaicExposure) => e.header.exposure
    const deep = placed.filter(p => p.e.header.filter === 'i').sort((a, b) => area(b.e) - area(a.e))

    // What there is: the deepest i exposure's sources, then what the others add.
    const at: { x: number, y: number, ra: number, dec: number, flags: number, spread: Sum }[] = []
    for (const p of deep) {
      const known = grid(Float64Array.from(at, a => a.x), Float64Array.from(at, a => a.y), radius)
      const s = p.e.sources
      for (let k = 0; k < p.x.length; k++) {
        const w = 1 / Math.max(1e-8, s.spreadErr[k]) ** 2
        const hit = at.length ? known(p.x[k], p.y[k]) : null
        if (hit) {
          const a = at[hit[0]]
          a.spread.flux += w * s.spread[k]; a.spread.weight += w; a.flags &= s.flags[k]
        } else {
          at.push({ x: p.x[k], y: p.y[k], ra: s.ra[k], dec: s.dec[k], flags: s.flags[k], spread: { flux: w * s.spread[k], weight: w } })
        }
      }
    }

    // Is a place on a chip (clear of its edge by an aperture), and which?
    const chipAt = (e: MosaicExposure, ra: number, dec: number): number => {
      radecToVector(ra * DEG, dec * DEG, v)
      for (let c = 0; c < e.chips.length; c++) {
        const { wcs, width, height } = e.chips[c], a = wcs.a
        const st = toStandard(planes.get(e)![c], v)
        if (!st) continue
        const det = a[0] * a[4] - a[1] * a[3], u = st[0] - a[2], w = st[1] - a[5], m = e.apertureRadius + 1
        const x = (a[4] * u - a[1] * w) / det + wcs.crpix[0], y = (a[0] * w - a[3] * u) / det + wcs.crpix[1]
        if (x >= m && y >= m && x <= width - 1 - m && y <= height - 1 - m) return c
      }
      return -1
    }
    const planes = new Map(exposures.map(e => [e, e.chips.map(c => tangentPlane(...c.wcs.crval))]))

    const offsets: number[] = []
    const rows: { ra: number, dec: number, flux: number[], err: number[], star: number, flags: number }[] = []
    for (const a of at) {
      const flux: number[] = [], err: number[] = []
      let flags = a.flags
      for (const b of filters) {
        const sum: Sum = { flux: 0, weight: 0 }
        let limit = Infinity, clean = false, any = 0
        for (const p of placed) {
          if (p.e.header.filter !== b) continue
          const hit = p.find(a.x, a.y)
          if (hit) {
            const [k, d] = hit, s = p.e.sources
            // A frame where it is clean beats one where a cosmic ray or the edge touched it.
            const good = !(s.flags[k] & BAD)
            if (clean && !good) continue
            if (good && !clean) { sum.flux = 0; sum.weight = 0; clean = true; any = 0 }
            const w = 1 / s.fluxErr[k] ** 2
            sum.flux += w * s.flux[k]; sum.weight += w; any |= s.flags[k]
            if (b !== 'i') offsets.push(d)
          } else {
            const c = chipAt(p.e, a.ra, a.dec)
            if (c >= 0) limit = Math.min(limit, 10 ** (-0.4 * (p.e.chips[c].depth - AB_NJY)))
          }
        }
        if (sum.weight > 0) { flux.push(sum.flux / sum.weight); err.push(1 / Math.sqrt(sum.weight)); flags |= any & BAD }
        else if (Number.isFinite(limit)) { flux.push(0); err.push(limit / 2) }
        else break
      }
      if (flux.length < filters.length) continue
      const spread = a.spread.flux / a.spread.weight, spreadErr = 1 / Math.sqrt(a.spread.weight)
      // A point, as SPREAD_MODEL sees it: 0.003 is DES's usual cut (Desai et al. 2012), and less than 3σ from it.
      const star = spread < 0.003 + Math.min(3 * spreadErr, 0.002) && spread > -0.02 ? 1 : 0
      rows.push({ ra: a.ra, dec: a.dec, flux, err, star, flags })
    }
    const n = rows.length
    const data: ColourCatalog = {
      field: fieldName(header), structureId: header.structureId, ra0, dec0, filters: [...filters],
      ra: Float64Array.from(rows, r => r.ra), dec: Float64Array.from(rows, r => r.dec),
      flux: filters.map((_, k) => Float32Array.from(rows, r => r.flux[k])),
      fluxErr: filters.map((_, k) => Float32Array.from(rows, r => r.err[k])),
      star: Uint8Array.from(rows, r => r.star), flags: Uint8Array.from(rows, r => r.flags),
    }

    // The stellar locus.
    const f = (b: typeof BANDS[number]) => filters.indexOf(b)
    const mag = (r: typeof rows[number], b: typeof BANDS[number]) => abMagnitude(r.flux[f(b)])
    const good = rows.filter(r => !(r.flags & BAD) && NEEDED.every(b => r.flux[f(b as 'g')] > 20 * r.err[f(b as 'g')]))
    const stars = good.filter(r => r.star)
    const locus = Array.from({ length: 60 }, (_, k) => -0.3 + (k * 2.1) / 59)
      .map(bv => ({ gr: starColour(bv, 'g') - starColour(bv, 'r'), ri: starColour(bv, 'r') - starColour(bv, 'i') }))
    const beside = stars.map(r => {
      const gr = mag(r, 'g') - mag(r, 'r'), ri = mag(r, 'r') - mag(r, 'i')
      let best = Infinity, sign = 1
      for (let k = 1; k < locus.length; k++) {
        const p = locus[k - 1], q = locus[k], ux = q.gr - p.gr, uy = q.ri - p.ri
        const len2 = ux * ux + uy * uy
        if (len2 < 1e-12) continue
        const t = Math.max(0, Math.min(1, ((gr - p.gr) * ux + (ri - p.ri) * uy) / len2))
        const ex = gr - p.gr - t * ux, ey = ri - p.ri - t * uy, d = Math.hypot(ex, ey)
        if (d < best) { best = d; sign = Math.sign(ux * ey - uy * ex) || 1 }
      }
      return sign * best
    })
    const off = beside.length ? median(beside) : NaN
    const width = beside.length ? 1.4826 * median(beside.map(d => Math.abs(d - off))) : NaN
    const passed = n >= 200 && stars.length >= 20 && Math.abs(off) < 0.03 && width < 0.05
    const some = <T,>(list: T[], most: number) => list.filter((_, k) => k % Math.ceil(list.length / most) === 0)
    const shownStars = some(stars, 600), galaxies = some(good.filter(r => !r.star), 1500)
    const r3 = (x: number) => +x.toFixed(3)
    return {
      outputs: [{ kind: KIND.COLOUR_CATALOG, data }],
      passed,
      diagnostics: [
        { type: 'value', label: 'Sources in every filter\'s field', value: n, pass: n >= 200 },
        { type: 'value', label: 'Stars among the bright ones', value: stars.length, pass: stars.length >= 20 },
        { type: 'value', label: 'Match distance', value: offsets.length ? r3(median(offsets)) : '—', unit: '″' },
        { type: 'value', label: 'Stars beside their line', value: Number.isFinite(off) ? r3(off) : '—', unit: 'mag', pass: Math.abs(off) < 0.03,
          help: 'How far, on average, the stars lie from the line that measured star spectra give. Should be under 0.03 mag: more means a zero point is wrong.' },
        { type: 'value', label: 'Width of the line of stars', value: Number.isFinite(width) ? r3(width) : '—', unit: 'mag', pass: width < 0.05 },
        { type: 'curve', label: 'Stars, and the line they should follow', x: shownStars.map(r => r3(mag(r, 'g') - mag(r, 'r'))),
          y: shownStars.map(r => r3(mag(r, 'r') - mag(r, 'i'))), xLabel: 'g − r', yLabel: 'r − i', pointsOnly: true,
          fit: { x: locus.map(p => r3(p.gr)), y: locus.map(p => r3(p.ri)) }, fitLabel: 'the line of measured star spectra' },
        { type: 'curve', label: 'Galaxies', x: galaxies.map(r => r3(mag(r, 'g') - mag(r, 'r'))), y: galaxies.map(r => r3(mag(r, 'r') - mag(r, 'i'))),
          xLabel: 'g − r', yLabel: 'r − i', pointsOnly: true },
      ],
    }
  },
}
