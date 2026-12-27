import { seedRandom } from '../sim/random'

/**
 * The ground closer than the mesh shows it: four square patches of surface,
 * made here once at the start from the same statistics as the rest of the
 * terrain, that repeat seamlessly and are laid over it at their true size.
 * Each texel holds the slope both ways, how open it is to the sky, its
 * albedo relative to the mean, and, in a map of its own, its height:
 *
 * 0 soil    2.56 m across, 2.5 mm a texel: fine regolith, its clods and
 *           grit, pits of small impacts.
 * 1 ground  25.6 m: craterlets, cobbles and swales from decimetres up.
 * 2 rock    20 m: bedrock ice, split along joints and beds into blocks.
 * 3 ice     40 m: wind- and Sun-pitted volatile ice, smooth and cracked
 *           into plates.
 *
 * Roughness: soil, ground and the mesh under them (4° at decimetres) add up
 * to r.m.s. slopes along a line of 17° at 2.5 mm, 13° at 1 cm and 7° at
 * 10 cm. The Moon's regolith has 15–20° at centimetres, falling slowly with
 * scale (Helfenstein & Shepard 1999), so this is smoother than the Moon from
 * a centimetre up: a choice of looks, since rougher ground turns blotchy in
 * a low Sun. Stones and pits have cumulative counts N(>D) ∝ D⁻² or so.
 */
export const LAYERS = [2.56, 25.6, 20, 40] // m across
/**
 * The relief map: heights that stand out from their surroundings by less than RELIEF, m, up or down, for looking past
 * stones and into cracks (regolith.ts). Undulations wider than RELIEF_SPAN, m, are left out: the slopes show those.
 */
export const RELIEF = [0.03, 0.12, 0.3, 0.15]
const RELIEF_SPAN = [0.3, 1.2, 2.5, 4]
/** Slopes are stored as s / SLOPE_RANGE from −1 to 1. */
export const SLOPE_RANGE = 1.6

type Field = Float32Array
/** Angle of repose of dry angular grit, rad: 35° (lunar soil 31–35°: Carrier et al. 1991). It does not depend on gravity to speak of. */
const REPOSE = (35 * Math.PI) / 180

/** Periodic gradient noise: `cells` lattice cells across the patch. */
function addNoise(h: Field, n: number, cells: number, amplitude: number, seed: string, shape: (v: number) => number = v => v) {
  const rng = seedRandom(seed), gx = new Float32Array(cells * cells), gy = new Float32Array(cells * cells)
  for (let i = 0; i < cells * cells; i++) { const a = 2 * Math.PI * rng(); gx[i] = Math.cos(a); gy[i] = Math.sin(a) }
  const k = cells / n
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)
  for (let j = 0; j < n; j++) {
    const y = (j + 0.5) * k, y0 = Math.floor(y), fy = y - y0, v = fade(fy), r0 = (y0 % cells) * cells, r1 = ((y0 + 1) % cells) * cells
    for (let i = 0; i < n; i++) {
      const x = (i + 0.5) * k, x0 = Math.floor(x), fx = x - x0, u = fade(fx), c0 = x0 % cells, c1 = (x0 + 1) % cells
      const a = gx[r0 + c0] * fx + gy[r0 + c0] * fy, b = gx[r0 + c1] * (fx - 1) + gy[r0 + c1] * fy
      const c = gx[r1 + c0] * fx + gy[r1 + c0] * (fy - 1), d = gx[r1 + c1] * (fx - 1) + gy[r1 + c1] * (fy - 1)
      const p = a + u * (b - a), q = c + u * (d - c)
      h[j * n + i] += amplitude * shape(1.5 * (p + v * (q - p)))
    }
  }
}
function fbm(h: Field, n: number, cells: number, octaves: number, amplitude: number, gain: number, seed: string, shape?: (v: number) => number) {
  for (let o = 0; o < octaves && cells * 2 ** o <= n / 2; o++) addNoise(h, n, cells * 2 ** o, amplitude * gain ** o, `${seed}${o}`, shape)
}

/** Visits the texels within `reach` of a point, wrapping round the edges: (index, distance², dx, dy) in texels. */
function around(n: number, cx: number, cy: number, reach: number, fn: (k: number, d2: number, dx: number, dy: number) => void) {
  const r = Math.ceil(reach)
  const x0 = Math.floor(cx), y0 = Math.floor(cy)
  for (let j = -r; j <= r; j++) {
    const dy = y0 + j + 0.5 - cy, row = ((y0 + j) % n + n) % n * n
    for (let i = -r; i <= r; i++) {
      const dx = x0 + i + 0.5 - cx, d2 = dx * dx + dy * dy
      if (d2 <= reach * reach) fn(row + ((x0 + i) % n + n) % n, d2, dx, dy)
    }
  }
}

