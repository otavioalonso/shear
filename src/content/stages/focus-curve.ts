import type { Stage } from '../../sim/pipeline/stage'
import { median, robustStats } from '../../sim/pipeline/imageops'
import type { Image } from '../../sim/pipeline/image'
import { KIND, imageOf, type FocusCurve, telescopeOf } from '../products'

/** A raw star frame taken with a focuser reading in its header. */
const isFocusFrame = (p: { kind: string, data: unknown }) =>
  p.kind === KIND.IMAGE && imageOf(p as never).unit === 'ADU'
  && imageOf(p as never).header.frame === 'science' && typeof imageOf(p as never).header.focuser === 'number'

const EDGE = 12 // pixels kept clear of the frame's edge

/**
 * Sizes of the bright, isolated, unsaturated stars in a raw frame: second
 * moments about the centroid, inside a window of 4σ (refined twice), with
 * the background taken from a ring just outside. σ² = (Mxx + Myy) / 2 and
 * FWHM = 2√(2 ln 2) σ, the Gaussian equivalent. A star lights the pixels
 * on all four sides of its brightest one (to at least 0.3 of it, for images
 * of FWHM 2 pixels or more); a hot pixel lights none and a cosmic-ray track
 * at most two, so peaks with a neighbour under 0.15 are dropped. It matters
 * far from focus, where they outshine the spread-out stars.
 */
export function starSizes(img: Image, threshold: number, maxStars: number): number[] {
  const { width: w, height: h, pixels } = img
  const { median: bg, sigma } = robustStats(pixels)
  const cut = bg + threshold * sigma
  const sat = 0.8 * img.header.saturation
  const peaks: { x: number, y: number, v: number }[] = []
  for (let y = EDGE; y < h - EDGE; y++) {
    for (let x = EDGE; x < w - EDGE; x++) {
      const v = pixels[y * w + x]
      if (v < cut || v > sat) continue
      let isMax = true
      for (let dy = -2; dy <= 2 && isMax; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          if ((dx || dy) && pixels[(y + dy) * w + x + dx] > v) { isMax = false; break }
        }
      }
      const faintest = Math.min(pixels[y * w + x - 1], pixels[y * w + x + 1], pixels[(y - 1) * w + x], pixels[(y + 1) * w + x])
      if (isMax && faintest - bg > 0.15 * (v - bg)) peaks.push({ x, y, v })
    }
  }
  peaks.sort((a, b) => b.v - a.v)

  const sizes: number[] = []
  for (const p of peaks) {
    if (sizes.length >= maxStars) break
    let cx = p.x, cy = p.y, r = 6, s2 = 0, ok = true
    for (let iter = 0; iter < 3 && ok; iter++) {
      const R = Math.ceil(r)
      if (cx - R - 4 < 0 || cy - R - 4 < 0 || cx + R + 4 >= w || cy + R + 4 >= h) { ok = false; break }
      // Local background: median of a ring from R + 1 to R + 3.
      const ring: number[] = []
      for (let dy = -R - 3; dy <= R + 3; dy++) {
        for (let dx = -R - 3; dx <= R + 3; dx++) {
          const d = Math.hypot(dx, dy)
          if (d > R + 1 && d <= R + 3) ring.push(pixels[(Math.round(cy) + dy) * w + Math.round(cx) + dx])
        }
      }
      const local = median(ring)
      let sum = 0, sx = 0, sy = 0, sxx = 0, syy = 0
      for (let dy = -R; dy <= R; dy++) {
        for (let dx = -R; dx <= R; dx++) {
          if (dx * dx + dy * dy > r * r) continue
          const x = Math.round(cx) + dx, y = Math.round(cy) + dy
          const f = pixels[y * w + x] - local
          // Another star inside the window spoils the moments.
          if (pixels[y * w + x] > sat || ((Math.abs(dx) > 2 || Math.abs(dy) > 2) && f > 0.5 * (p.v - local))) ok = false
          sum += f; sx += f * x; sy += f * y; sxx += f * x * x; syy += f * y * y
        }
      }
      if (!ok || sum <= 0) { ok = false; break }
      cx = sx / sum; cy = sy / sum
      s2 = 0.5 * (sxx / sum - cx * cx + syy / sum - cy * cy)
      if (!(s2 > 0.36)) { ok = false; break } // σ < 0.6 pixel: a hot pixel or cosmic ray
      r = Math.max(4, 4 * Math.sqrt(s2))
    }
    if (ok) sizes.push(2 * Math.sqrt(2 * Math.LN2) * Math.sqrt(s2))
  }
  return sizes
}

