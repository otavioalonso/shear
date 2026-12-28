import { Vector3 } from 'three'
import type { Stage } from '../../sim/pipeline/stage'
import { MASK } from '../../sim/pipeline/image'
import { median } from '../../sim/pipeline/imageops'
import { solveField } from '../../sim/pipeline/match'
import { ARCSEC, DEG } from '../../sim/astro/constants'
import { collectingArea } from '../../sim/optics/instrument'
import { apparentDirection } from '../../sim/sky/apparent'
import { photonRate } from '../../sim/sky/photometry'
import type { SkyStar } from '../../sim/sky/model'
import { tangentPlane, toStandard } from '../../sim/sky/projection'
import { KIND, imageOf, isCalibratedImage, isPointlike, type AstrometricCatalog, type SourceCatalog } from '../products'

/**
 * Precise astrometry: re-measure every detected star's position on the
 * calibrated frame with a Gaussian-windowed centroid, and give each position
 * an error from the photon and background noise. Then find where the frame
 * lies from the guide stars in it, and name the nearby stars: those whose
 * parallax can be measured.
 *
 * The windowed centroid is SExtractor's XWINIMAGE (Bertin, SExtractor
 * manual, "windowed positional parameters"): iterate
 *   x ← x + 2 Σ wᵢ Iᵢ (xᵢ − x) / Σ wᵢ Iᵢ,  wᵢ = exp(−rᵢ² / 2σ_w²),
 * with σ_w = FWHM / 2.355, to the point where the window-weighted first
 * moment vanishes. For a symmetric star image that point is the star's
 * centre, and the precision is close to a full PSF fit. Its error (ibid.):
 *   σ_x² = 4 Σ wᵢ² σᵢ² (xᵢ − x)² / (Σ wᵢ Iᵢ)²,
 * with σᵢ² the pixel's variance: its own electrons (Poisson) plus the
 * background noise. The isophotal centroid of source extraction is cruder:
 * it uses only pixels above the threshold, so it is pulled towards the
 * centre of the brightest pixel.
 *
 * Stars and galaxies are told apart by SExtractor's SPREAD_MODEL (Desai et
 * al. 2012, ApJ 757, 83; Dark Energy Survey catalogs use it): with φ the
 * star image and G the same image smeared by an exponential disc of scale
 * length FWHM/16,
 *   spread = (G·p)/(φ·p) − (G·φ)/(φ·φ)
 * over the source's pixels p: 0 for a star, positive for anything wider.
 * Both are taken as Gaussians here (G's variance per axis is larger by
 * 3 (FWHM/16)²). A galaxy's stated position error is too small, since the
 * window is matched to stars, by about 2 for the faint ones.
 *
 * The solution against the guide stars only names stars; it is not passed
 * on. Parallax needs one tied to the background stars of the same frames,
 * not to catalog positions that already assume the answer (parallax.ts).
 */

/** Unweighted second moment of the light within radius r (pixels): σ of an equivalent Gaussian. */
export function momentSigma(img: Float32Array, w: number, h: number, x: number, y: number, r: number, bg: number): number {
  let s = 0, s2 = 0
  for (let yy = Math.max(0, Math.floor(y - r)); yy <= Math.min(h - 1, Math.ceil(y + r)); yy++) {
    for (let xx = Math.max(0, Math.floor(x - r)); xx <= Math.min(w - 1, Math.ceil(x + r)); xx++) {
      const d2 = (xx - x) ** 2 + (yy - y) ** 2
      if (d2 > r * r) continue
      const v = img[yy * w + xx] - bg
      s += v
      s2 += v * d2
    }
  }
  // For a 2-D Gaussian, <r²> = 2σ².
  return s > 0 && s2 > 0 ? Math.sqrt(s2 / (2 * s)) : NaN
}

