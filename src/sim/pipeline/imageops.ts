/**
 * Image-processing building blocks shared by pipeline stages. Plain loops over
 * row-major Float32Arrays; nothing here knows about the game.
 */

/** Median of a numeric array (copies it). */
export function median(values: ArrayLike<number>): number {
  const n = values.length
  if (n === 0) return NaN
  const a = new Float64Array(n)
  for (let i = 0; i < n; i++) if (Number.isNaN(a[i] = values[i])) return sortedMedian(Float64Array.from(values).sort())
  if (n < 64) return sortedMedian(a.sort())
  const k = n >> 1, upper = select(a, k)
  if (n % 2) return upper
  let lower = -Infinity
  for (let i = 0; i < k; i++) if (a[i] > lower) lower = a[i]
  return 0.5 * (lower + upper)
}
const sortedMedian = (a: Float64Array) => (a.length % 2 ? a[(a.length - 1) / 2] : 0.5 * (a[a.length / 2 - 1] + a[a.length / 2]))

/** The k-th smallest value (Hoare's quickselect); smaller ones end up before it. The same as sorting, in a fraction of the time. */
function select(a: Float64Array, k: number): number {
  let lo = 0, hi = a.length - 1
  while (lo < hi) {
    // The middle of three as pivot: neither sorted nor constant data slow it down.
    const x = a[lo], y = a[(lo + hi) >> 1], z = a[hi], p = Math.max(Math.min(x, y), Math.min(Math.max(x, y), z))
    let i = lo, j = hi
    while (i <= j) {
      while (a[i] < p) i++
      while (a[j] > p) j--
      if (i <= j) { const t = a[i]; a[i++] = a[j]; a[j--] = t }
    }
    if (k <= j) hi = j; else if (k >= i) lo = i; else return a[k]
  }
  return a[k]
}

/**
 * Median and a robust σ (1.4826 × median absolute deviation), with one round
 * of 3σ clipping. Uses at most `maxSamples` evenly spaced values.
 */
export function robustStats(values: ArrayLike<number>, maxSamples = 200000): { median: number, sigma: number } {
  const step = Math.max(1, Math.floor(values.length / maxSamples))
  const sample = new Float64Array(Math.ceil(values.length / step)), off = new Float64Array(sample.length)
  let n = 0
  for (let i = 0; i < values.length; i += step) if (Number.isFinite(values[i])) sample[n++] = values[i]
  const spread = (of: Float64Array, count: number, m: number) => {
    for (let i = 0; i < count; i++) off[i] = Math.abs(of[i] - m)
    return 1.4826 * median(off.subarray(0, count))
  }
  let m = median(sample.subarray(0, n))
  let s = spread(sample, n, m), kept = 0
  for (let i = 0; i < n; i++) if (Math.abs(sample[i] - m) < 3 * s + 1e-12) sample[kept++] = sample[i]
  if (kept > 10) {
    m = median(sample.subarray(0, kept))
    s = spread(sample, kept, m)
  }
  return { median: m, sigma: s }
}

/**
 * The level of a patch of sky: the mean of the middle half of its values
 * (the interquartile mean), after 3σ clipping. As deaf to the stars in the
 * patch as the median, but pixels come in whole counts, and with a read
 * noise of a count or two the median can only jump between them: an error
 * of up to half a count in every pixel, a tenth of a magnitude for a faint
 * star. This mean moves smoothly.
 */
