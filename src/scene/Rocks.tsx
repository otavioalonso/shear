import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'

import { toBodyFixed, type Body } from '../sim/body'
import { seedRandom } from '../sim/random'
import { toLocal, type Building } from '../sim/observatory'
import { buildingsOn } from '../sim/world'
import { game } from './game'
import { PALETTE } from './style'

/** Rocks are scattered in cells of this size (m) around you, out to RINGS cells each way. */
const CELL = 16
const RINGS = 4
/** Rocks per cell on average, and their size range (m). */
const PER_CELL = 9
const D_MIN = 0.06, D_MAX = 0.35
const MAX = (2 * RINGS + 1) ** 2 * PER_CELL * 2

/**
 * Small rocks lying on the ground near you: scenery, not physics. They are
 * no bigger than 35 cm, smaller than your body's 1 m collision radius, so
 * walking over them is what the physics would do anyway (rocks large
 * enough to stop you would have to be in the simulation).
 *
 * Sizes follow the boulder size distribution measured on small bodies and
 * the Moon, N(>D) ∝ D^−2.5 (e.g. Michikami et al. 2008 on Itokawa), drawn
 * between 6 and 35 cm; positions and shapes come from each cell's own seed,
 * so the same rocks are always in the same places. Colour follows the
 * ground's: dark red tholin-coated rock, or ice where the ground is icy.
 */
export default function Rocks({ body }: { body: Body }) {
  const mesh = useRef<THREE.InstancedMesh>(null)
  const anchor = useRef<string>('')
  const geometry = useMemo(() => {
    // A lumpy rock: an icosahedron with its vertices pushed in and out.
    const g = new THREE.IcosahedronGeometry(0.5, 1)
    const pos = g.attributes.position as THREE.BufferAttribute
    const rng = seedRandom('rock-shape')
    const bump = new Map<string, number>()
    for (let i = 0; i < pos.count; i++) {
      const key = `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`
      if (!bump.has(key)) bump.set(key, 0.75 + 0.45 * rng())
      const k = bump.get(key)!
      pos.setXYZ(i, pos.getX(i) * k, pos.getY(i) * k * 0.7, pos.getZ(i) * k)
    }
    g.computeVertexNormals()
    return g
  }, [])
  const material = useMemo(() => new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0, flatShading: true }), [])

  useFrame(() => {
    const m = mesh.current
    if (!m || game.view.mode !== 'surface') return
    const here = toBodyFixed(body, game.renderTime, game.renderPos)
    const up = here.clone().normalize()
    // A grid fixed to the body: on the cube face you are over (as the terrain's quadtree),
    // cells of the two other body-fixed coordinates; so every rock has a permanent place.
    const a = [Math.abs(up.x), Math.abs(up.y), Math.abs(up.z)]
    const k = a[0] > a[1] && a[0] > a[2] ? 0 : a[1] > a[2] ? 1 : 2
    const [ui, vi] = k === 0 ? [1, 2] : k === 1 ? [0, 2] : [0, 1]
    const sign = Math.sign(up.getComponent(k))
    const gx = Math.round(here.getComponent(ui) / CELL), gy = Math.round(here.getComponent(vi) / CELL)
    const key = `${k}${sign},${gx},${gy}`
    if (key === anchor.current) return
    anchor.current = key

    const buildings = game.runner ? buildingsOn(game.runner.world, body.id) : []
    // Rocks are placed relative to the mesh's own position (near you), so their numbers stay small.
    const origin = body.terrain.surfacePoint(up.x, up.y, up.z)
    m.position.copy(origin)
    const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(), mat = new THREE.Matrix4()
    const dir = new THREE.Vector3(), yAxis = new THREE.Vector3(0, 1, 0), c = new THREE.Color()
    const R2 = body.radius ** 2
    let n = 0
    for (let i = -RINGS; i <= RINGS; i++) {
      for (let j = -RINGS; j <= RINGS; j++) {
        const cx = gx + i, cy = gy + j
        const rng = seedRandom(`rocks:${body.id}:${k}${sign}:${cx}:${cy}`)
        const count = Math.floor(PER_CELL * 2 * rng())
        for (let r = 0; r < count && n < MAX; r++) {
          // A point in the cell, dropped onto the true surface.
          const U = (cx + rng() - 0.5) * CELL, V = (cy + rng() - 0.5) * CELL
          dir.setComponent(ui, U).setComponent(vi, V).setComponent(k, sign * Math.sqrt(Math.max(0, R2 - U * U - V * V))).normalize()
          body.terrain.surfacePoint(dir.x, dir.y, dir.z, p)
          // Not under a building or its steps.
          if (buildings.some(bd => onFootprint(bd, p))) continue
          // Size from N(>D) ∝ D^-2.5 between D_MIN and D_MAX (inverse transform).
          const u = rng()
          const D = (D_MIN ** -2.5 - u * (D_MIN ** -2.5 - D_MAX ** -2.5)) ** (-1 / 2.5)
          q.setFromUnitVectors(yAxis, dir).multiply(new THREE.Quaternion().setFromAxisAngle(yAxis, 2 * Math.PI * rng()))
          s.set(D * (0.8 + 0.4 * rng()), D, D * (0.8 + 0.4 * rng()))
          // Half sunk into the regolith.
          p.addScaledVector(dir, D * 0.15).sub(origin)
          mat.compose(p, q, s)
          m.setMatrixAt(n, mat)
          const comp = body.terrain.compositionAt(dir.x, dir.y, dir.z)
          const icy = comp ? comp.nitrogen + comp.methane : 0
          const [tr, tg, tb] = PALETTE.tholin
          c.setRGB(tr * 0.35, tg * 0.3, tb * 0.3).lerp(new THREE.Color(0.75, 0.74, 0.76), Math.min(1, icy * 0.8))
          c.multiplyScalar(0.8 + 0.4 * rng())
          m.setColorAt(n, c)
          n++
        }
      }
    }
    m.count = n
    m.instanceMatrix.needsUpdate = true
    if (m.instanceColor) m.instanceColor.needsUpdate = true
    m.computeBoundingSphere()
  })

  return <instancedMesh ref={mesh} args={[geometry, material, MAX]} castShadow receiveShadow frustumCulled={false} />
}

const _l = new THREE.Vector3()
/** Is a body-fixed point under the foundation or steps of a building (with a margin)? */
function onFootprint(b: Building, p: THREE.Vector3): boolean {
  toLocal(b, p, _l)
  const h = Math.hypot(_l.x, _l.z)
  return b.rings.some(r => r.part === 'foundation' && h < r.r1 + 0.5) || b.boxes.some(x => x.part === 'step'
    && Math.abs(_l.x - x.c[0]) < x.h[0] + 0.5 && Math.abs(_l.z - x.c[2]) < x.h[2] + 0.5)
}
