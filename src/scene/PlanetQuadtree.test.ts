import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { HOME } from '../sim/home'
import { albedoOf } from '../sim/terrain'
import { buildChunkData, chunkIndex, chunkVertices, createRootNodes, displaySet, type QuadtreeNode } from './PlanetQuadtree'

const R = 1.1e6
const leavesFor = (roots: QuadtreeNode[], cam: THREE.Vector3) => roots.flatMap(r => r.update(cam, R, 2))

/** Checks that `set` tiles the six faces exactly: total area 6 faces, and no node inside another. */
function expectTiling(set: QuadtreeNode[]) {
  const area = set.reduce((a, n) => a + 4 ** -n.level, 0)
  expect(area).toBeCloseTo(6, 12)
  const keys = new Set(set.map(n => n.key))
  expect(keys.size).toBe(set.length)
  for (const n of set) for (let l = 0; l < n.level; l++) expect(keys.has(n.ancestorKey(l))).toBe(false)
}

describe('ground level of detail', () => {
  const roots = createRootNodes(16)
  const a = new THREE.Vector3(R + 2, 0, 0)
  const b = new THREE.Vector3(0, R * Math.SQRT1_2 + 2, R * Math.SQRT1_2)

  it('refines towards the camera and covers the sphere once', () => {
    const leaves = leavesFor(roots, a)
    expectTiling(leaves)
    expect(Math.max(...leaves.map(n => n.level))).toBe(16)
  })

  it('never leaves a hole or draws twice while chunks are still being built', () => {
    const shown = leavesFor(roots, a)
    const target = leavesFor(roots, b) // a jump of a quarter of the way round
    for (const fraction of [0, 0.1, 0.5, 0.9, 1]) {
      const built = new Set(target.slice(0, Math.round(fraction * target.length)).map(n => n.key))
      const display = displaySet(shown, target, k => built.has(k))
      expectTiling(display)
      if (fraction === 1) expect(new Set(display.map(n => n.key))).toEqual(new Set(target.map(n => n.key)))
    }
  })
})

describe('a piece of ground', () => {
  const RES = 16, index = chunkIndex(RES)

  it('is seen from above on every face of the cube, with its normals up', () => {
    for (let faceIndex = 0; faceIndex < 6; faceIndex++) {
      const d = buildChunkData({ faceIndex, level: 14, ia: 5000, ib: 9000 }, RES, HOME.terrain)
      expect(d.position.length).toBe(3 * chunkVertices(RES))
      const up = new THREE.Vector3(...d.center).normalize(), v = [0, 1, 2].map(() => new THREE.Vector3())
      // The surface; the skirts after it face outwards.
      for (let t = 0; t < 6 * RES * RES; t += 3) {
        v.forEach((p, k) => p.fromArray(d.position, 3 * index[t + k]))
        const n = v[1].sub(v[0]).cross(v[2].sub(v[0])).normalize()
        expect(n.dot(up)).toBeGreaterThan(0.2)
        const s = new THREE.Vector3().fromArray(Array.from(d.normal.slice(4 * index[t], 4 * index[t] + 3), x => x / 32767))
        expect(s.length()).toBeCloseTo(1, 3)
        expect(s.dot(n)).toBeGreaterThan(0.7)
      }
    }
  })

  it('lies on the ground you walk on, within its bounds, with the albedo of its materials', () => {
    const d = buildChunkData({ faceIndex: 2, level: 16, ia: 30000, ib: 41000 }, RES, HOME.terrain)
    const c = new THREE.Vector3(...d.center), p = new THREE.Vector3()
    for (let i = 0; i < (RES + 1) ** 2; i += 7) {
      p.fromArray(d.position, 3 * i)
      expect(p.length()).toBeLessThanOrEqual(d.bound)
      p.add(c)
      expect(p.length()).toBeLessThanOrEqual(d.top + 0.01)
      const u = p.clone().normalize(), spacing = (2 / 2 ** 16 / RES) * HOME.radius * 0.8
      expect(Math.abs(p.length() - HOME.terrain.radiusAt(u.x, u.y, u.z, spacing))).toBeLessThan(0.02)
      if (d.normal[4 * i + 3] > 0) continue // bedrock shows ice instead
      const [r, g, b] = [0, 1, 2].map(k => (d.color[4 * i + k] / 255) ** 2)
      expect(0.2126 * r + 0.7152 * g + 0.0722 * b).toBeCloseTo(albedoOf(HOME.terrain.compositionAt(u.x, u.y, u.z)!), 1)
    }
  })
})
