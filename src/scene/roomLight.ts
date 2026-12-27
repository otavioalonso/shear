import type { Building } from '../sim/observatory'
import { seedRandom } from '../sim/random'

/**
 * The light of a room, worked out once: how light from its ceiling panels
 * spreads over walls, floor and furniture and back, on a grid of points
 * through the room. The drawing looks it up (render/lit.ts).
 *
 * - `sees`: at each point, what fraction of each of the four panels is in
 *   view: soft shadows of whatever stands between.
 * - `bounce`: irradiance of light that has been reflected at least once, as
 *   the first two bands of its expansion over directions, E(n) = c₀ + c₁·n
 *   (c₀ = ¼∫L dω, c₁ = ½∫L ω dω; Ramamoorthi & Hanrahan 2001), by tracing
 *   rays from each point and passing light on a bounce at a time.
 *
 * All for panels of radiance 1: turned on, off or dimmed, the light scales.
 * Surfaces are matt (Lambert). Windows, the door and the stairwell let light
 * out and none in.
 */
export interface RoomPlan {
  R: number                       // m, radius of the round room
  y0: number                      // floor and ceiling, local y
  y1: number
  pier: number                    // radius of the pier in the middle
  boxes: { c: number[], h: number[], cos: number, sin: number, rgb: number[] }[]
  /** Openings in the wall: azimuth from, to; bottom, top. */
  gaps: number[][]
  /** The opening in the ceiling: inner radius, azimuth from, to. */
  well: number[] | null
  panels: { x: number, z: number, turn: number }[]
  half: [number, number]          // half sizes of a panel, m
  rgb: { floor: number[], wall: number[], ceiling: number[], pier: number[] }
}
export interface RoomLight {
  sees: Uint8Array, seesSize: [number, number, number]        // RGBA, one panel each
  bounce: Float32Array, flow: Float32Array, bounceSize: [number, number, number] // RGBA: c₀; c₁ / c₀ (of its luminance)
}

const TAU = 2 * Math.PI
export const PANEL_HALF: [number, number] = [1.8, 0.6]

/** The room as a list of simple solids, from the building's plan. */
export function roomPlan(b: Building, colors: { floor: number[], wall: number[], ceiling: number[], pier: number[], desk: number[], rack: number[], step: number[] }): RoomPlan | null {
  const room = b.rooms.find(r => r.id === 'control')
  if (!room) return null
  const y0 = room.y0 + 0.1, y1 = room.y1, R = room.r
  const boxes: RoomPlan['boxes'] = []
  const add = (c: number[], h: number[], yaw: number, rgb: number[]) => boxes.push({ c, h, cos: Math.cos(yaw), sin: Math.sin(yaw), rgb })
  for (const x of b.boxes) {
    if (x.c[1] > y1 || x.c[1] + x.h[1] < y0 || Math.hypot(x.c[0], x.c[2]) > R) continue
    add([...x.c], [...x.h], x.yaw ?? 0, x.part === 'desk' ? colors.desk : x.part === 'rack' ? colors.rack : colors.wall)
  }
  for (const s of b.rings) {
    if (s.part !== 'step' || s.y0 > y1) continue
    const a = (s.a0! + s.a1!) / 2, r = (s.r0 + s.r1) / 2
    add([r * Math.sin(a), (s.y0 + s.y1) / 2, r * Math.cos(a)], [(s.a1! - s.a0!) * r / 2, (s.y1 - s.y0) / 2, (s.r1 - s.r0) / 2], a, colors.step)
  }
  const gaps = b.rings.filter(r => r.part === 'glass' && r.y0 < y1).map(r => [r.a0!, r.a1!, r.y0, r.y1])
  // The door: where the lowest course of wall leaves off.
  const course = b.rings.find(r => r.part === 'wall' && r.r0 === R && Math.abs(r.y0 - y0) < 0.01 && r.a1 !== undefined)
  const above = b.rings.filter(r => r.part === 'wall' && r.r0 === R && r.a1 === undefined && r.y0 > y0).map(r => r.y0)
  if (course) gaps.push([course.a1!, course.a0! + TAU, y0, Math.min(...above, y1)])
  const slab = b.rings.find(r => r.part === 'floor' && Math.abs(r.y0 - y1) < 0.01 && r.a1 !== undefined)
  return {
    R, y0, y1, pier: b.rings.find(r => r.part === 'pier')?.r1 ?? 0, boxes, gaps,
    well: slab ? [slab.r0, slab.a1! - TAU, slab.a0!] : null,
    panels: b.fixtures.filter(f => f.kind === 'lamp').slice(0, 4).map(f => ({ x: f.p[0], z: f.p[2], turn: 0 })),
    half: PANEL_HALF, rgb: colors,
  }
}

