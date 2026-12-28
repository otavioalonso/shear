import { Vector3 } from 'three'
import type { Box, Building, Dome, Ring } from './observatory'

/**
 * Contact of a sphere (a player) with the solids of a building, all in the
 * building's local frame. Each function finds the point of the solid
 * nearest the sphere's centre `p`; if it is nearer than the radius `r` they
 * overlap, and it returns how deep, with the way out in `n`. A centre
 * inside the solid is pushed out through the nearest face.
 */

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x))

export function sphereBox(p: Vector3, box: Box, r: number, n: Vector3): number | null {
  const { c, h, yaw } = box
  let dx = p.x - c[0], dz = p.z - c[2]
  const dy = p.y - c[1]
  // Into the box's own axes: its z points at azimuth `yaw`.
  const s = yaw ? Math.sin(yaw) : 0, k = yaw ? Math.cos(yaw) : 1
  if (yaw) [dx, dz] = [dx * k - dz * s, dx * s + dz * k]
  const ox = dx - clamp(dx, -h[0], h[0]), oy = dy - clamp(dy, -h[1], h[1]), oz = dz - clamp(dz, -h[2], h[2])
  const d2 = ox * ox + oy * oy + oz * oz
  if (d2 >= r * r) return null
  let depth: number
  if (d2 > 1e-12) {
    const d = Math.sqrt(d2)
    n.set(ox / d, oy / d, oz / d)
    depth = r - d
  } else {
    const px = h[0] - Math.abs(dx), py = h[1] - Math.abs(dy), pz = h[2] - Math.abs(dz)
    if (py <= px && py <= pz) { n.set(0, Math.sign(dy) || 1, 0); depth = py + r }
    else if (px <= pz) { n.set(Math.sign(dx) || 1, 0, 0); depth = px + r }
    else { n.set(0, 0, Math.sign(dz) || 1); depth = pz + r }
  }
  if (yaw) n.set(n.x * k + n.z * s, n.y, -n.x * s + n.z * k)
  return depth
}

const TAU = 2 * Math.PI

export function sphereRing(p: Vector3, g: Ring, r: number, n: Vector3): number | null {
  if (p.y >= g.y1 + r || p.y <= g.y0 - r) return null
  const h = Math.hypot(p.x, p.z)
  if (h >= g.r1 + r || h <= g.r0 - r) return null
  const oy = p.y - clamp(p.y, g.y0, g.y1)
  let a = Math.atan2(p.x, p.z)
  if (g.a0 !== undefined && g.a1 !== undefined) {
    const into = (((a - g.a0) % TAU) + TAU) % TAU
    const span = g.a1 - g.a0
    if (into > span) {
      // Beside the arc: the nearest point is on the flat end nearer in angle.
      a = into - span < TAU - into ? g.a1 : g.a0
      const s = Math.sin(a), c = Math.cos(a)
      const along = p.x * s + p.z * c, across = p.x * c - p.z * s
      const oh = along - clamp(along, g.r0, g.r1)
      const d2 = oh * oh + oy * oy + across * across
      if (d2 >= r * r) return null
      const d = Math.sqrt(d2) || 1e-9
      n.set((oh * s + across * c) / d, oy / d, (oh * c - across * s) / d)
      return r - d
    }
  }
  // Level with the arc: the nearest point is at the same azimuth.
  const s = Math.sin(a), c = Math.cos(a)
  const oh = h - clamp(h, g.r0, g.r1)
  const d2 = oh * oh + oy * oy
  if (d2 >= r * r) return null
  if (d2 > 1e-12) {
    const d = Math.sqrt(d2)
    n.set((oh / d) * s, oy / d, (oh / d) * c)
    return r - d
  }
  const up = g.y1 - p.y, down = p.y - g.y0, out = g.r1 - h, inn = g.r0 > 0 ? h - g.r0 : Infinity
  const m = Math.min(up, down, out, inn)
  if (m === up) n.set(0, 1, 0)
  else if (m === down) n.set(0, -1, 0)
  else if (m === out) n.set(s, 0, c)
  else n.set(-s, 0, -c)
  return m + r
}

const _q = new Vector3(), _best = new Vector3(), _d = new Vector3()

/** `slit`: the azimuth the dome's slit faces now. */
export function sphereDome(p: Vector3, g: Dome, slit: number, r: number, n: Vector3): number | null {
  // About the dome's centre, turned so the slit faces +z.
  const s = Math.sin(slit), c = Math.cos(slit)
  const x = p.x * c - p.z * s, y = p.y - g.y, z = p.x * s + p.z * c
  const rho = Math.hypot(x, y, z)
  if (rho >= g.r1 + r || rho <= g.r0 - r || y <= -r) return null
  // The nearest point of the whole shell: along the radius (or on its rim, from below).
  const yy = Math.max(0, y), flat = Math.hypot(x, yy, z) || 1e-9
  const R = clamp(rho, g.r0, g.r1)
  _q.set((x / flat) * R, (yy / flat) * R, (z / flat) * R)
  if (Math.abs(_q.x) < g.slit && _q.z > -g.back && _q.y > g.sill) {
    // That is in the slit: the nearest point is on one of its edges.
    let bestD = Infinity
    const edge = (ex: number, ey: number, ez: number) => {
      const d = (ex - x) ** 2 + (ey - y) ** 2 + (ez - z) ** 2
      if (d < bestD) { bestD = d; _best.set(ex, ey, ez) }
    }
    const k = Math.sqrt(Math.max(0, R * R - g.slit ** 2)) / (Math.hypot(_q.y, _q.z) || 1e-9)
    edge((Math.sign(x) || 1) * g.slit, _q.y * k, _q.z * k)
    edge(_q.x, Math.sqrt(Math.max(0, R * R - _q.x ** 2 - g.back ** 2)), -g.back)
    edge(_q.x, g.sill, Math.sqrt(Math.max(0, R * R - _q.x ** 2 - g.sill ** 2)))
    _q.copy(_best)
  }
  _d.set(x, y, z).sub(_q)
  let d = _d.length()
  if (d >= r) return null
  if (d > 1e-6) _d.divideScalar(d)
  else {
    // Inside the shell itself: out through the nearer face.
    const outward = g.r1 - rho < rho - g.r0
    _d.set(x, y, z).multiplyScalar((outward ? 1 : -1) / rho)
    d = -(outward ? g.r1 - rho : rho - g.r0)
  }
  n.set(_d.x * c + _d.z * s, _d.y, -_d.x * s + _d.z * c)
  return r - d
}

/** Call `hit` for each solid of the building the sphere at `p` overlaps (`p` may move between calls). */
export function eachContact(
  b: Building, slit: () => number, p: Vector3, r: number, n: Vector3, hit: (depth: number) => boolean | void,
): void {
  for (const box of b.boxes) {
    const d = sphereBox(p, box, r, n)
    if (d !== null && hit(d)) return
  }
  for (const g of b.rings) {
    const d = sphereRing(p, g, r, n)
    if (d !== null && hit(d)) return
  }
  if (b.dome && p.y > b.dome.y - r && Math.abs(Math.hypot(p.x, p.y - b.dome.y, p.z) - b.dome.r0) < r + 1) {
    const d = sphereDome(p, b.dome, slit(), r, n)
    if (d !== null) hit(d)
  }
}