/**
 * Weighted least squares for y = c₀ + c₁x + c₂x², with the covariance of
 * the coefficients. x is centred on its mean first (passed back as x̄).
 */
function fitParabola(x: number[], y: number[], err: number[]) {
  const xm = x.reduce((a, b) => a + b, 0) / x.length
  const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0]
  for (let i = 0; i < x.length; i++) {
    const u = x[i] - xm, wgt = 1 / err[i] ** 2
    const f = [1, u, u * u]
    for (let j = 0; j < 3; j++) {
      b[j] += wgt * f[j] * y[i]
      for (let k = 0; k < 3; k++) A[j][k] += wgt * f[j] * f[k]
    }
  }
  const inv = invert3(A)
  if (!inv) return null
  const c = inv.map(row => row[0] * b[0] + row[1] * b[1] + row[2] * b[2])
  return { c, cov: inv, xm }
}

function invert3(m: number[][]): number[][] | null {
  const [[a, b, c], [d, e, f], [g, h, i]] = m
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g
  const det = a * A + b * B + c * C
  if (!Number.isFinite(det) || Math.abs(det) < 1e-300) return null
  return [
    [A / det, -(b * i - c * h) / det, (b * f - c * e) / det],
    [B / det, (a * i - c * g) / det, -(a * f - c * d) / det],
    [C / det, -(a * h - b * g) / det, (a * e - b * d) / det],
  ]
}

/**
 * Focus curve: how sharp the stars are at each focuser setting, and where
 * they are sharpest. Out of focus by δ, a star's image widens by a blur
 * disc whose size grows linearly with δ, and blurs add in quadrature, so
 * FWHM² is a parabola in the focuser reading (optics/condition.ts): fit it
 * and take its minimum. This is how observatories focus, by hand or by
 * autofocus routines.
 */
