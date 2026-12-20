import { Vector3 } from 'three'

/**
 * Two-body (Kepler) motion about a point mass with gravitational parameter
 * mu = G M. Works for every conic: circular, elliptic, parabolic, hyperbolic
 * and rectilinear (straight up and down, zero angular momentum).
 *
 * Frame conventions match orbit.js: +Y is north, east is right-handed
 * rotation about +Y.
 */

/** Stumpff functions C(z) and S(z), with series near z = 0. */
export function stumpffC(z: number): number {
  if (z > 1e-6) return (1 - Math.cos(Math.sqrt(z))) / z
  if (z < -1e-6) return (Math.cosh(Math.sqrt(-z)) - 1) / -z
  return 1 / 2 - z / 24 + z * z / 720
}

export function stumpffS(z: number): number {
  if (z > 1e-6) {
    const s = Math.sqrt(z)
    return (s - Math.sin(s)) / (s * s * s)
  }
  if (z < -1e-6) {
    const s = Math.sqrt(-z)
    return (Math.sinh(s) - s) / (s * s * s)
  }
  return 1 / 6 - z / 120 + z * z / 5040
}

/**
 * Advance (pos, vel) by dt seconds along the exact Kepler orbit, using the
 * universal-variable formulation with Lagrange f and g coefficients.
 * Writes into outPos/outVel (which may be pos/vel themselves).
 */
export function propagate(
  pos: Vector3, vel: Vector3, mu: number, dt: number, outPos: Vector3 = pos, outVel: Vector3 = vel,
): Vector3 {
  const r0 = pos.length()
  const v0sq = vel.lengthSq()
  const sqrtMu = Math.sqrt(mu)
  const rv = pos.dot(vel) / sqrtMu // r0 * vr0 / sqrt(mu)
  const alpha = 2 / r0 - v0sq / mu  // 1 / a

  // Initial guess (Vallado, Algorithm 8).
  let chi: number
  if (alpha > 1e-9) {
    chi = sqrtMu * dt * alpha
  } else if (alpha < -1e-9) {
    const a = 1 / alpha
    const s = Math.sign(dt) || 1
    const arg = (-2 * mu * alpha * dt) / (pos.dot(vel) + s * Math.sqrt(-mu * a) * (1 - r0 * alpha))
    chi = arg > 0 ? s * Math.sqrt(-a) * Math.log(arg) : sqrtMu * dt / r0
  } else {
    chi = sqrtMu * dt / r0
  }
  if (!Number.isFinite(chi)) chi = sqrtMu * dt / r0

  // Newton iteration on the universal Kepler equation.
  let z = 0, C = 0.5, S = 1 / 6, r = r0
  for (let i = 0; i < 60; i++) {
    const chi2 = chi * chi
    z = alpha * chi2
    C = stumpffC(z)
    S = stumpffS(z)
    const F = rv * chi2 * C + (1 - alpha * r0) * chi2 * chi * S + r0 * chi - sqrtMu * dt
    r = rv * chi * (1 - z * S) + (1 - alpha * r0) * chi2 * C + r0
    const step = F / r
    chi -= step
    if (Math.abs(step) < 1e-12 * Math.max(1, Math.abs(chi))) break
  }

  const chi2 = chi * chi
  z = alpha * chi2
  C = stumpffC(z)
  S = stumpffS(z)
  const f = 1 - (chi2 / r0) * C
  const g = dt - (chi2 * chi / sqrtMu) * S

  const px = f * pos.x + g * vel.x
  const py = f * pos.y + g * vel.y
  const pz = f * pos.z + g * vel.z
  r = Math.hypot(px, py, pz)
  const fdot = (sqrtMu / (r * r0)) * (z * chi * S - chi)
  const gdot = 1 - (chi2 / r) * C

  const vx = fdot * pos.x + gdot * vel.x
  const vy = fdot * pos.y + gdot * vel.y
  const vz = fdot * pos.z + gdot * vel.z
  outPos.set(px, py, pz)
  outVel.set(vx, vy, vz)
  return outPos
}

/**
 * Classical description of the orbit through (pos, vel).
 *
 * Returns radii (not altitudes): rp periapsis, ra apoapsis (Infinity when
 * unbound), a semi-major axis (Infinity for parabolic, negative for
 * hyperbolic), e eccentricity, p semi-latus rectum, period (null when
 * unbound), energy, and the vectors h (angular momentum) and eVec
 * (eccentricity, pointing at periapsis).
 */
export interface OrbitShape {
  h: Vector3
  eVec: Vector3
  e: number
  p: number
  a: number
  rp: number
  ra: number
  energy: number
  period: number | null
  bound: boolean
}

export function orbitShape(pos: Vector3, vel: Vector3, mu: number): OrbitShape {
  const r = pos.length()
  const v2 = vel.lengthSq()
  const h = new Vector3().crossVectors(pos, vel)
  const h2 = h.lengthSq()
  const energy = v2 / 2 - mu / r

  // e = (v × h)/mu - r̂
  const eVec = new Vector3().crossVectors(vel, h).divideScalar(mu)
    .addScaledVector(pos, -1 / r)
  const e = eVec.length()
  const p = h2 / mu
  const bound = energy < 0
  const a = Math.abs(energy) < 1e-12 ? Infinity : -mu / (2 * energy)
  const rp = p / (1 + e)
  const ra = bound ? a * (1 + e) : Infinity
  const period = bound ? 2 * Math.PI * Math.sqrt(a * a * a / mu) : null
  return { h, eVec, e, p, a, rp, ra, energy, period, bound }
}

/**
 * Points on the closed orbit (bound orbits only), sampled uniformly in
 * eccentric anomaly so spacing is even along the curve. Writes xyz triples
 * into out and returns the number of points written (n + 1, closed loop).
 */
export function ellipsePoints(pos: Vector3, vel: Vector3, mu: number, out: Float32Array, n = 256): number {
  const shape = orbitShape(pos, vel, mu)
  if (!shape.bound) return 0
  const { a, e, h } = shape
  // Perifocal basis: P towards periapsis, Q 90° ahead in the direction of motion.
  const P = e > 1e-9 ? shape.eVec.clone().divideScalar(e) : pos.clone().normalize()
  const hLen = h.length()
  let Q: Vector3
  if (hLen > 1e-9 * pos.length() * vel.length()) {
    Q = new Vector3().crossVectors(h, P).divideScalar(hLen)
  } else {
    // Rectilinear: the "ellipse" is a segment through the centre.
    Q = new Vector3()
  }
  const b = a * Math.sqrt(Math.max(0, 1 - e * e))
  const count = Math.min(n + 1, Math.floor(out.length / 3))
  for (let i = 0; i < count; i++) {
    const E = (2 * Math.PI * i) / n
    const x = a * (Math.cos(E) - e)
    const y = b * Math.sin(E)
    out[3 * i] = P.x * x + Q.x * y
    out[3 * i + 1] = P.y * x + Q.y * y
    out[3 * i + 2] = P.z * x + Q.z * y
  }
  return count
}

/**
 * Points along the path from (pos, vel) for `duration` seconds, evenly
 * spaced in time. Returns the number of points written.
 */
export function pathPoints(
  pos: Vector3, vel: Vector3, mu: number, duration: number, out: Float32Array, n = 256,
): number {
  const count = Math.min(n + 1, Math.floor(out.length / 3))
  const p = pos.clone()
  const v = vel.clone()
  const dt = duration / Math.max(1, count - 1)
  for (let i = 0; i < count; i++) {
    if (i > 0) propagate(p, v, mu, dt)
    p.toArray(out, 3 * i)
  }
  return count
}