const inArc = (a: number, from: number, to: number) => { let d = (a - from) % TAU; if (d < 0) d += TAU; return d < to - from }

/** The nearest thing a ray meets. Reused, so that millions of rays allocate nothing. */
interface Hit { t: number, nx: number, ny: number, nz: number, rgb: number[] | null }

function tracer(p: RoomPlan) {
  const { R, y0, y1, pier, boxes } = p
  /** Distance to the first piece of furniture within `max`, or `max`. */
  function solids(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number, hit: Hit | null): number {
    let best = max
    for (const b of boxes) {
      // Into the box's own axes: its z points at azimuth yaw.
      const px = ox - b.c[0], py = oy - b.c[1], pz = oz - b.c[2]
      const lx = b.cos * px - b.sin * pz, lz = b.sin * px + b.cos * pz
      const ex = b.cos * dx - b.sin * dz, ez = b.sin * dx + b.cos * dz
      const ix = 1 / ex, iy = 1 / dy, iz = 1 / ez
      const ax = -Math.abs(ix) * b.h[0] - lx * ix, bx = Math.abs(ix) * b.h[0] - lx * ix
      const ay = -Math.abs(iy) * b.h[1] - py * iy, by = Math.abs(iy) * b.h[1] - py * iy
      const az = -Math.abs(iz) * b.h[2] - lz * iz, bz = Math.abs(iz) * b.h[2] - lz * iz
      const near = Math.max(ax, ay, az), far = Math.min(bx, by, bz)
      if (!(near < far) || near < 1e-4 || near >= best) continue
      best = near
      if (hit) {
        hit.rgb = b.rgb
        if (near === ay) { hit.nx = 0; hit.ny = -Math.sign(dy); hit.nz = 0 }
        else {
          const sx = near === ax ? -Math.sign(ex) : 0, sz = near === ax ? 0 : -Math.sign(ez)
          hit.nx = b.cos * sx + b.sin * sz; hit.ny = 0; hit.nz = -b.sin * sx + b.cos * sz
        }
      }
    }
    if (pier > 0) {
      const a = dx * dx + dz * dz, h = ox * dx + oz * dz, q = h * h - a * (ox * ox + oz * oz - pier * pier)
      if (q > 0 && a > 1e-9) {
        const t = (-h - Math.sqrt(q)) / a
        if (t > 1e-4 && t < best) {
          best = t
          if (hit) { hit.rgb = p.rgb.pier; hit.nx = (ox + dx * t) / pier; hit.ny = 0; hit.nz = (oz + dz * t) / pier }
        }
      }
    }
    return best
  }
  return {
    solids,
    /** What a ray from inside the room meets; rgb null where it leaves by an opening. */
    trace(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, hit: Hit) {
      const a = dx * dx + dz * dz, h = ox * dx + oz * dz
      const wall = a > 1e-9 ? (-h + Math.sqrt(Math.max(0, h * h - a * (ox * ox + oz * oz - R * R)))) / a : Infinity
      const slab = dy > 0 ? (y1 - oy) / dy : dy < 0 ? (y0 - oy) / dy : Infinity
      const t = Math.min(wall, slab)
      const x = ox + dx * t, y = oy + dy * t, z = oz + dz * t, az = Math.atan2(x, z)
      if (wall < slab) {
        hit.nx = -x / R; hit.ny = 0; hit.nz = -z / R
        hit.rgb = p.gaps.some(g => y > g[2] && y < g[3] && inArc(az, g[0], g[1])) ? null : p.rgb.wall
      } else {
        hit.nx = 0; hit.ny = dy > 0 ? -1 : 1; hit.nz = 0
        hit.rgb = dy < 0 ? p.rgb.floor : p.well && Math.hypot(x, z) > p.well[0] && inArc(az, p.well[1], p.well[2]) ? null : p.rgb.ceiling
      }
      hit.t = solids(ox, oy, oz, dx, dy, dz, t, hit)
    },
    /** Inside something solid, or outside the room? */
    blocked(x: number, y: number, z: number): boolean {
      const r = Math.hypot(x, z)
      if (r > R - 0.02 || r < pier + 0.02) return true
      return boxes.some(b => {
        const px = x - b.c[0], pz = z - b.c[2]
        return Math.abs(b.cos * px - b.sin * pz) < b.h[0] + 0.01 && Math.abs(y - b.c[1]) < b.h[1] + 0.01 && Math.abs(b.sin * px + b.cos * pz) < b.h[2] + 0.01
      })
    },
  }
}