export const stage: Stage = {
  id: 'focus-curve',
  version: '2',
  name: 'Focus curve',
  description:
    'Measure how big the stars are in frames taken at different focuser settings, and find the setting '
    + 'where they are smallest. Bracket the best focus: take frames on both sides of it.',
  inputs: [{ name: 'frames', label: 'Raw star frames at several focuser settings', kind: KIND.IMAGE, min: 4, max: 30, accepts: isFocusFrame, group: telescopeOf }],
  params: {
    threshold: { type: 'number', label: 'Star threshold', default: 30, min: 5, max: 200, step: 5, unit: 'σ',
      help: 'Only peaks this far above the background noise are measured: bright stars give clean sizes.' },
    stars: { type: 'number', label: 'Stars per frame', default: 40, min: 5, max: 200, step: 5,
      help: 'The brightest isolated stars in each frame. The median of their sizes resists odd ones (and the odd galaxy).' },
  },
  outputKinds: [KIND.FOCUS_CURVE],
  run(inputs, params) {
    const frames = inputs.frames.map(imageOf)
    const scale = frames[0].header.pixelScale
    const sameScope = frames.every(f => f.header.structureId === frames[0].header.structureId)
    const per = frames.map(f => {
      const sizes = starSizes(f, params.threshold as number, params.stars as number)
      const n = sizes.length
      const { sigma } = n >= 3 ? robustStats(sizes) : { sigma: NaN }
      // The median's standard error, √(π/2) σ / √n for a normal spread.
      return { focuser: f.header.focuser!, fwhm: median(sizes) * scale, err: (1.2533 * sigma * scale) / Math.sqrt(Math.max(n, 1)), n }
    })
    const good = per.filter(p => p.n >= 5 && Number.isFinite(p.fwhm) && p.err > 0)
    const settings = new Set(good.map(p => p.focuser.toFixed(3))).size

    let best = NaN, bestErr = NaN, minFwhm = NaN
    let fit: { x: number[], y: number[] } | undefined
    const solved = good.length >= 3 ? fitParabola(good.map(p => p.focuser), good.map(p => p.fwhm ** 2), good.map(p => 2 * p.fwhm * p.err)) : null
    if (solved && solved.c[2] > 0) {
      const [c0, c1, c2] = solved.c
      const u = -c1 / (2 * c2)
      best = solved.xm + u
      // Error propagation: ∂u/∂c₁ = −1/(2c₂), ∂u/∂c₂ = c₁/(2c₂²).
      const g = [0, -1 / (2 * c2), c1 / (2 * c2 * c2)]
      let v = 0
      for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) v += g[j] * solved.cov[j][k] * g[k]
      // The medians' errors leave out what differs from frame to frame (which
      // stars, their neighbours): if the points scatter about the parabola by
      // more than their errors, scale the error up to match.
      const chi2 = good.reduce((a, p) => {
        const du = p.focuser - solved.xm
        return a + ((p.fwhm ** 2 - c0 - c1 * du - c2 * du * du) / (2 * p.fwhm * p.err)) ** 2
      }, 0)
      bestErr = Math.sqrt(Math.max(v, 0) * Math.max(1, good.length > 3 ? chi2 / (good.length - 3) : 1))
      minFwhm = Math.sqrt(Math.max(c0 - (c1 * c1) / (4 * c2), 0))
      const xs = good.map(p => p.focuser)
      const lo = Math.min(...xs), hi = Math.max(...xs)
      fit = { x: [], y: [] }
      for (let i = 0; i <= 40; i++) {
        const x = lo + ((hi - lo) * i) / 40, du = x - solved.xm
        fit.x.push(+x.toFixed(4))
        fit.y.push(+Math.sqrt(Math.max(c0 + c1 * du + c2 * du * du, 0)).toFixed(2))
      }
    }
    const xs = good.map(p => p.focuser)
    const bracketed = Number.isFinite(best) && best > Math.min(...xs) && best < Math.max(...xs)
    // Good enough when setting the focuser wrong by the uncertainty makes stars
    // under 1 % larger: FWHM² = F² + c₂ δ², so δ² < 2 % of F² / c₂. How many
    // micrometres that is depends on the telescope.
    const tolerance = solved && solved.c[2] > 0 ? Math.sqrt((0.02 * minFwhm ** 2) / solved.c[2]) : NaN
    const precise = bestErr < tolerance
    const passed = sameScope && settings >= 4 && bracketed && precise

    const curve: FocusCurve = {
      images: inputs.frames.map(p => p.id),
      instrumentId: frames[0].header.instrumentId,
      structureId: frames[0].header.structureId,
      focuser: per.map(p => p.focuser),
      fwhm: per.map(p => +p.fwhm.toFixed(3)),
      fwhmErr: per.map(p => +p.err.toFixed(3)),
      stars: per.map(p => p.n),
      best: +best.toFixed(4),
      bestErr: +bestErr.toFixed(4),
      minFwhm: +minFwhm.toFixed(2),
    }
    const order = per.map((_, i) => i).sort((a, b) => per[a].focuser - per[b].focuser)
    return {
      outputs: [{ kind: KIND.FOCUS_CURVE, data: curve }],
      passed,
      diagnostics: [
        { type: 'value', label: 'Focuser settings', value: settings, pass: settings >= 4,
          help: 'Frames at four or more different settings, with enough stars in each.' },
        ...(sameScope ? [] : [{ type: 'value' as const, label: 'Telescopes', value: 'several', pass: false,
          help: 'Every frame must come from the same telescope.' }]),
        { type: 'value', label: 'Best focus', value: Number.isFinite(best) ? +best.toFixed(3) : 'no minimum', unit: 'mm',
          pass: bracketed, help: 'The bottom of the curve. It must lie between your lowest and highest settings: bracket it.' },
        { type: 'value', label: 'Uncertainty', value: Number.isFinite(bestErr) ? +bestErr.toFixed(4) : '—', unit: 'mm',
          pass: precise, help: `To keep stars within 1 % of their sharpest, know best focus to ${Number.isFinite(tolerance) ? tolerance.toFixed(3) : '—'} mm. More settings, or settings further either side of focus, pin it down better.` },
        { type: 'value', label: 'Sharpest stars (fit)', value: Number.isFinite(minFwhm) ? +minFwhm.toFixed(2) : '—', unit: '″ FWHM' },
        {
          type: 'curve', label: 'Star size against focuser', pointsOnly: true,
          x: order.map(i => per[i].focuser), y: order.map(i => +per[i].fwhm.toFixed(2)),
          xLabel: 'focuser (mm)', yLabel: 'FWHM (″)', ...(fit ? { fit } : {}),
        },
      ],
    }
  },
}
