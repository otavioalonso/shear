import { describe, it, expect } from 'vitest'
import { Vector3 } from 'three'
import { createTerrain } from './terrain'
import { seedRandom } from './random'

const params = { seed: 'test', roughness: 8, octaves: 6, lacunarity: 2, gain: 0.5 }
const terrain = createTerrain(1000, params)

describe('terrain', () => {
  const rand = seedRandom('dirs')
  const dirs = Array.from({ length: 200 }, () =>
    new Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize())

  it('is deterministic for a seed and bounded by maxHeight', () => {
    const again = createTerrain(1000, { ...params })
    for (const d of dirs) {
      const r = terrain.radiusAt(d.x, d.y, d.z)
      expect(again.radiusAt(d.x, d.y, d.z)).toBe(r)
      expect(Math.abs(r - 1000)).toBeLessThanOrEqual(terrain.maxHeight)
    }
  })

  it('normals are unit, outward and perpendicular to the surface', () => {
    for (const d of dirs) {
      const p = terrain.surfacePoint(d.x, d.y, d.z)
      const n = terrain.normalAt(p)
      expect(n.length()).toBeCloseTo(1, 6)
      expect(n.dot(d)).toBeGreaterThan(0)
      const side = new Vector3().crossVectors(n, d).normalize().multiplyScalar(0.2 / 1000)
      const q = terrain.surfacePoint(d.x + side.x, d.y + side.y, d.z + side.z)
      const chord = q.sub(p)
      expect(Math.abs(chord.normalize().dot(n))).toBeLessThan(0.02)
    }
  })
})