/** Diameters from N(>D) ∝ D^−b between two sizes, largest first so the small lie on the large. */
function sizes(count: number, lo: number, hi: number, b: number, rng: () => number): number[] {
  const p = lo ** -b, q = hi ** -b
  return Array.from({ length: count }, () => (p - rng() * (p - q)) ** (-1 / b)).sort((x, y) => y - x)
}

/** Impact pits: a parabolic bowl, a rim, a thin apron; worn ones shallower. */
function pits(h: Field, n: number, size: number, count: number, lo: number, hi: number, rng: () => number) {
  const m = size / n
  for (const D of sizes(count, lo, hi, 2, rng)) {
    const R = D / 2 / m, cx = rng() * n, cy = rng() * n, wear = 0.25 + 0.75 * rng() ** 1.5
    around(n, cx, cy, 2 * R, (k, d2) => {
      const r = Math.sqrt(d2) / R
      const f = r < 1 ? 0.24 * r * r - 0.2 : 0.04 * (r ** -3 - 0.125) / 0.875
      // Rounded at the rim.
      const w = Math.min(1, Math.abs(r - 1) / 0.15)
      h[k] += D * wear * (f * w + (1 - w) * 0.028)
    })
  }
}

/** Stones and clods: lumpy caps, half buried; `tint` (by index) records which texels are stone. */
function stones(h: Field, tint: Field, n: number, size: number, count: number, lo: number, hi: number, b: number, rng: () => number) {
  const m = size / n
  for (const D of sizes(count, lo, hi, b, rng)) {
    const R = D / 2 / m, cx = rng() * n, cy = rng() * n
    const a = rng() * Math.PI, c = Math.cos(a), s = Math.sin(a), e = 0.65 + 0.35 * rng(), tall = 0.45 + 0.5 * rng()
    // Broken faces: the stone is the common part of a cap and a few slanted planes.
    const faces = Array.from({ length: 5 }, () => { const t = rng() * 2 * Math.PI, g = 0.4 + 1.2 * rng(); return [Math.cos(t) * g, Math.sin(t) * g, 0.35 + 0.5 * rng()] })
    const shade = 0.8 + 0.5 * rng(), base = h[(Math.floor(cy) % n) * n + (Math.floor(cx) % n)]
    around(n, cx, cy, R, (k, _d2, dx, dy) => {
      const x = (c * dx + s * dy) / R, y = (-s * dx + c * dy) / (R * e), r2 = x * x + y * y
      if (r2 >= 1) return
      let z = Math.sqrt(1 - r2) * tall
      for (const [fx, fy, f0] of faces) z = Math.min(z, f0 - fx * x * 0.6 - fy * y * 0.6 + 0.25)
      const top = base + (z - 0.12) * D * 0.6
      if (top > h[k]) { h[k] = top; tint[k] = shade }
    })
  }
}

/** Joints: the distance to the edge between the two nearest of scattered points, in cells of a wrapped lattice. */
function joints(n: number, cells: number, seed: string, stretch: [number, number] = [1, 1], wander = 0.3): { edge: Field, id: Float32Array } {
  const rng = seedRandom(seed), px = new Float32Array(cells * cells), py = new Float32Array(cells * cells), value = new Float32Array(cells * cells)
  for (let i = 0; i < cells * cells; i++) { px[i] = 0.1 + 0.8 * rng(); py[i] = 0.1 + 0.8 * rng(); value[i] = rng() }
  const edge = new Float32Array(n * n), id = new Float32Array(n * n), k = cells / n
  // Cracks do not run straight: the lattice is bent by noise, coarse and fine.
  const wx = new Float32Array(n * n), wy = new Float32Array(n * n)
  fbm(wx, n, cells * 2, 4, wander, 0.55, `${seed}x`)
  fbm(wy, n, cells * 2, 4, wander, 0.55, `${seed}y`)
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = (i + 0.5) * k + wx[j * n + i], y = (j + 0.5) * k + wy[j * n + i], cx = Math.floor(x), cy = Math.floor(y)
      let d1 = 9, d2 = 9, best = 0
      for (let b = -1; b <= 1; b++) {
        for (let a = -1; a <= 1; a++) {
          const c = ((cy + b + cells) % cells) * cells + ((cx + a + cells) % cells)
          const dx = (cx + a + px[c] - x) * stretch[0], dy = (cy + b + py[c] - y) * stretch[1], d = Math.sqrt(dx * dx + dy * dy)
          if (d < d1) { d2 = d1; d1 = d; best = c } else if (d < d2) d2 = d
        }
      }
      edge[j * n + i] = d2 - d1
      id[j * n + i] = value[best]
    }
  }
  return { edge, id }
}

