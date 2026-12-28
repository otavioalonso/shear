import { Vector3 } from 'three'
import { ground, toBodyFixed, type Body } from './body'
import { propagate, orbitShape } from './kepler'

const _p = new Vector3()
const _v = new Vector3()
const _pa = new Vector3()
const _va = new Vector3()

/**
 * Where and when does the coasting path from (pos, vel) first touch the
 * ground? The path itself is the exact Kepler orbit; only the terrain needs
 * sampling.
 *
 * Above the highest mountain the search takes large analytic steps, sized so
 * it cannot jump past the terrain shell. Inside the shell it travels at most
 * 40 % of the current height above the ground per step (at least
 * `maxStepLength` metres, or `maxStep` seconds when close), then bisects the
 * crossing.
 *
 * The body turns beneath the orbit, so a pass through the terrain shell that
 * touches nothing can still hit on a later pass; the search goes on until
 * maxTime.
 *
 * Returns the touchdown and its time, or why there is none: 'clear'
 * (periapsis above all terrain), 'escapes' or 'horizon' (no touchdown within
 * maxTime).
 */
export type ImpactReason = 'impact' | 'clear' | 'escapes' | 'horizon'

export interface Impact {
  /** Touchdown point, inertial frame, at the moment of impact. */
  landing: Vector3 | null
  /** The same point in the body-fixed frame (a place on the ground). */
  landingFixed: Vector3 | null
  /** Seconds from now until touchdown. */
  time: number | null
  reason: ImpactReason
}

export interface ImpactOptions {
  /** World time now (s); the ground turns with the body from here. */
  t0?: number
  contactRadius?: number
  maxTime?: number
  maxStep?: number
  maxStepLength?: number
}

export function findImpact(pos: Vector3, vel: Vector3, body: Body, {
  t0 = 0,
  contactRadius = 1,
  maxTime = 3600,
  maxStep = 0.05,
  maxStepLength = 2,
}: ImpactOptions = {}): Impact {
  const { mu, terrain } = body
  const ceiling = terrain.radius + terrain.maxHeight + contactRadius
  const shape = orbitShape(pos, vel, mu)
  const none = (reason: ImpactReason): Impact => ({ landing: null, landingFixed: null, time: null, reason })
  if (shape.rp > ceiling) return none('clear')

  const gapAt = (p: Vector3, t: number) => p.length() - ground.radiusAt(body, t0 + t, p) - contactRadius

  _p.copy(pos)
  _v.copy(vel)
  let t = 0

  for (let iter = 0; iter < 100000 && t < maxTime; iter++) {
    const r = _p.length()
    const vr = _p.dot(_v) / r
    const speed = _v.length()
    let dt: number

    if (r >= ceiling) {
      if (vr >= 0 && !shape.bound) return none('escapes')
      // Cover at most half the remaining height, under at most the
      // acceleration found at the ceiling.
      const d = (r - ceiling) / 2 + 0.5
      const acc = mu / (ceiling * ceiling)
      dt = (-speed + Math.sqrt(speed * speed + 2 * acc * d)) / acc
      dt = Math.max(dt, maxStep)
    } else {
      // Inside the terrain band: travel at most 40 % of the height above the
      // ground below. On slopes under about 56° (tan = 1.5) the ground cannot
      // rise, nor the path fall, by that much in one step: 0.4 × (1 + 1.5) = 1.
      const L = Math.max(maxStepLength, 0.4 * gapAt(_p, t))
      const acc = mu / (r * r)
      dt = Math.max(maxStep, (-speed + Math.sqrt(speed * speed + 2 * acc * L)) / acc)
      if (L === maxStepLength) dt = Math.min(maxStep, maxStepLength / Math.max(speed, 1e-6))
    }
    dt = Math.min(dt, maxTime - t)

    _pa.copy(_p)
    _va.copy(_v)
    propagate(_p, _v, mu, dt)

    const r2 = _p.length()
    if (r2 < ceiling && gapAt(_p, t + dt) <= 0) {
      // Bisect the touchdown time within this step.
      let lo = 0, hi = dt
      for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2
        propagate(_pa, _va, mu, mid, _p, _v)
        if (gapAt(_p, t + mid) <= 0) hi = mid; else lo = mid
      }
      propagate(_pa, _va, mu, hi, _p, _v)
      const tImpact = t0 + t + hi
      const landing = ground.surfacePoint(body, tImpact, _p)
      return {
        landing,
        landingFixed: toBodyFixed(body, tImpact, landing),
        time: t + hi,
        reason: 'impact',
      }
    }

    t += dt
  }

  return none('horizon')
}
