import * as THREE from 'three'
import type { Dome, Ring } from '../sim/observatory'

/** Geometry for round buildings: arcs of wall and floor, and a dome with a slit. */

/** Collects quads into a geometry, by material group. */
class Quads {
  private pos: number[] = []
  private nor: number[] = []
  private uv: number[] = []
  private groups: number[][] = []
  /** Corners in order round the face, with their normals; drawn from the side the normals point to. */
  add(group: number, p: THREE.Vector3[], n: THREE.Vector3[], uv: [number, number][]) {
    const base = this.pos.length / 3
    for (let i = 0; i < 4; i++) {
      this.pos.push(p[i].x, p[i].y, p[i].z)
      this.nor.push(n[i].x, n[i].y, n[i].z)
      this.uv.push(...uv[i])
    }
    const face = p[1].clone().sub(p[0]).cross(p[2].clone().sub(p[0]))
    if (face.lengthSq() < 1e-14) face.copy(p[2]).sub(p[0]).cross(p[3].clone().sub(p[0]))
    const ok = face.dot(n[0].clone().add(n[2])) >= 0
    const [a, b, c, d] = [base, base + 1, base + 2, base + 3]
    ;(this.groups[group] ??= []).push(...(ok ? [a, b, c, a, c, d] : [a, c, b, a, d, c]))
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2))
    const index: number[] = []
    this.groups.forEach((tris, k) => { g.addGroup(index.length, tris.length, k); for (const t of tris) index.push(t) })
    g.setIndex(index)
    return g
  }
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)

/** Faces of a ring by material group: outside, inside (and the ends), top, underside. */
export const RING_FACE = { outer: 0, inner: 1, top: 2, bottom: 3 }

export function ringGeometry(r: Ring): THREE.BufferGeometry {
  const q = new Quads()
  const a0 = r.a0 ?? 0, span = r.a1 !== undefined ? r.a1 - a0 : 2 * Math.PI
  // Cut at the same azimuths whatever the arc (every 3°, and its own ends), so neighbours meet without gaps.
  const step = (3 * Math.PI) / 180, cuts = [a0]
  for (let k = Math.floor(a0 / step + 1e-6) + 1; k * step < a0 + span - 1e-6; k++) cuts.push(k * step)
  cuts.push(a0 + span)
  const up = V(0, 1, 0), down = V(0, -1, 0)
  const at = (h: number, a: number, y: number) => V(h * Math.sin(a), y, h * Math.cos(a))
  for (let i = 0; i + 1 < cuts.length; i++) {
    const a = cuts[i], b = cuts[i + 1]
    const na = at(1, a, 0), nb = at(1, b, 0)
    const wall = (group: number, h: number, sign: number) => q.add(group,
      [at(h, a, r.y0), at(h, b, r.y0), at(h, b, r.y1), at(h, a, r.y1)],
      [na, nb, nb, na].map(v => v.clone().multiplyScalar(sign)),
      [[h * a, r.y0], [h * b, r.y0], [h * b, r.y1], [h * a, r.y1]])
    wall(RING_FACE.outer, r.r1, 1)
    if (r.r0 > 0) wall(RING_FACE.inner, r.r0, -1)
    const flat = (group: number, y: number, v: THREE.Vector3) => {
      const p = [at(r.r0, a, y), at(r.r0, b, y), at(r.r1, b, y), at(r.r1, a, y)]
      q.add(group, p, [v, v, v, v], p.map(c => [c.x, c.z]))
    }
    flat(RING_FACE.top, r.y1, up)
    flat(RING_FACE.bottom, r.y0, down)
  }
  if (r.a1 !== undefined) {
    for (const [a, sign] of [[a0, -1], [r.a1, 1]]) {
      const m = V(Math.cos(a) * sign, 0, -Math.sin(a) * sign)
      q.add(RING_FACE.inner, [at(r.r0, a, r.y0), at(r.r1, a, r.y0), at(r.r1, a, r.y1), at(r.r0, a, r.y1)], [m, m, m, m],
        [[r.r0, r.y0], [r.r1, r.y0], [r.r1, r.y1], [r.r0, r.y1]])
    }
  }
  return q.build()
}

/**
 * A point of a sphere of radius R about the origin, by x (across the slit)
 * and θ, the angle round the x axis from the forward horizon (+z) over the
 * top (90°) to the back horizon (180°): the slit and everything along it
 * (arches, shutters) are lines of constant x.
 */