/** One box blur both ways, wrapped: `r` texels each way. */
function blurred(h: Field, n: number, r: number): Field {
  const t = new Float32Array(n * n), out = new Float32Array(n * n), w = 1 / (2 * r + 1)
  for (let j = 0; j < n; j++) {
    let s = 0
    for (let i = -r; i <= r; i++) s += h[j * n + ((i + n) % n)]
    for (let i = 0; i < n; i++) { t[j * n + i] = s * w; s += h[j * n + ((i + r + 1) % n)] - h[j * n + ((i - r + n) % n)] }
  }
  for (let i = 0; i < n; i++) {
    let s = 0
    for (let j = -r; j <= r; j++) s += t[((j + n) % n) * n + i]
    for (let j = 0; j < n; j++) { out[j * n + i] = s * w; s += t[((j + r + 1) % n) * n + i] - t[((j - r + n) % n) * n + i] }
  }
  return out
}

/**
 * Weathering: loose material steeper than its angle of repose slides until
 * it no longer is (Musgrave et al. 1989, thermal weathering). Each round
 * every cell hands its lower neighbours a share of what is too much. What
 * lies loose is `loose` m deep over the solid ground `h`, and only that
 * moves; without it the ground itself is loose. `h` becomes the new surface.
 */
export function settle(h: Field, n: number, size: number, repose: number, rounds: number, loose?: Field) {
  const m = size / n, most = Math.tan(repose) * m, d = new Float32Array(n * n)
  if (loose) for (let i = 0; i < n * n; i++) h[i] += loose[i]
  for (let q = 0; q < rounds; q++) {
    d.fill(0)
    for (let j = 0; j < n; j++) {
      const up = ((j + 1) % n) * n
      for (let i = 0; i < n; i++) {
        const k = j * n + i, r = (i + 1) % n
        // Each pair of neighbours once: to the right, up, and the two diagonals, √2 as far.
        for (let s = 0; s < 4; s++) {
          const o = s === 0 ? j * n + r : s === 1 ? up + i : s === 2 ? up + r : up + ((i - 1 + n) % n)
          const drop = h[k] - h[o], over = Math.abs(drop) - (s < 2 ? most : most * Math.SQRT2)
          if (over <= 0) continue
          const from = drop > 0 ? k : o, give = Math.min(0.1 * over, loose ? 0.12 * loose[from] : Infinity)
          d[from] -= give
          d[from === k ? o : k] += give
        }
      }
    }
    for (let i = 0; i < n * n; i++) { h[i] += d[i]; if (loose) loose[i] = Math.max(0, loose[i] + d[i]) }
  }
}

/** The relief map of a patch: its height over the mean of its surroundings. */
function reliefMap(h: Field, n: number, layer: number): Uint8Array {
  const r = Math.max(1, Math.round((0.25 * RELIEF_SPAN[layer] * n) / LAYERS[layer])), wide = blurred(blurred(h, n, r), n, r)
  return Uint8Array.from(h, (v, i) => Math.max(0, Math.min(255, Math.round(127.5 + (127.5 * (v - wide[i])) / RELIEF[layer]))))
}

/** Pack a patch: slopes by central differences, openness from how far a point lies below its surroundings at three scales, albedo. */
function pack(out: Uint8Array, at: number, h: Field, albedo: Field, n: number, size: number) {
  const m = size / n, near = [2, 6, 18].map(r => ({ r, h: blurred(blurred(h, n, r), n, r) }))
  for (let j = 0; j < n; j++) {
    const up = ((j + 1) % n) * n, dn = ((j - 1 + n) % n) * n
    for (let i = 0; i < n; i++) {
      const k = j * n + i
      const sx = (h[j * n + ((i + 1) % n)] - h[j * n + ((i - 1 + n) % n)]) / (2 * m), sy = (h[up + i] - h[dn + i]) / (2 * m)
      let open = 1
      // A hollow of depth d and half width w hides about (d/w)² / (1 + (d/w)²) of the sky from its floor.
      for (const b of near) { const d = Math.max(0, b.h[k] - h[k]) / (b.r * m); open *= 1 / (1 + 1.6 * d * d) }
      const enc = (s: number) => Math.max(0, Math.min(255, Math.round(127.5 + (127.5 * s) / SLOPE_RANGE)))
      const o = at + 4 * k
      out[o] = enc(sx); out[o + 1] = enc(sy); out[o + 2] = Math.round(255 * open)
      out[o + 3] = Math.max(0, Math.min(255, Math.round(127.5 * albedo[k])))
    }
  }
}