/** Points inside solids take the mean of their open neighbours, spreading outwards, so nothing dark bleeds onto surfaces. */
function spread(data: Float32Array, channels: number, [nx, ny, nz]: [number, number, number], open: Uint8Array) {
  const done = open.slice()
  for (let pass = 0; pass < 6; pass++) {
    const now = done.slice()
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const c = (k * ny + j) * nx + i
      if (now[c]) continue
      let w = 0
      const sum = new Float64Array(channels)
      for (let dk = -1; dk <= 1; dk++) for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const a = i + di, b = j + dj, e = k + dk
        if (a < 0 || b < 0 || e < 0 || a >= nx || b >= ny || e >= nz) continue
        const q = (e * ny + b) * nx + a
        if (!now[q]) continue
        w++
        for (let m = 0; m < channels; m++) sum[m] += data[q * channels + m]
      }
      if (!w) continue
      for (let m = 0; m < channels; m++) data[c * channels + m] = sum[m] / w
      done[c] = 1
    }
  }
}

export interface RoomLightOptions { sees: [number, number, number], bounce: [number, number, number], rays: number, bounces: number, samples: number }
const DEFAULTS: RoomLightOptions = { sees: [64, 14, 64], bounce: [28, 8, 28], rays: 128, bounces: 5, samples: 12 }