const spherePoint = (R: number, x: number, th: number) => {
  const k = Math.sqrt(Math.max(0, R * R - x * x))
  return V(x, k * Math.sin(th), k * Math.cos(th))
}

/** A shell over x0..x1, θ0..θ1 between two radii, with its edges. Groups: 0 outside, 1 inside, 2 edges. */
export function shellPatch(q: Quads | null, r0: number, r1: number, x: [number, number], th: [number, number], caps = [true, true, true, true]) {
  const out = q ?? new Quads()
  // Even steps of latitude about the x axis, so the panels keep their shape towards the sides.
  const l0 = Math.asin(Math.max(-1, x[0] / r1)), l1 = Math.asin(Math.min(1, x[1] / r1))
  const nx = Math.max(1, Math.ceil(Math.abs(l1 - l0) / 0.09)), nt = Math.max(1, Math.ceil((th[1] - th[0]) / 0.06))
  const X = (i: number) => Math.sin(l0 + ((l1 - l0) * i) / nx)
  const T = (j: number) => th[0] + ((th[1] - th[0]) * j) / nt
  const unit = (p: THREE.Vector3) => p.clone().normalize()
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nt; j++) {
      const c = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]]
      const uv = c.map(([a, b]) => [(Math.asin(Math.max(-1, Math.min(1, X(a)))) / Math.PI) + 0.5, T(b) / Math.PI] as [number, number])
      const o = c.map(([a, b]) => spherePoint(r1, X(a) * r1, T(b)))
      out.add(0, o, o.map(unit), uv)
      const n = c.map(([a, b]) => spherePoint(r0, Math.max(-r0, Math.min(r0, X(a) * r1)), T(b)))
      out.add(1, n, n.map(p => unit(p).negate()), uv)
    }
  }
  const flat = (p: THREE.Vector3[], m: THREE.Vector3) => out.add(2, p, [m, m, m, m], [[0, 0], [1, 0], [1, 1], [0, 1]])
  for (const [k, xe] of x.entries()) {
    if (!caps[k] || Math.abs(xe) >= r0) continue
    for (let j = 0; j < nt; j++) {
      flat([spherePoint(r0, xe, T(j)), spherePoint(r1, xe, T(j)), spherePoint(r1, xe, T(j + 1)), spherePoint(r0, xe, T(j + 1))], V(k ? 1 : -1, 0, 0))
    }
  }
  for (const [k, te] of th.entries()) {
    if (!caps[2 + k]) continue
    const m = V(0, Math.cos(te), -Math.sin(te)).multiplyScalar(k ? 1 : -1)
    for (let i = 0; i < nx; i++) {
      const [xa, xb] = [X(i) * r1, X(i + 1) * r1].map(v => Math.max(-r0, Math.min(r0, v)))
      flat([spherePoint(r0, xa, te), spherePoint(r0, xb, te), spherePoint(r1, xb, te), spherePoint(r1, xa, te)], m)
    }
  }
  return out
}

/** The angle at which the slit ends beyond the zenith. */
export const slitEnd = (d: Dome) => Math.PI / 2 + Math.asin(d.back / d.r1)

/** The dome's shell, its slit towards +z, about the dome's centre. */
export function domeGeometry(d: Dome): THREE.BufferGeometry {
  const w = d.slit, end = slitEnd(d), sill = Math.asin(d.sill / d.r1)
  const q = shellPatch(null, d.r0, d.r1, [-d.r1, -w], [0, Math.PI], [false, true, false, false])
  shellPatch(q, d.r0, d.r1, [w, d.r1], [0, Math.PI], [true, false, false, false])
  shellPatch(q, d.r0, d.r1, [-w, w], [end, Math.PI], [false, false, true, false])
  shellPatch(q, d.r0, d.r1, [-w, w], [0, sill], [false, false, false, true])
  return q.build()
}

export const patchGeometry = (r0: number, r1: number, x: [number, number], th: [number, number]) => shellPatch(null, r0, r1, x, th).build()

/** A round bar between two points. */
export function barMatrix(a: THREE.Vector3, b: THREE.Vector3, radius: number): THREE.Matrix4 {
  const d = b.clone().sub(a), len = d.length()
  return new THREE.Matrix4().compose(a.clone().addScaledVector(d, 0.5),
    new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.divideScalar(len)), new THREE.Vector3(radius, len, radius))
}