export function skyLevel(values: ArrayLike<number>): number {
  const { median: m, sigma: s } = robustStats(values)
  const kept = Float64Array.from(values).filter(v => Math.abs(v - m) < 3 * s + 1e-12).sort()
  const from = Math.floor(kept.length / 4), to = kept.length - from
  if (to <= from) return m
  let sum = 0
  for (let i = from; i < to; i++) sum += kept[i]
  return sum / (to - from)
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
 * Smooth background map: robust level in mesh × mesh boxes (masked pixels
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
      grid[j * bx + i] = vals.length ? skyLevel(vals) : 0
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

/**
 * Split a pixel group that holds several stars, at the saddles between
 * their peaks (the idea of SExtractor's deblending, Bertin & Arnouts 1996,
 * A&AS 117, 393). Pixels are taken from the brightest down; each joins the
 * peak it touches. Where two peaks meet, the lower is a star of its own if
 * it rises above that saddle by more than 5σ of its noise and by more than
 * `contrast` of the higher one; otherwise they are one star. A group that
 * touches a masked pixel stays whole: round a saturated or removed core the
 * brightest pixels left are no peaks.
 */
export function deblend(
  img: Float32Array, w: number, h: number, comp: number[], sigmaAt: (v: number) => number, mask?: Uint8Array, contrast = 0.005,
): number[][] {
  if (comp.length < 4) return [comp]
  const order = [...comp].sort((a, b) => img[b] - img[a] || a - b)
  const label = new Map<number, number>()
  const parent: number[] = [], top: number[] = []
  const root = (l: number) => { while (parent[l] !== l) l = parent[l]; return l }
  for (const k of order) {
    const x = k % w, y = (k - x) / w
    const near: number[] = []
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const px = x + dx, py = y + dy
      if ((!dx && !dy) || px < 0 || py < 0 || px >= w || py >= h) continue
      const q = py * w + px
      if (mask && mask[q]) return [comp]
      const l = label.get(q)
      if (l !== undefined && !near.includes(root(l))) near.push(root(l))
    }
    if (!near.length) {
      label.set(k, parent.length)
      parent.push(parent.length)
      top.push(img[k])
      continue
    }
    near.sort((a, b) => top[b] - top[a])
    label.set(k, near[0])
    for (const l of near.slice(1)) {
      if (top[l] - img[k] < Math.max(5 * sigmaAt(top[l]), contrast * top[near[0]])) parent[l] = near[0]
    }
  }
  const groups = new Map<number, number[]>()
  for (const k of comp) {
    const l = root(label.get(k)!)
    const g = groups.get(l)
    if (g) g.push(k)
    else groups.set(l, [k])
  }
  return [...groups.values()]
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

/** Sub-pixels a side for pixels cut by an aperture's edge, as in SExtractor (Bertin & Arnouts 1996). */
const SUBPIXELS = 5

/**
 * Sum within a circular aperture and its area in pixels; also whether any
 * pixel in it is flagged in `mask`. Pixels on the edge count by the share of
 * them inside, from 5 × 5 sub-pixels: counting whole ones only would change
 * the aperture's size with where the star falls on the pixels, and make a
 * steady star seem to vary by a few percent.
 */
export function apertureSum(
  img: Float32Array, w: number, h: number, x: number, y: number, r: number, mask?: Uint8Array,
): { sum: number, n: number, flagged: number } {
  let sum = 0, n = 0, flagged = 0
  const half = Math.SQRT1_2 // from a pixel's centre to its corner
  for (let yy = Math.max(0, Math.floor(y - r)); yy <= Math.min(h - 1, Math.ceil(y + r)); yy++) {
    for (let xx = Math.max(0, Math.floor(x - r)); xx <= Math.min(w - 1, Math.ceil(x + r)); xx++) {
      const d = Math.hypot(xx - x, yy - y)
      if (d >= r + half) continue
      let share = 1
      if (d > r - half) {
        let inside = 0
        for (let j = 0; j < SUBPIXELS; j++) for (let i = 0; i < SUBPIXELS; i++) {
          const sx = xx + (i + 0.5) / SUBPIXELS - 0.5 - x, sy = yy + (j + 0.5) / SUBPIXELS - 0.5 - y
          if (sx * sx + sy * sy <= r * r) inside++
        }
        if (!inside) continue
        share = inside / SUBPIXELS ** 2
      }
      const k = yy * w + xx
      sum += share * img[k]
      n += share
      if (mask) flagged |= mask[k]
    }
  }
  return { sum, n, flagged }
}