export function bakeRoom(p: RoomPlan, options: Partial<RoomLightOptions> = {}): RoomLight {
  const o = { ...DEFAULTS, ...options }
  const { R, y0, y1, panels, half } = p, { solids, trace, blocked } = tracer(p)
  const rng = seedRandom('room-light'), top = y1 - 0.02
  const grid = (i: number, n: number, lo: number, hi: number) => lo + ((i + 0.5) / n) * (hi - lo)

  // --- What each point sees of the panels ---
  const [nx, ny, nz] = o.sees, sees = new Float32Array(nx * ny * nz * 4), open = new Uint8Array(nx * ny * nz)
  const spots = panels.map(q => Array.from({ length: o.samples }, (_, s) => {
    // Stratified over the panel, 4 across.
    const u = ((s % 4) + rng()) / 4 * 2 - 1, v = (Math.floor(s / 4) + rng()) / Math.ceil(o.samples / 4) * 2 - 1
    const c = Math.cos(q.turn), w = Math.sin(q.turn), a = u * half[0], b = v * half[1]
    return [q.x + c * a + w * b, q.z - w * a + c * b]
  }))
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = grid(i, nx, -R, R), y = grid(j, ny, y0, y1), z = grid(k, nz, -R, R), c = (k * ny + j) * nx + i
    if (blocked(x, y, z)) continue
    open[c] = 1
    spots.forEach((list, m) => {
      let clear = 0
      for (const [sx, sz] of list) {
        const dx = sx - x, dy = top - y, dz = sz - z, d = Math.sqrt(dx * dx + dy * dy + dz * dz)
        if (solids(x, y, z, dx / d, dy / d, dz / d, d, null) >= d) clear++
      }
      sees[4 * c + m] = clear / list.length
    })
  }
  spread(sees, 4, o.sees, open)

  /** Direct irradiance at a point facing n, panels at radiance 1. */
  const direct = (x: number, y: number, z: number, ax: number, ay: number, az: number) => {
    const i = Math.max(0, Math.min(nx - 1, Math.floor((0.5 + x / (2 * R)) * nx))), k = Math.max(0, Math.min(nz - 1, Math.floor((0.5 + z / (2 * R)) * nz)))
    const j = Math.max(0, Math.min(ny - 1, Math.floor(((y - y0) / (y1 - y0)) * ny))), c = (k * ny + j) * nx + i
    let e = 0
    panels.forEach((q, m) => { e += sees[4 * c + m] * panelLight(q.x - x, top - y, q.z - z, ax, ay, az, half) })
    return e
  }

  // --- Light on its way round the room ---
  const [mx, my, mz] = o.bounce, n = mx * my * mz
  const probes: { c: number, hits: Float32Array, colors: (number[] | null)[], dirs: Float32Array }[] = []
  const free = new Uint8Array(n)
  const hit: Hit = { t: 0, nx: 0, ny: 0, nz: 0, rgb: null }
  for (let k = 0; k < mz; k++) for (let j = 0; j < my; j++) for (let i = 0; i < mx; i++) {
    const x = grid(i, mx, -R, R), y = grid(j, my, y0, y1), z = grid(k, mz, -R, R)
    if (blocked(x, y, z)) continue
    const c = (k * my + j) * mx + i
    free[c] = 1
    const hits = new Float32Array(o.rays * 7), dirs = new Float32Array(o.rays * 3), colors: (number[] | null)[] = []
    const turn = rng() * TAU
    for (let r = 0; r < o.rays; r++) {
      // Even over the sphere: a spiral, turned at random from point to point.
      const dy = 1 - (2 * r + 1) / o.rays, s = Math.sqrt(1 - dy * dy), a = r * 2.399963 + turn, dx = s * Math.cos(a), dz = s * Math.sin(a)
      trace(x, y, z, dx, dy, dz, hit)
      const t = hit.t - 0.02, px = x + dx * t, py = y + dy * t, pz = z + dz * t
      dirs.set([dx, dy, dz], 3 * r)
      hits.set([px, py, pz, hit.nx, hit.ny, hit.nz, hit.rgb ? direct(px, py, pz, hit.nx, hit.ny, hit.nz) : 0], 7 * r)
      colors.push(hit.rgb)
    }
    probes.push({ c, hits, colors, dirs })
  }
  // c₀ (R, G, B), c₁ (x, y, z) of the luminance.
  let field = new Float32Array(6 * n)
  const at = (f: Float32Array, x: number, y: number, z: number, ax: number, ay: number, az: number, out: number[]) => {
    const u = Math.max(0, Math.min(mx - 1.001, (0.5 + x / (2 * R)) * mx - 0.5)), v = Math.max(0, Math.min(my - 1.001, ((y - y0) / (y1 - y0)) * my - 0.5)), w = Math.max(0, Math.min(mz - 1.001, (0.5 + z / (2 * R)) * mz - 0.5))
    const i = Math.floor(u), j = Math.floor(v), k = Math.floor(w), fu = u - i, fv = v - j, fw = w - k, s = [0, 0, 0, 0, 0, 0]
    for (let q = 0; q < 8; q++) {
      const g = (q & 1 ? fu : 1 - fu) * (q & 2 ? fv : 1 - fv) * (q & 4 ? fw : 1 - fw), c = 6 * (((k + (q >> 2)) * my + j + ((q >> 1) & 1)) * mx + i + (q & 1))
      for (let m = 0; m < 6; m++) s[m] += g * f[c + m]
    }
    const lum = 0.2126 * s[0] + 0.7152 * s[1] + 0.0722 * s[2], tilt = lum > 0 ? Math.max(0, 1 + (s[3] * ax + s[4] * ay + s[5] * az) / lum) : 0
    out[0] = s[0] * tilt; out[1] = s[1] * tilt; out[2] = s[2] * tilt
  }
  const e = [0, 0, 0]
  for (let b = 0; b < o.bounces; b++) {
    const next = new Float32Array(6 * n)
    for (const { c, hits, colors, dirs } of probes) {
      const w = (4 * Math.PI) / o.rays
      for (let r = 0; r < o.rays; r++) {
        const rgb = colors[r]
        if (!rgb) continue
        const h = 7 * r
        at(field, hits[h], hits[h + 1], hits[h + 2], hits[h + 3], hits[h + 4], hits[h + 5], e)
        let lum = 0
        for (let m = 0; m < 3; m++) {
          const L = (rgb[m] / Math.PI) * (hits[h + 6] + e[m])
          next[6 * c + m] += 0.25 * L * w
          lum += [0.2126, 0.7152, 0.0722][m] * L
        }
        for (let m = 0; m < 3; m++) next[6 * c + 3 + m] += 0.5 * lum * dirs[3 * r + m] * w
      }
    }
    spread(next, 6, o.bounce, free)
    field = next
  }
  const bounce = new Float32Array(4 * n), flow = new Float32Array(4 * n)
  for (let c = 0; c < n; c++) {
    const lum = 0.2126 * field[6 * c] + 0.7152 * field[6 * c + 1] + 0.0722 * field[6 * c + 2]
    for (let m = 0; m < 3; m++) { bounce[4 * c + m] = field[6 * c + m]; flow[4 * c + m] = lum > 0 ? field[6 * c + 3 + m] / lum : 0 }
  }
  return { sees: Uint8Array.from(sees, v => Math.round(255 * v)), seesSize: o.sees, bounce, flow, bounceSize: o.bounce }
}

/** Irradiance from an unobstructed panel facing down, radiance 1, whose centre is (x, y, z) away, on a face turned to (ax, ay, az): L A cos cos / (d² + A/4), as in render/lit.ts. */
export function panelLight(x: number, y: number, z: number, ax: number, ay: number, az: number, half: [number, number]): number {
  const d2 = Math.max(0.2, x * x + y * y + z * z), i = 1 / Math.sqrt(d2)
  return (4 * half[0] * half[1] * Math.max(0, y * i) * Math.max(0, (x * ax + y * ay + z * az) * i)) / (d2 + half[0] * half[1])
}
