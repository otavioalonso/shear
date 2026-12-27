import { Vector3 } from 'three'
import type { Stage } from '../../sim/pipeline/stage'
import { MASK } from '../../sim/pipeline/image'
import { median } from '../../sim/pipeline/imageops'
import { solveField } from '../../sim/pipeline/match'
import { ARCSEC, DEG } from '../../sim/astro/constants'
import { vectorToRadec } from '../../sim/astro/frames'
import { apparentDirection } from '../../sim/sky/apparent'
import { starColour } from '../../sim/sky/photometry'
import { fromStandard, tangentPlane, toStandard } from '../../sim/sky/projection'
import { KIND, NO_MAG, type CalibratedCatalog, type SourceCatalog } from '../products'

/**
 * Tie a catalog to the sky. The mount reports roughly where it pointed;
 * known stars from the reference catalog are projected there, the pattern
 * of detections is matched to them by voting on the offset (over a range of
 * small rotations), and a linear astrometric solution is fitted to the
 * matches. The same matches give the photometric zero point: the magnitude
 * of a source that gives 1 e⁻ per second. Magnitudes are in the frame's own
 * filter: the known stars' are worked out from their V and B − V.
 */

export const stage: Stage = {
  id: 'calibrate',
  version: '4',
  name: 'Plate solve (automatic)',
  description:
    'Match your detections to known stars to find exactly where the telescope pointed, turn pixel positions into '
    + 'sky coordinates, and fluxes into magnitudes.',
  inputs: [{ name: 'sources', label: 'Source catalog', kind: KIND.SOURCE_CATALOG }],
  // The automatic version of plate solving: earned by doing it by hand first (plate-solve).
  requires: ['plate-solving'],
  params: {
    searchRadius: { type: 'number', label: 'Pointing search radius', default: 0.05, min: 0.01, max: 0.5, step: 0.01, unit: '°',
      help: 'How far from the reported pointing to look for the pattern of known stars.' },
    maxRotation: { type: 'number', label: 'Rotation search', default: 1.5, min: 0, max: 5, step: 0.25, unit: '°' },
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
    const known = ctx.sky.reference({ ra: ra0 * DEG, dec: dec0 * DEG, radius: fieldRadius, magLimit: 99 })
    const dir = new Vector3()
    const refs = known.flatMap(s => {
      apparentDirection(s.ra, s.dec, s.pmra, s.pmdec, s.parallax, midJD, observer, dir)
      const st = toStandard(tp, dir)
      return st ? [{ id: s.id, vmag: s.vmag, mag: s.vmag + starColour(s.bv, header.filter), xi: st[0], eta: st[1], steady: !s.variable }] : []
    })

    // Usable detections: not saturated, not on an edge, brightest first.
    const good = cat.x.map((_, i) => i)
      .filter(i => !(cat.flags[i] & (MASK.SATURATED | MASK.EDGE)) && cat.flux[i] > 0)
      .sort((a, b) => cat.flux[b] - cat.flux[a])
    const solved = solveField(good.map(i => ({ x: cat.x[i], y: cat.y[i] })), refs, {
      scale, rotation: rot0, w, h, searchPx: ((params.searchRadius as number) * DEG) / scale,
      maxRotation: params.maxRotation as number, matchRadius: params.matchRadius as number,
    })
    const a = solved.a
    const matches = solved.matches.map(m => ({ d: good[m.d], r: m.r }))
    const rms = solved.rms / ARCSEC
    const cx = (w - 1) / 2, cy = (h - 1) / 2
    const toStd = (x: number, y: number): [number, number] =>
      [a[0] * (x - cx) + a[1] * (y - cy) + a[2], a[3] * (x - cx) + a[4] * (y - cy) + a[5]]

    // Photometric zero point from matched stars with good signal (not the known variables).
    const t = header.exposure
    const zps = matches
      .filter(p => refs[p.r].steady && cat.flux[p.d] > 20 * cat.fluxErr[p.d])
      .map(p => refs[p.r].mag + 2.5 * Math.log10(cat.flux[p.d] / t))
    const zp = zps.length ? median(zps) : NaN
    const zpScatter = zps.length > 2 ? 1.4826 * median(zps.map(z => Math.abs(z - zp))) : NaN

    // Calibrate every source.
    const out: CalibratedCatalog = {
      sources: product.id, ra: [], dec: [], mag: [], magErr: [], x: [...cat.x], y: [...cat.y], match: [],
      wcs: { crval: [ra0, dec0], crpix: [cx, cy], a }, zeroPoint: zp, zeroPointScatter: zpScatter,
      astrometricRms: rms, epochJD: midJD, header, flags: [...cat.flags],
    }
    const matchOf = new Map(matches.map(p => [p.d, refs[p.r].id]))
    const v = new Vector3()
    for (let i = 0; i < cat.x.length; i++) {
      const [xi, eta] = toStd(cat.x[i], cat.y[i])
      const { ra, dec } = vectorToRadec(fromStandard(tp, xi, eta, v))
      out.ra.push(+(ra / DEG).toFixed(7))
      out.dec.push(+(dec / DEG).toFixed(7))
      const f = cat.flux[i]
      out.mag.push(f > 0 ? +(zp - 2.5 * Math.log10(f / t)).toFixed(4) : NO_MAG)
      out.magErr.push(f > 0 ? +((1.0857 * cat.fluxErr[i]) / f).toFixed(4) : NO_MAG)
      out.match.push(matchOf.get(i) ?? '')
    }

    // Where the field centre really is, versus where the mount said.
    const centre = fromStandard(tp, a[2], a[5], new Vector3())
    const offset = Math.acos(Math.min(1, centre.dot(tp.centre))) / DEG
    const n = matches.length
    const pixRms = (rms * ARCSEC) / scale
    const minMatches = params.minMatches as number
    // Without a solution or photometry there is nothing worth keeping.
    const usable = n >= 3 && Number.isFinite(rms) && Number.isFinite(zp) && Number.isFinite(zpScatter)
    const passed = usable && n >= minMatches && pixRms < 0.5 && zpScatter < 0.15
    const shown = (v: number) => (Number.isFinite(v) ? +v.toFixed(3) : '—')
    return {
      outputs: usable ? [{ kind: KIND.CALIBRATED_CATALOG, data: out }] : [],
      passed,
      diagnostics: [
        { type: 'value', label: 'Known stars matched', value: n, pass: n >= minMatches },
        { type: 'value', label: 'Astrometric scatter', value: shown(rms), unit: '″', pass: pixRms < 0.5,
          help: `The distance between where the solution puts each matched star and where it is: ${pixRms.toFixed(2)} pixels.` },
        { type: 'value', label: 'Mount pointing error', value: shown(offset), unit: '°',
          help: 'How far the field really was from where the mount said it pointed.' },
        { type: 'value', label: 'Photometric zero point', value: shown(zp), unit: 'mag',
          help: 'The magnitude of a source giving 1 e⁻ per second.' },
        { type: 'value', label: 'Zero-point scatter', value: shown(zpScatter), unit: 'mag', pass: zpScatter < 0.15 },
      ],
    }
  },
}
