import { Vector3 } from 'three'
import type { Body } from './body'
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
 * it cannot jump past the terrain shell. Inside the shell it steps at most
 * `maxStep` seconds or `maxStepLength` metres, then bisects the crossing.
 *
 * The body does not rotate, so an orbit that passes its periapsis inside the
 * shell without touching the ground will never touch it.
 *
 * Returns { landing: Vector3 | null, time, reason } where reason is one of
 * 'impact', 'clear' (periapsis above all terrain), 'misses' (skims the
 * terrain shell without touching), 'escapes' or 'horizon'.
 */
export type ImpactReason = 'impact' | 'clear' | 'misses' | 'escapes' | 'horizon'

export interface Impact {
  landing: Vector3 | null
  time: number | null
  reason: ImpactReason
}

export interface ImpactOptions {
  contactRadius?: number
  maxTime?: number
  maxStep?: number
  maxStepLength?: number
}

export function findImpact(pos: Vector3, vel: Vector3, body: Body, {
  contactRadius = 1,
  maxTime = 3600,
  maxStep = 0.05,
  maxStepLength = 2,
}: ImpactOptions = {}): Impact {
  const { mu, terrain } = body
  const ceiling = terrain.radius + terrain.maxHeight + contactRadius
  const shape = orbitShape(pos, vel, mu)
  if (shape.rp > ceiling) return { landing: null, time: null, reason: 'clear' }

  const gapAt = (p: Vector3) => p.length() - terrain.radiusAt(p.x, p.y, p.z) - contactRadius

  _p.copy(pos)
  _v.copy(vel)
  let t = 0
  let passedPeriapsisInShell = false

  for (let iter = 0; iter < 100000 && t < maxTime; iter++) {
    const r = _p.length()
    const vr = _p.dot(_v) / r
    const speed = _v.length()
    let dt: number

    if (r >= ceiling) {
      if (vr >= 0 && !shape.bound) return { landing: null, time: null, reason: 'escapes' }
      if (passedPeriapsisInShell) return { landing: null, time: null, reason: 'misses' }
      // Cover at most half the remaining height, under at most the
      // acceleration found at the ceiling.
      const d = (r - ceiling) / 2 + 0.5
      const acc = mu / (ceiling * ceiling)
      dt = (-speed + Math.sqrt(speed * speed + 2 * acc * d)) / acc
      dt = Math.max(dt, maxStep)
    } else {
      dt = Math.min(maxStep, maxStepLength / Math.max(speed, 1e-6))
    }
    dt = Math.min(dt, maxTime - t)

    _pa.copy(_p)
    _va.copy(_v)
    propagate(_p, _v, mu, dt)

    const r2 = _p.length()
    if (r2 < ceiling && gapAt(_p) <= 0) {
      // Bisect the touchdown time within this step.
      let lo = 0, hi = dt
      for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2
        propagate(_pa, _va, mu, mid, _p, _v)
        if (gapAt(_p) <= 0) hi = mid; else lo = mid
      }
      propagate(_pa, _va, mu, hi, _p, _v)
      return {
        landing: terrain.surfacePoint(_p.x, _p.y, _p.z),
        time: t + hi,
        reason: 'impact',
      }
    }

    if (r < ceiling && r2 < ceiling && vr < 0 && _p.dot(_v) >= 0) passedPeriapsisInShell = true
    t += dt
  }

  return { landing: null, time: null, reason: 'horizon' }
}
