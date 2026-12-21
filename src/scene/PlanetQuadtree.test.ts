import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { createRootNodes, displaySet, type QuadtreeNode } from './PlanetQuadtree'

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