/** Median of the pixels in an annulus: the local sky under a star. */
export function localBackground(
  img: Float32Array, w: number, h: number, x: number, y: number, r0: number, r1: number, mask?: Uint8Array,
): number {
  const vals: number[] = []
  for (let yy = Math.max(0, Math.floor(y - r1)); yy <= Math.min(h - 1, Math.ceil(y + r1)); yy++) {
    for (let xx = Math.max(0, Math.floor(x - r1)); xx <= Math.min(w - 1, Math.ceil(x + r1)); xx++) {
      const d2 = (xx - x) ** 2 + (yy - y) ** 2
      if (d2 < r0 * r0 || d2 > r1 * r1) continue
      const k = yy * w + xx
      if (mask && mask[k] & ~MASK.EDGE) continue
      vals.push(img[k])
    }
  }
  return vals.length ? median(vals) : NaN
}

interface Windowed { x: number, y: number, xErr: number, yErr: number, ok: boolean, masked: number }

/** XWIN centroid and its error (see the comment at the top). */
function windowedCentroid(
  img: Float32Array, w: number, h: number, x0: number, y0: number, sigmaW: number, bg: number, noise: number,
  mask?: Uint8Array,
): Windowed {
  const R = Math.ceil(4 * sigmaW)
  const inv2s2 = 1 / (2 * sigmaW * sigmaW)
  let x = x0, y = y0
  for (let it = 0; it < 30; it++) {
    const cx = Math.round(x), cy = Math.round(y)
    let sw = 0, sx = 0, sy = 0
    for (let yy = Math.max(0, cy - R); yy <= Math.min(h - 1, cy + R); yy++) {
      for (let xx = Math.max(0, cx - R); xx <= Math.min(w - 1, cx + R); xx++) {
        const k = yy * w + xx
        if (mask && mask[k] & (MASK.COSMIC | MASK.HOT)) continue
        const dx = xx - x, dy = yy - y
        const wt = Math.exp(-(dx * dx + dy * dy) * inv2s2)
        const v = (img[k] - bg) * wt
        sw += v; sx += v * dx; sy += v * dy
      }
    }
    if (!(sw > 0)) return { x: x0, y: y0, xErr: NaN, yErr: NaN, ok: false, masked: 0 }
    const ddx = (2 * sx) / sw, ddy = (2 * sy) / sw
    // A step of more than a window is not convergence: keep the detection's position.
    if (Math.hypot(x + ddx - x0, y + ddy - y0) > 2 * sigmaW) {
      return { x: x0, y: y0, xErr: NaN, yErr: NaN, ok: false, masked: 0 }
    }
    x += ddx; y += ddy
    if (Math.abs(ddx) < 1e-5 && Math.abs(ddy) < 1e-5) break
  }
  // Errors, and flags of the pixels that carry the weight.
  const cx = Math.round(x), cy = Math.round(y)
  let sw = 0, ex = 0, ey = 0, masked = 0
  for (let yy = Math.max(0, cy - R); yy <= Math.min(h - 1, cy + R); yy++) {
    for (let xx = Math.max(0, cx - R); xx <= Math.min(w - 1, cx + R); xx++) {
      const k = yy * w + xx
      const dx = xx - x, dy = yy - y
      const wt = Math.exp(-(dx * dx + dy * dy) * inv2s2)
      if (mask && wt > 0.1) masked |= mask[k]
      if (mask && mask[k] & (MASK.COSMIC | MASK.HOT)) continue
      const v = img[k] - bg
      const varI = Math.max(0, v) + noise * noise
      sw += wt * v
      ex += wt * wt * varI * dx * dx
      ey += wt * wt * varI * dy * dy
    }
  }
  return { x, y, xErr: (2 * Math.sqrt(ex)) / sw, yErr: (2 * Math.sqrt(ey)) / sw, ok: sw > 0, masked }
}

