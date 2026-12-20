import { describe, it, expect } from 'vitest'
import { Vector3 } from 'three'
import { propagate, orbitShape, ellipsePoints, pathPoints } from './kepler'

const mu = 4.775e6

/** Reference: small-step leapfrog integration of the same two-body problem. */
function integrate(pos: Vector3, vel: Vector3, T: number, dt = 1e-3) {
  const p = pos.clone(), v = vel.clone(), a = new Vector3()
  const acc = (x: Vector3) => a.copy(x).multiplyScalar(-mu / x.length() ** 3)
  const n = Math.round(T / dt)
  for (let i = 0; i < n; i++) {
    v.addScaledVector(acc(p), dt / 2)
    p.addScaledVector(v, dt)
    v.addScaledVector(acc(p), dt / 2)
  }
  return { p, v }
}

const cases: Record<string, [Vector3, Vector3]> = {
  circular: [new Vector3(1300, 0, 0), new Vector3(0, 0, -Math.sqrt(mu / 1300))],
  elliptic: [new Vector3(1100, 200, -50), new Vector3(10, 30, -60)],
  hyperbolic: [new Vector3(1050, 0, 0), new Vector3(20, 30, -110)],
  radial: [new Vector3(0, 1010, 0), new Vector3(0, 40, 0)],
}

describe('propagate', () => {
  for (const [name, [p0, v0]] of Object.entries(cases)) {
    it(`matches direct integration (${name})`, () => {
      const T = 30
      const ref = integrate(p0, v0, T)
      const p = p0.clone(), v = v0.clone()
      propagate(p, v, mu, T)
      expect(p.distanceTo(ref.p)).toBeLessThan(1e-2)
      expect(v.distanceTo(ref.v)).toBeLessThan(1e-3)
    })

    it(`conserves energy and angular momentum over many small steps (${name})`, () => {
      const p = p0.clone(), v = v0.clone()
      const s0 = orbitShape(p, v, mu)
      for (let i = 0; i < 3600; i++) propagate(p, v, mu, 1 / 120)
      const s1 = orbitShape(p, v, mu)
      expect(Math.abs(s1.energy - s0.energy)).toBeLessThan(1e-6 * Math.abs(s0.energy))
      expect(s1.h.distanceTo(s0.h)).toBeLessThan(1e-6 * Math.max(1, s0.h.length()))
    })
  }

  it('returns to the start after one period', () => {
    const [p0, v0] = cases.elliptic
    const { period } = orbitShape(p0, v0, mu)
    const p = p0.clone(), v = v0.clone()
    propagate(p, v, mu, period!)
    expect(p.distanceTo(p0)).toBeLessThan(1e-6 * p0.length())
  })

  it('runs backwards', () => {
    const [p0, v0] = cases.hyperbolic
    const p = p0.clone(), v = v0.clone()
    propagate(p, v, mu, 200)
    propagate(p, v, mu, -200)
    expect(p.distanceTo(p0)).toBeLessThan(1e-6 * p0.length())
  })
})

describe('orbitShape', () => {
  it('circular orbit: e = 0, rp = ra = r, period 2π sqrt(r³/mu)', () => {
    const s = orbitShape(cases.circular[0], cases.circular[1], mu)
    expect(s.e).toBeLessThan(1e-12)
    expect(s.rp).toBeCloseTo(1300, 6)
    expect(s.ra).toBeCloseTo(1300, 6)
    expect(s.period!).toBeCloseTo(2 * Math.PI * Math.sqrt(1300 ** 3 / mu), 6)
  })

  it('radial hop: e = 1, rp = 0, apex from energy', () => {
    const [p, v] = cases.radial
    const s = orbitShape(p, v, mu)
    expect(s.e).toBeCloseTo(1, 9)
    expect(s.rp).toBeCloseTo(0, 9)
    // v²/2 - mu/r = -mu/r_apex
    expect(s.ra).toBeCloseTo(-mu / (v.lengthSq() / 2 - mu / p.length()), 6)
  })

  it('above escape speed is unbound', () => {
    const p = new Vector3(1000, 0, 0)
    const s = orbitShape(p, new Vector3(0, 0, -1.01 * Math.sqrt(2 * mu / 1000)), mu)
    expect(s.bound).toBe(false)
    expect(s.ra).toBe(Infinity)
    expect(s.period).toBeNull()
  })
})

describe('orbit sampling', () => {
  it('ellipse points lie on the orbit and pass through the current position', () => {
    const [p0, v0] = cases.elliptic
    const s = orbitShape(p0, v0, mu)
    const out = new Float32Array(3 * 257)
    const n = ellipsePoints(p0, v0, mu, out, 256)
    expect(n).toBe(257)
    let closest = Infinity
    for (let i = 0; i < n; i++) {
      const q = new Vector3().fromArray(out, 3 * i)
      // r = p / (1 + e cos ν)
      const cosNu = q.dot(s.eVec) / (q.length() * s.e)
      expect(q.length()).toBeCloseTo(s.p / (1 + s.e * cosNu), 0)
      closest = Math.min(closest, q.distanceTo(p0))
    }
    expect(closest).toBeLessThan(0.05 * p0.length())
  })

  it('path points follow propagation', () => {
    const [p0, v0] = cases.hyperbolic
    const out = new Float32Array(3 * 11)
    const n = pathPoints(p0, v0, mu, 100, out, 10)
    const p = p0.clone(), v = v0.clone()
    propagate(p, v, mu, 100)
    expect(new Vector3().fromArray(out, 3 * (n - 1)).distanceTo(p)).toBeLessThan(1e-2)
  })
})
