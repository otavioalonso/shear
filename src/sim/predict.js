import { gravityAt } from './asteroid.js'

/**
 * Coast forward from (pos, vel) under gravity alone, with leapfrog
 * (kick-drift-kick) steps, until the path meets the ground or maxTime runs out.
 *
 * Terrain is only sampled when the path is below the highest possible
 * mountain, so coasting in orbit costs almost nothing.
 *
 * If `out` (a Float32Array of xyz triples) is given, path points are written
 * into it every `stride` steps.
 *
 * Returns { landing: Vector3 | null, landingTime, count, closed }.
 */
export function predictTrajectory(pos, vel, body, {
  contactRadius = 1,
  dt = 0.05,
  maxTime = 600,
  out = null,
  stride = 1,
  detectClosure = false,
} = {}) {
  const terrain = body.terrain
  const g = gravityAt(body)
  const terrainCeiling = terrain.radius + terrain.maxHeight + contactRadius

  let x = pos.x, y = pos.y, z = pos.z
  let vx = vel.x, vy = vel.y, vz = vel.z
  const x0 = x, y0 = y, z0 = z
  const maxPoints = out ? Math.floor(out.length / 3) : 0
  let count = 0
  let closed = false
  let landing = null
  let landingTime = null

  const push = (px, py, pz) => {
    if (count < maxPoints) {
      out[count * 3] = px
      out[count * 3 + 1] = py
      out[count * 3 + 2] = pz
      count++
    }
  }
  push(x, y, z)

  const steps = Math.ceil(maxTime / dt)
  for (let i = 1; i <= steps; i++) {
    // kick (half)
    let r = Math.hypot(x, y, z)
    let k = -g * dt * 0.5 / r
    vx += x * k; vy += y * k; vz += z * k
    // drift
    x += vx * dt; y += vy * dt; z += vz * dt
    // kick (half)
    r = Math.hypot(x, y, z)
    k = -g * dt * 0.5 / r
    vx += x * k; vy += y * k; vz += z * k

    if (r < terrainCeiling && r < terrain.radiusAt(x, y, z) + contactRadius) {
      landing = terrain.surfacePoint(x, y, z)
      landingTime = i * dt
      push(x, y, z)
      break
    }

    if (i % stride === 0) push(x, y, z)

    if (detectClosure && i * dt > 5) {
      const d = Math.hypot(x - x0, y - y0, z - z0)
      if (d < r * 0.02) {
        push(x0, y0, z0)
        closed = true
        break
      }
    }
  }

  return { landing, landingTime, count, closed }
}