/** SPREAD_MODEL and its error (see the comment at the top); σ the star image's, pixels. */
export function spreadModel(img: Float32Array, w: number, h: number, x: number, y: number, sigma: number, bg: number, noise: number): [number, number] {
  const varG = sigma * sigma * (1 + 3 * (2.3548 / 16) ** 2)
  const R = Math.ceil(4 * sigma)
  const cx = Math.round(x), cy = Math.round(y)
  const phi: number[] = [], g: number[] = [], p: number[] = []
  let gp = 0, fp = 0, gf = 0, ff = 0
  for (let yy = Math.max(0, cy - R); yy <= Math.min(h - 1, cy + R); yy++) {
    for (let xx = Math.max(0, cx - R); xx <= Math.min(w - 1, cx + R); xx++) {
      const d2 = (xx - x) ** 2 + (yy - y) ** 2
      const f = Math.exp(-d2 / (2 * sigma * sigma)) / (2 * Math.PI * sigma * sigma)
      const e = Math.exp(-d2 / (2 * varG)) / (2 * Math.PI * varG)
      const v = img[yy * w + xx] - bg
      phi.push(f); g.push(e); p.push(v)
      gp += e * v; fp += f * v; gf += e * f; ff += f * f
    }
  }
  if (!(fp > 0)) return [0, Infinity]
  let variance = 0
  for (let k = 0; k < p.length; k++) variance += ((g[k] * fp - phi[k] * gp) / (fp * fp)) ** 2 * (Math.max(0, p[k]) + noise * noise)
  return [gp / fp - gf / ff, Math.sqrt(variance)]
}

