/**
 * Image-processing building blocks shared by pipeline stages. Plain loops over
 * row-major Float32Arrays; nothing here knows about the game.
 */

/** Median of a numeric array (copies it). */
export function median(values: ArrayLike<number>): number {
  const a = Float64Array.from(values).sort()
  const n = a.length
  if (n === 0) return NaN
  return n % 2 ? a[(n - 1) / 2] : 0.5 * (a[n / 2 - 1] + a[n / 2])
}

/**
 * Median and a robust σ (1.4826 × median absolute deviation), with one round
 * of 3σ clipping. Uses at most `maxSamples` evenly spaced values.
 */
export function robustStats(values: ArrayLike<number>, maxSamples = 200000): { median: number, sigma: number } {
  const step = Math.max(1, Math.floor(values.length / maxSamples))
  const sample: number[] = []
  for (let i = 0; i < values.length; i += step) {
    const v = values[i]
    if (Number.isFinite(v)) sample.push(v)
  }
  let m = median(sample)
  let s = 1.4826 * median(sample.map(v => Math.abs(v - m)))
  const kept = sample.filter(v => Math.abs(v - m) < 3 * s + 1e-12)
  if (kept.length > 10) {
    m = median(kept)
    s = 1.4826 * median(kept.map(v => Math.abs(v - m)))
  }
  return { median: m, sigma: s }
}

/** Per-pixel median of a stack of equally sized images. */
export function stackMedian(frames: Float32Array[]): Float32Array {
  const n = frames.length
  const out = new Float32Array(frames[0].length)
  const tmp = new Float64Array(n)
  for (let i = 0; i < out.length; i++) {
    for (let k = 0; k < n; k++) tmp[k] = frames[k][i]
    tmp.sort()
    out[i] = n % 2 ? tmp[(n - 1) / 2] : 0.5 * (tmp[n / 2 - 1] + tmp[n / 2])
  }
  return out
}

export function stackMean(frames: Float32Array[]): Float32Array {
  const out = new Float32Array(frames[0].length)
  for (const f of frames) for (let i = 0; i < out.length; i++) out[i] += f[i]
  for (let i = 0; i < out.length; i++) out[i] /= frames.length
  return out
}

/**
 * Smooth background map: robust median in mesh × mesh boxes (masked pixels
 * skipped), bilinearly interpolated between box centres.
 */
export function backgroundMap(img: Float32Array, w: number, h: number, mesh: number, mask?: Uint8Array): Float32Array {
  const bx = Math.max(1, Math.round(w / mesh))
  const by = Math.max(1, Math.round(h / mesh))
  const grid = new Float64Array(bx * by)
  for (let j = 0; j < by; j++) {
    for (let i = 0; i < bx; i++) {
      const x0 = Math.floor((i * w) / bx), x1 = Math.floor(((i + 1) * w) / bx)
      const y0 = Math.floor((j * h) / by), y1 = Math.floor(((j + 1) * h) / by)
      const vals: number[] = []
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const k = y * w + x
        if (!mask || !mask[k]) vals.push(img[k])
      }
      grid[j * bx + i] = vals.length ? robustStats(vals).median : 0
    }
  }
  const out = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    const gy = Math.max(0, Math.min(by - 1, (y + 0.5) * by / h - 0.5))
    const j0 = Math.floor(gy), j1 = Math.min(by - 1, j0 + 1), fy = gy - j0
    for (let x = 0; x < w; x++) {
      const gx = Math.max(0, Math.min(bx - 1, (x + 0.5) * bx / w - 0.5))
      const i0 = Math.floor(gx), i1 = Math.min(bx - 1, i0 + 1), fx = gx - i0
      out[y * w + x] = (1 - fy) * ((1 - fx) * grid[j0 * bx + i0] + fx * grid[j0 * bx + i1])
        + fy * ((1 - fx) * grid[j1 * bx + i0] + fx * grid[j1 * bx + i1])
    }
  }
  return out
}

/** Separable Gaussian smoothing (σ in pixels), edges handled by renormalising. */
export function gaussianSmooth(img: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const r = Math.max(1, Math.ceil(3 * sigma))
  const k = Float64Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-0.5 * ((i - r) / sigma) ** 2))
  const tmp = new Float32Array(w * h)
  const out = new Float32Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0, n = 0
    for (let d = -r; d <= r; d++) {
      const xx = x + d
      if (xx < 0 || xx >= w) continue
      s += k[d + r] * img[y * w + xx]
      n += k[d + r]
    }
    tmp[y * w + x] = s / n
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0, n = 0
    for (let d = -r; d <= r; d++) {
      const yy = y + d
      if (yy < 0 || yy >= h) continue
      s += k[d + r] * tmp[yy * w + x]
      n += k[d + r]
    }
    out[y * w + x] = s / n
  }
  return out
}

/**
 * Connected groups (8-neighbour) of pixels above `threshold` (a per-pixel
 * array or one number), with at least `minArea` pixels; masked pixels never
 * start or join a group.
 */
export function findComponents(
  img: Float32Array, w: number, h: number, threshold: number | Float32Array, minArea: number, mask?: Uint8Array,
): number[][] {
  const seen = new Uint8Array(w * h)
  const above = (k: number) => img[k] > (typeof threshold === 'number' ? threshold : threshold[k]) && !(mask && mask[k])
  const out: number[][] = []
  const stack: number[] = []
  for (let k = 0; k < w * h; k++) {
    if (seen[k] || !above(k)) continue
    const comp: number[] = []
    stack.push(k)
    seen[k] = 1
    while (stack.length) {
      const p = stack.pop()!
      comp.push(p)
      const px = p % w, py = (p - px) / w
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const x = px + dx, y = py + dy
        if (x < 0 || y < 0 || x >= w || y >= h) continue
        const q = y * w + x
        if (!seen[q] && above(q)) {
          seen[q] = 1
          stack.push(q)
        }
      }
    }
    if (comp.length >= minArea) out.push(comp)
  }
  return out
}

/** Flux-weighted centroid of a pixel group (positive pixels only). */
export function centroid(img: Float32Array, w: number, comp: number[]): { x: number, y: number, peak: number } {
  let sx = 0, sy = 0, s = 0, peak = -Infinity
  for (const k of comp) {
    const v = img[k]
    peak = Math.max(peak, v)
    if (v <= 0) continue
    const x = k % w, y = (k - x) / w
    sx += v * x
    sy += v * y
    s += v
  }
  if (s <= 0) {
    const k = comp[0]
    return { x: k % w, y: Math.floor(k / w), peak }
  }
  return { x: sx / s, y: sy / s, peak }
}

/**
 * Sum within a circular aperture (pixels whose centres lie within r), and
 * the pixel count; also whether any of them is flagged in `mask`.
 */
export function apertureSum(
  img: Float32Array, w: number, h: number, x: number, y: number, r: number, mask?: Uint8Array,
): { sum: number, n: number, flagged: number } {
  let sum = 0, n = 0, flagged = 0
  for (let yy = Math.max(0, Math.floor(y - r)); yy <= Math.min(h - 1, Math.ceil(y + r)); yy++) {
    for (let xx = Math.max(0, Math.floor(x - r)); xx <= Math.min(w - 1, Math.ceil(x + r)); xx++) {
      if ((xx - x) ** 2 + (yy - y) ** 2 > r * r) continue
      const k = yy * w + xx
      sum += img[k]
      n++
      if (mask) flagged |= mask[k]
    }
  }
  return { sum, n, flagged }
}
