import { Vector3 } from 'three'
import type { Stage } from '../../sim/pipeline/stage'
import { MASK } from '../../sim/pipeline/image'
import { median } from '../../sim/pipeline/imageops'
import { ARCSEC, DEG } from '../../sim/astro/constants'
import { collectingArea } from '../../sim/optics/instrument'
import { apparentDirection } from '../../sim/sky/apparent'
import { photonRate } from '../../sim/sky/photometry'
import { standardToPixel, tangentPlane, toStandard } from '../../sim/sky/projection'
import { KIND, imageOf, isCalibratedImage, type AstrometricCatalog, type SourceCatalog } from '../products'

/**
 * Precise astrometry: re-measure every detected star's position on the
 * calibrated frame with a Gaussian-windowed centroid, and give each position
 * an error from the photon and background noise. Then name the known stars
 * in the frame (reference catalog, V < 8) by matching the brightest
 * detections to them near where the mount reported it pointed, checking
 * that each is as bright as it should be.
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
 * What is left out: the error does not include the image synthesis's
 * sub-pixel sampling of the PSF (a star is drawn at the nearest fifth of a
 * pixel, so up to ±0.1 pixel off, about 0.06 pixel rms). The parallax fit
 * measures that floor from the reference stars' scatter.
 *
 * No astrometric solution is fitted here: parallax needs one tied to the
 * background stars, not to catalog positions that already assume the
 * answer (see parallax.ts).
 */

/** Unweighted second moment of the light within radius r (pixels): σ of an equivalent Gaussian. */
function momentSigma(img: Float32Array, w: number, h: number, x: number, y: number, r: number, bg: number): number {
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
function localBackground(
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

export const stage: Stage = {
  id: 'astrometry',
  version: '1',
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
    searchRadius: { type: 'number', label: 'Known-star search radius', default: 6, min: 0.5, max: 30, step: 0.5,
      unit: '′', help: 'How far from where the mount reported it pointed to look for the known stars.' },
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

    // Star size, from the second moments of bright, clean, unsaturated stars.
    const bright = cat.x.map((_, i) => i)
      .filter(i => !(cat.flags[i] & (MASK.SATURATED | MASK.EDGE | MASK.COSMIC)) && cat.flux[i] > 50 * cat.fluxErr[i])
      .sort((a, b) => cat.flux[b] - cat.flux[a]).slice(0, 40)
    const sigmas = bright.map(i => momentSigma(pixels, w, h, cat.x[i], cat.y[i], 6,
      localBackground(pixels, w, h, cat.x[i], cat.y[i], 8, 14, mask))).filter(Number.isFinite)
    // Fall back on the catalog's aperture if nothing bright is clean.
    const fwhmPx = sigmas.length ? 2.3548 * median(sigmas) : cat.apertureRadius
    const sigmaW = Math.max(0.5, ((params.window as number) * fwhmPx) / 2.3548)

    // Re-measure every source that is significant enough.
    const out: AstrometricCatalog = {
      sources: sourcesProduct.id, image: imageProduct.id, header, epochJD: header.startJD + header.exposure / 2 / 86400,
      width: w, height: h, x: [], y: [], xErr: [], yErr: [], flux: [], snr: [], flags: [], known: [],
      fwhm: +(fwhmPx * scale).toFixed(4),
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
    }

    // Known stars: project the reference catalog at the reported pointing
    // (proper motion applied, parallax not: that is what we will measure),
    // and find the offset that puts the most of them on bright detections.
    const { ra: ra0, dec: dec0, rotation } = header.pointing
    const tp = tangentPlane(ra0, dec0)
    const search = (params.searchRadius as number) * 60 // arcsec
    const halfDiag = 0.5 * Math.hypot(w, h) * scale
    const refs = ctx.sky.reference({ ra: ra0 * DEG, dec: dec0 * DEG, radius: (halfDiag + search) * ARCSEC, magLimit: 99 })
    const dir = new Vector3()
    const pred = refs.flatMap(s => {
      apparentDirection(s.ra, s.dec, s.pmra, s.pmdec, 0, out.epochJD, null, dir)
      const st = toStandard(tp, dir)
      if (!st) return []
      const [x, y] = standardToPixel(st[0], st[1], scale * ARCSEC, rotation, w, h)
      return [{ id: s.id, x, y, vmag: s.vmag }]
    })
    const candidates = out.x.map((_, i) => i).sort((a, b) => out.flux[b] - out.flux[a]).slice(0, 15)
    const tol = Math.max(3 / scale, 2 * fwhmPx) // pixels
    const searchPx = search / scale
    // A known star must also be about as bright as its magnitude says, through
    // this telescope's design (collecting area × throughput in its filter).
    // Within a factor of 4 (1.5 mag): aperture losses and colour terms are far
    // smaller, and a field star mistaken for it is usually much fainter. A
    // saturated star's flux is a lower limit.
    const inst = ctx.instrument(header.instrumentId)
    const plausible = (d: number, vmag: number) => {
      if (!inst) return true
      const expected = photonRate(vmag, inst.filter) * collectingArea(inst) * inst.throughput * header.exposure
      const ratio = out.flux[d] / expected
      return ratio > 0.25 && (ratio < 4 || !!(out.flags[d] & MASK.SATURATED))
    }
    let best = { n: 0, flux: 0, dx: 0, dy: 0 }
    for (const p of pred) {
      for (const c of candidates) {
        const dx = out.x[c] - p.x, dy = out.y[c] - p.y
        if (Math.hypot(dx, dy) > searchPx || !plausible(c, p.vmag)) continue
        let n = 0, flux = 0
        for (const q of pred) {
          for (const d of candidates) {
            if (Math.hypot(out.x[d] - q.x - dx, out.y[d] - q.y - dy) < tol && plausible(d, q.vmag)) {
              n++; flux += out.flux[d]; break
            }
          }
        }
        if (n > best.n || (n === best.n && flux > best.flux)) best = { n, flux, dx, dy }
      }
    }
    const named: string[] = []
    if (best.n > 0) {
      for (const q of pred) {
        let hit = -1, hd = tol
        for (const d of candidates) {
          const dist = Math.hypot(out.x[d] - q.x - best.dx, out.y[d] - q.y - best.dy)
          if (dist < hd && !out.known[d] && plausible(d, q.vmag)) { hd = dist; hit = d }
        }
        if (hit >= 0) { out.known[hit] = q.id; named.push(q.id) }
      }
    }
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
        { type: 'value', label: 'Star image size (FWHM)', value: +(fwhmPx * scale).toFixed(2), unit: '″',
          help: `${fwhmPx.toFixed(2)} pixels. Each star must cover a few pixels for its centre to be found to a small fraction of one.` },
        { type: 'value', label: 'Position error, bright stars', value: Number.isFinite(medErr) ? +medErr.toFixed(1) : '—',
          unit: 'mas', help: 'Median 1σ error per axis for stars with S/N ≥ 50, from photon and background noise.' },
        { type: 'value', label: 'Known stars in the field', value: named.length ? named.join(', ') : 'none',
          help: 'Stars from your reference catalog (brighter than V = 8) found in this frame.' },
        ...(saturatedKnown.length ? [{ type: 'value' as const, label: 'Saturated known stars', value: saturatedKnown.join(', '),
          pass: false, help: 'Their centres are lost to full-well bleeding. Take a shorter exposure.' }] : []),
        ...(named.length ? [{ type: 'value' as const, label: 'Mount pointing offset',
          value: +((Math.hypot(best.dx, best.dy) * scale) / 60).toFixed(2), unit: '′' }] : []),
      ],
    }
  },
}
