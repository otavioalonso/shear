/** Fourier transforms of square grids whose side is a power of two, in place: Σ f exp(∓2πi k·x / n), not divided by anything. */
export function fft2(re: Float64Array, im: Float64Array, n: number, inverse = false): void {
  const plan = planFor(n)
  const a = new Float64Array(n * BLOCK), b = new Float64Array(n * BLOCK)
  for (let y = 0; y < n; y++) line(re, im, y * n, 1, n, plan, inverse)
  // Columns, several at a time copied side by side: stepping through memory one column at a time is slow.
  for (let x0 = 0; x0 < n; x0 += BLOCK) {
    const m = Math.min(BLOCK, n - x0)
    for (let y = 0; y < n; y++) for (let k = 0; k < m; k++) { a[k * n + y] = re[y * n + x0 + k]; b[k * n + y] = im[y * n + x0 + k] }
    for (let k = 0; k < m; k++) line(a, b, k * n, 1, n, plan, inverse)
    for (let y = 0; y < n; y++) for (let k = 0; k < m; k++) { re[y * n + x0 + k] = a[k * n + y]; im[y * n + x0 + k] = b[k * n + y] }
  }
}
const BLOCK = 16

interface Plan { swap: Uint32Array, cos: Float64Array, sin: Float64Array }
const plans = new Map<number, Plan>()
function planFor(n: number): Plan {
  let p = plans.get(n)
  if (p) return p
  if (n < 2 || (n & (n - 1))) throw new Error('the side must be a power of two')
  const swap = new Uint32Array(n)
  for (let i = 1; i < n; i++) swap[i] = (swap[i >> 1] >> 1) | (i & 1 ? n >> 1 : 0)
  p = {
    swap, cos: Float64Array.from({ length: n / 2 }, (_, k) => Math.cos((2 * Math.PI * k) / n)),
    sin: Float64Array.from({ length: n / 2 }, (_, k) => Math.sin((2 * Math.PI * k) / n)),
  }
  plans.set(n, p)
  return p
}

function line(re: Float64Array, im: Float64Array, at: number, step: number, n: number, { swap, cos, sin }: Plan, inverse: boolean): void {
  for (let i = 0; i < n; i++) {
    const j = swap[i]
    if (j > i) {
      const p = at + i * step, q = at + j * step, r = re[p], m = im[p]
      re[p] = re[q]; im[p] = im[q]; re[q] = r; im[q] = m
    }
  }
  const sign = inverse ? 1 : -1
  for (let half = 1; half < n; half *= 2) {
    const every = n / (2 * half)
    for (let k = 0; k < half; k++) {
      const c = cos[k * every], s = sign * sin[k * every]
      for (let i = k; i < n; i += 2 * half) {
        const p = at + i, q = p + half
        const r = re[q] * c - im[q] * s, m = re[q] * s + im[q] * c
        re[q] = re[p] - r; im[q] = im[p] - m
        re[p] += r; im[p] += m
      }
    }
  }
}