export const stage: Stage = {
  id: 'astrometry',
  version: '4',
  name: 'Precise astrometry',
  description:
    'Measure each star\'s position to a small fraction of a pixel, with its error, and name the known stars in '
    + 'the frame. Repeated over months, these positions show which stars are near: they move against the rest.',
  inputs: [
    { name: 'image', label: 'Calibrated frame', kind: KIND.IMAGE, accepts: isCalibratedImage },
    { name: 'sources', label: 'Its source catalog', kind: KIND.SOURCE_CATALOG },
  ],
  params: {
    window: { type: 'number', label: 'Centroid window', default: 1, min: 0.5, max: 3, step: 0.1, unit: '× FWHM',
      help: 'Width of the Gaussian weighting, in units of the star image size. Narrower: less sky noise, more '
        + 'sensitive to the pixel grid.' },
    minSnr: { type: 'number', label: 'Minimum signal-to-noise', default: 5, min: 2, max: 100, step: 1,
      help: 'Fainter detections are dropped: their positions are too uncertain to help.' },
    searchRadius: { type: 'number', label: 'Pointing search radius', default: 3, min: 0.5, max: 15, step: 0.5,
      unit: '′', help: 'How far from where the mount reported it pointed to look for the pattern of guide stars.' },
  },
  outputKinds: [KIND.ASTROMETRIC_CATALOG],
  run(inputs, params, ctx) {
    const imageProduct = inputs.image[0]
    const sourcesProduct = inputs.sources[0]
    const img = imageOf(imageProduct)
    const cat = sourcesProduct.data as SourceCatalog
    if (cat.image !== imageProduct.id) {
      throw new Error('That source catalog was measured on a different frame. Choose the catalog made from this frame.')
    }
    const { width: w, height: h, header, pixels, mask } = img
    const scale = header.pixelScale // arcsec per pixel
    const noise = cat.noise

    // Star size, from the second moments of bright, clean, unsaturated
    // sources. Galaxies among them are wider and stars all alike, so the
    // median of the smaller half (the lower quartile) is a star's.
    const bright = cat.x.map((_, i) => i)
      .filter(i => !(cat.flags[i] & (MASK.SATURATED | MASK.EDGE | MASK.COSMIC)) && cat.flux[i] > 50 * cat.fluxErr[i])
      .sort((a, b) => cat.flux[b] - cat.flux[a]).slice(0, 40)
    const sigmas = bright.map(i => momentSigma(pixels, w, h, cat.x[i], cat.y[i], 6,
      localBackground(pixels, w, h, cat.x[i], cat.y[i], 8, 14, mask))).filter(Number.isFinite)
    // Fall back on the catalog's aperture if nothing bright is clean.
    const fwhmPx = sigmas.length ? 2.3548 * sigmas.sort((a, b) => a - b)[Math.floor(sigmas.length / 4)] : cat.apertureRadius
    const sigmaW = Math.max(0.5, ((params.window as number) * fwhmPx) / 2.3548)

    // Re-measure every source that is significant enough.
    const out: AstrometricCatalog = {
      sources: sourcesProduct.id, image: imageProduct.id, header, epochJD: header.startJD + header.exposure / 2 / 86400,
      width: w, height: h, x: [], y: [], xErr: [], yErr: [], flux: [], snr: [], flags: [], known: [],
      fwhm: +(fwhmPx * scale).toFixed(4), spread: [], spreadErr: [],
    }
    const minSnr = params.minSnr as number
    const r0 = Math.max(4, 3 * fwhmPx), r1 = r0 + Math.max(4, 2 * fwhmPx)
    for (let i = 0; i < cat.x.length; i++) {
      const snr = cat.fluxErr[i] > 0 ? cat.flux[i] / cat.fluxErr[i] : 0
      if (!(snr >= minSnr)) continue
      const bg = localBackground(pixels, w, h, cat.x[i], cat.y[i], r0, r1, mask)
      const c = windowedCentroid(pixels, w, h, cat.x[i], cat.y[i], sigmaW, Number.isFinite(bg) ? bg : 0, noise, mask)
      if (!c.ok || !Number.isFinite(c.xErr)) continue
      out.x.push(+c.x.toFixed(4))
      out.y.push(+c.y.toFixed(4))
      out.xErr.push(+c.xErr.toFixed(5))
      out.yErr.push(+c.yErr.toFixed(5))
      out.flux.push(cat.flux[i])
      out.snr.push(+snr.toFixed(1))
      out.flags.push(cat.flags[i] | (c.masked & ~MASK.EDGE))
      out.known.push('')
      const [spread, spreadErr] = spreadModel(pixels, w, h, c.x, c.y, fwhmPx / 2.3548, Number.isFinite(bg) ? bg : 0, noise)
      out.spread.push(+spread.toFixed(5))
      out.spreadErr.push(Number.isFinite(spreadErr) ? +spreadErr.toFixed(5) : 1)
    }

    // Where the telescope pointed: the guide-star catalog matched to the
    // detections (proper motion applied; the field's own stars are too far
    // for their parallax to matter here).
    const { ra: ra0, dec: dec0, rotation } = header.pointing
    const tp = tangentPlane(ra0, dec0)
    const search = (params.searchRadius as number) * 60 // arcsec
    const halfDiag = 0.5 * Math.hypot(w, h) * scale
    const dir = new Vector3()
    const project = (s: SkyStar) => {
      apparentDirection(s.ra, s.dec, s.pmra, s.pmdec, 0, out.epochJD, null, dir)
      const st = toStandard(tp, dir)
      return st && { id: s.id, vmag: s.vmag, xi: st[0], eta: st[1] }
    }
    const nearby = ctx.sky.nearby()
    const near = new Set(nearby.map(s => s.id))
    const field = ctx.sky.reference({ ra: ra0 * DEG, dec: dec0 * DEG, radius: (halfDiag + search) * ARCSEC, magLimit: 99 })
      .filter(s => !near.has(s.id)).map(project).filter(p => p !== null)
    const byFlux = out.x.map((_, i) => i)
      .filter(i => !(out.flags[i] & (MASK.SATURATED | MASK.EDGE))).sort((a, b) => out.flux[b] - out.flux[a])
    const solved = solveField(byFlux.map(i => ({ x: out.x[i], y: out.y[i] })), field, {
      scale: scale * ARCSEC, rotation, w, h, searchPx: search / scale, maxRotation: 1.5, matchRadius: 2,
    })
    // The mount knows north only to some tenths of a degree; the stars tell it to seconds of arc (pixelToStandard's convention).
    if (solved.matches.length >= 6) {
      out.rotation = Math.atan2(solved.a[1] + solved.a[3], solved.a[4] - solved.a[0]) / DEG
    }
    const taken = new Set(solved.matches.map(m => byFlux[m.d]))

    // The nearby stars: near where they should be, but not there, since
    // their parallax is what we are after. From 35 AU the nearest of all
    // stands up to 27″ from its catalog place, so look within 30″, among
    // detections no field star explains, for one as bright as the catalog
    // says (within 1 mag, through this telescope's design: area ×
    // throughput in its filter; dust and aperture losses are smaller. A
    // saturated star's flux is only a lower limit).
    const inst = ctx.instrument(header.instrumentId)
    const named: string[] = []
    if (solved.matches.length >= 6) {
      for (const s of nearby) {
        const q = project(s)
        if (!q || Math.hypot(q.xi, q.eta) > (halfDiag + search) * ARCSEC) continue
        const [px, py] = solved.predict(q.xi, q.eta)
        const expected = inst ? photonRate(q.vmag, inst.filter) * collectingArea(inst) * inst.throughput * header.exposure : 0
        let hit = -1, off = 1
        for (let d = 0; d < out.x.length; d++) {
          if (taken.has(d) || out.known[d] || Math.hypot(out.x[d] - px, out.y[d] - py) * scale > 30) continue
          const dm = expected > 0 ? 2.5 * Math.log10(out.flux[d] / expected) : 0
          const miss = out.flags[d] & MASK.SATURATED ? Math.max(0, Math.abs(dm) - 2) : Math.abs(dm)
          if (miss < off) { off = miss; hit = d }
        }
        if (hit >= 0) { out.known[hit] = q.id; named.push(q.id) }
      }
    }
    const offset = Math.hypot(solved.a[2], solved.a[5]) / ARCSEC // arcsec, of the frame's centre
    const saturatedKnown = named.filter(id => out.flags[out.known.indexOf(id)] & MASK.SATURATED)

    const good = out.x.map((_, i) => i).filter(i => out.snr[i] >= 10 && !(out.flags[i] & (MASK.SATURATED | MASK.EDGE)))
    const brightErr = good.filter(i => out.snr[i] >= 50).map(i => Math.hypot(out.xErr[i], out.yErr[i]) / Math.SQRT2)
    const medErr = brightErr.length ? median(brightErr) * scale * 1000 : NaN
    const passed = good.length >= 10 && Number.isFinite(fwhmPx) && saturatedKnown.length === 0
    return {
      outputs: [{ kind: KIND.ASTROMETRIC_CATALOG, data: out }],
      passed,
      diagnostics: [
        { type: 'value', label: 'Stars measured', value: out.x.length },
        { type: 'value', label: 'Well-measured stars (S/N ≥ 10, clean)', value: good.length, pass: good.length >= 10 },
        { type: 'value', label: 'Galaxies among them', value: good.filter(i => !isPointlike(out, i)).length,
          help: 'Sources clearly wider than a star. They make poor position references: a star is a point, a galaxy is not.' },
        { type: 'value', label: 'Star image size (FWHM)', value: +(fwhmPx * scale).toFixed(2), unit: '″',
          help: `${fwhmPx.toFixed(2)} pixels. Each star must cover a few pixels for its centre to be found to a small fraction of one.` },
        { type: 'value', label: 'Position error, bright stars', value: Number.isFinite(medErr) ? +medErr.toFixed(1) : '—',
          unit: 'mas', help: 'Median 1σ error per axis for stars with S/N ≥ 50, from photon and background noise.' },
        { type: 'value', label: 'Nearby stars in the field', value: named.length ? named.join(', ') : 'none',
          help: 'Stars known to be within 10 parsecs, found in this frame.' },
        { type: 'value', label: 'Guide stars matched', value: solved.matches.length },
        ...(saturatedKnown.length ? [{ type: 'value' as const, label: 'Saturated nearby stars', value: saturatedKnown.join(', '),
          pass: false, help: 'Their centres are lost to full-well bleeding. Take a shorter exposure.' }] : []),
        ...(solved.matches.length ? [{ type: 'value' as const, label: 'Mount pointing offset', value: +offset.toFixed(1), unit: '″' }] : []),
      ],
    }
  },
}