/** One layer, `n` × `n` texels: `surface` (slope x, slope y, openness, albedo / 2) and `relief` (one byte each). */
export function buildGroundTexture(n: number, layer: number): { surface: Uint8Array, relief: Uint8Array } {
  const px = n * n, surface = new Uint8Array(4 * px)
  let relief: Uint8Array = new Uint8Array(0)
  const put = (_: number, h: Field, a: Field) => { pack(surface, 0, h, a, n, LAYERS[layer]); relief = reliefMap(h, n, layer) }
  const wanted = (l: number) => layer === l

  if (wanted(0)) {
    const h = new Float32Array(px), tint = new Float32Array(px), a = new Float32Array(px), rng = seedRandom('ground:soil')
    fbm(h, n, 4, 8, 0.034, 0.53, 'soil:')
    pits(h, n, 2.56, 260, 0.02, 0.4, rng)
    settle(h, n, 2.56, REPOSE, 40)
    stones(h, tint, n, 2.56, 5200, 0.007, 0.07, 2.2, rng)
    fbm(a, n, 8, 6, 0.1, 0.75, 'soil:albedo')
    for (let i = 0; i < px; i++) a[i] = tint[i] ? tint[i] * (1 + 0.5 * a[i]) : 0.97 + a[i]
    put(0, h, a)
  }
  if (wanted(1)) {
    const h = new Float32Array(px), tint = new Float32Array(px), a = new Float32Array(px), rng = seedRandom('ground:ground')
    fbm(h, n, 7, 7, 0.12, 0.5, 'ground:')
    pits(h, n, 25.6, 500, 0.15, 3, rng)
    settle(h, n, 25.6, REPOSE, 40)
    stones(h, tint, n, 25.6, 2600, 0.06, 0.45, 2.4, rng)
    fbm(a, n, 5, 7, 0.13, 0.7, 'ground:albedo')
    for (let i = 0; i < px; i++) a[i] = tint[i] ? tint[i] : 1 + a[i]
    put(1, h, a)
  }
  if (wanted(2)) {
    const h = new Float32Array(px), a = new Float32Array(px)
    fbm(h, n, 3, 9, 1.1, 0.53, 'rock:', v => 0.5 - Math.abs(v))
    // Blocks between joints at three sizes, each a little higher or lower than its neighbours; some joints weathered open.
    for (const [cells, drop, gap, stretch] of [[4, 0.7, 0.35, [1, 1.8]], [11, 0.3, 0.16, [1.7, 1]], [31, 0.09, 0.05, [1, 1.4]]] as [number, number, number, [number, number]][]) {
      const { edge, id } = joints(n, cells, `rock:${cells}`, stretch)
      for (let i = 0; i < px; i++) {
        const t = Math.min(1, edge[i] / 0.16), open = Math.max(0, Math.sin(id[i] * 40)) // which joints have opened
        h[i] += drop * (id[i] - 0.5) * t * t * (3 - 2 * t) - gap * open * (1 - t) ** 3
        a[i] += 0.14 * (id[i] - 0.5) * t - 0.12 * open * (1 - t) ** 2
      }
    }
    const soft = blurred(h, n, 1)
    // Grit that crumbled off it, a hand deep on the whole, has slid from the steep faces into the joints and corners, where it lies
    // darker than the ice, as the soil is.
    const grit = new Float32Array(px).fill(0.06)
    settle(soft, n, 20, REPOSE, 90, grit)
    // Its last ripples, a texel wide, are the grid's, not the grit's.
    const even = blurred(blurred(grit, n, 1), n, 1)
    for (let i = 0; i < px; i++) soft[i] += even[i] - grit[i]
    grit.set(even)
    fbm(a, n, 6, 7, 0.1, 0.75, 'rock:albedo')
    for (let i = 0; i < px; i++) a[i] = (1 + a[i]) * (1 - 0.35 * Math.min(1, Math.max(0, (grit[i] - 0.05) / 0.08)))
    put(2, soft, a)
  }
  if (wanted(3)) {
    const h = new Float32Array(px), a = new Float32Array(px)
    fbm(h, n, 4, 5, 0.25, 0.45, 'ice:')
    // Sublimation pits: shallow scallops side by side, sharp ridges between (as on Pluto's Sputnik Planitia).
    for (const [cells, depth] of [[11, 0.3], [29, 0.1]]) {
      const { edge } = joints(n, cells, `ice:${cells}`, [1, 1], 0.45)
      for (let i = 0; i < px; i++) h[i] -= depth * Math.min(1, edge[i] / 0.7) ** 0.7
    }
    const { edge } = joints(n, 3, 'ice:plates', [1, 1], 0.35)
    for (let i = 0; i < px; i++) { const t = Math.min(1, edge[i] / 0.03); h[i] -= 0.12 * (1 - t) ** 2; a[i] = 1 - 0.2 * (1 - t) }
    fbm(a, n, 6, 6, 0.05, 0.7, 'ice:albedo')
    put(3, blurred(h, n, 1), a)
  }
  return { surface, relief }
}
