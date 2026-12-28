import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'

import { toBodyFixed, type Body } from '../sim/body'
import { bouldersNear, type Boulder } from '../sim/boulders'
import { seedRandom } from '../sim/random'
import { toLocal, type Building } from '../sim/observatory'
import { buildingsOn } from '../sim/world'
import { game } from './game'
import { surfaceColor } from './PlanetQuadtree'
import { createRockMaterial } from './regolith'
import { renderer } from './render/state'
import { quality } from './settings'

/**
 * Loose rocks on the ground near you, from pebbles to 35 cm: scenery, not
 * physics. They are smaller than your body's 1 m collision radius, so
 * walking over them is what the physics would do anyway (rocks large enough
 * to stop you are in the simulation: sim/boulders.ts, drawn by Boulders
 * below in the same shapes).
 *
 * Their numbers follow the size distribution measured for boulders on small
 * bodies and the Moon, N(>D) ∝ D^−2.5 (e.g. Michikami et al. 2008 on
 * Itokawa), with one rock over 6 cm in every 20 m². Positions and shapes
 * come from each cell's own seed, so the same rocks are always in the same
 * places. Small ones are drawn only near you, where they are more than a
 * pixel or two: each size class has its own cells and reach.
 */
const SLOPE = 2.5
/** Rocks larger than 1 m across per m², if the law went on so far. */
const DENSITY = 0.05 * 0.06 ** SLOPE
const CLASSES = [
  { min: 0.02, max: 0.06, cell: 4, rings: 3, detail: 1, shadow: false },
  { min: 0.06, max: 0.35, cell: 16, rings: 4, detail: 3, shadow: true },
]
const SHAPES = 3

/**
 * A broken block: the solid inside a dozen planes set at random round it.
 * Edges are rounded by taking a p-norm in place of the maximum,
 *   F(x) = (Σ max(0, n·x / d)^p)^(1/p) = 1,
 * whose gradient is the surface's normal.
 */
function blockGeometry(detail: number, seed: string, P = 14): THREE.BufferGeometry {
  const rng = seedRandom(seed)
  const planes = Array.from({ length: 13 }, (_, i) => {
    const z = 1 - (2 * i + 1) / 13, a = 2.399963 * i + 1.2 * rng(), s = Math.sqrt(1 - z * z)
    return { n: new THREE.Vector3(s * Math.cos(a), z + 0.5 * (rng() - 0.5), s * Math.sin(a)).normalize(), d: 0.3 + 0.2 * rng() }
  })
  const g = new THREE.IcosahedronGeometry(1, detail)
  const pos = g.attributes.position, nor = g.attributes.normal, x = new THREE.Vector3(), n = new THREE.Vector3()
  for (let i = 0; i < pos.count; i++) {
    x.fromBufferAttribute(pos, i).normalize()
    let sum = 0
    n.set(0, 0, 0)
    for (const p of planes) {
      const t = Math.max(0, p.n.dot(x) / p.d)
      sum += t ** P
      n.addScaledVector(p.n, t ** (P - 1) / p.d)
    }
    x.multiplyScalar(sum ** (-1 / P))
    pos.setXYZ(i, x.x, x.y, x.z)
    n.normalize()
    nor.setXYZ(i, n.x, n.y, n.z)
  }
  return g
}

const _boulders: Boulder[] = []
/** Boulders are drawn this many cells out, those within NEAR m in full detail. */
const BOULDER_CELLS = 6, NEAR = 50
const MAX_BOULDERS = 1500

/** The simulation's boulders around you. */
function Boulders({ body }: { body: Body }) {
  const group = useRef<THREE.Group>(null)
  const meshes = useMemo(() => {
    const material = createRockMaterial()
    return [6, 2].flatMap(detail => Array.from({ length: SHAPES }, (_, s) => {
      const m = new THREE.InstancedMesh(blockGeometry(detail, `boulder:${s}`, 34), material, MAX_BOULDERS)
      m.setColorAt(0, new THREE.Color(1, 1, 1))
      m.count = 0
      m.castShadow = true
      m.frustumCulled = false
      return m
    }))
  }, [])
  useEffect(() => {
    const g = group.current!
    g.add(...meshes)
    return () => { g.remove(...meshes); for (const m of meshes) { m.geometry.dispose(); m.dispose() } }
  }, [meshes])
  const last = useRef(new THREE.Vector3())
  useFrame(() => {
    const surface = game.view.mode === 'surface'
    if (group.current) group.current.visible = surface
    if (!surface) return
    toBodyFixed(body, game.renderTime, game.renderPos, _here)
    if (_here.distanceTo(last.current) < 12) return
    last.current.copy(_here)
    const count = meshes.map(() => 0), rgb = [0, 0, 0]
    _up.copy(_here).normalize()
    const origin = body.terrain.surfacePoint(_up.x, _up.y, _up.z)
    for (const m of meshes) m.position.copy(origin)
    for (const b of bouldersNear(body, _here, BOULDER_CELLS, _boulders)) {
      const shape = Math.floor(b.shape * SHAPES), k = shape + (b.p.distanceTo(_here) < NEAR + 3 * b.size ? 0 : SHAPES)
      if (count[k] >= MAX_BOULDERS) continue
      // Its middle a little above the ground, so that its mean radius and top are those of what stops you.
      _q.setFromUnitVectors(Y, b.up).multiply(_t.setFromAxisAngle(Y, b.turn)).multiply(_t.setFromAxisAngle(_s.set(1, 0, 0), 0.5 * (b.shape * 7 % 1) - 0.25))
      _p.copy(b.p).addScaledVector(b.up, 0.06 * b.size).sub(origin)
      _s.set(b.size, 0.9 * b.size, b.size)
      meshes[k].setMatrixAt(count[k], _m.compose(_p, _q, _s))
      surfaceColor(body.terrain, b.up.x, b.up.y, b.up.z, b.p.length() - body.radius, 0.15 + 0.35 * (b.shape * 13 % 1), rgb)
      meshes[k].setColorAt(count[k]++, _c.setRGB(rgb[0], rgb[1], rgb[2]))
    }
    meshes.forEach((m, i) => { m.count = count[i]; m.instanceMatrix.needsUpdate = true; m.instanceColor!.needsUpdate = true })
    renderer.shadowsChanged(false)
  })
  return <group ref={group} />
}

interface RockClass { of: typeof CLASSES[number], meshes: THREE.InstancedMesh[], anchor: string }

export default function Rocks({ body }: { body: Body }) {
  const group = useRef<THREE.Group>(null)
  const classes = useMemo<RockClass[]>(() => {
    const material = createRockMaterial()
    return CLASSES.map((c, k) => {
      const cells = (2 * c.rings + 1) ** 2, each = DENSITY * c.min ** -SLOPE * c.cell ** 2
      const max = Math.ceil((cells * each * 2) / SHAPES)
      return {
        of: c, anchor: '',
        meshes: Array.from({ length: SHAPES }, (_, s) => {
          const m = new THREE.InstancedMesh(blockGeometry(c.detail, `rock-shape:${k}:${s}`), material, max)
          m.setColorAt(0, new THREE.Color(1, 1, 1))
          m.count = 0
          m.castShadow = c.shadow
          m.frustumCulled = false
          return m
        }),
      }
    })
  }, [])
  useEffect(() => {
    const g = group.current!, all = classes.flatMap(c => c.meshes)
    g.add(...all)
    return () => { g.remove(...all); for (const m of all) { m.geometry.dispose(); m.dispose() } }
  }, [classes])

  useFrame(() => {
    const surface = game.view.mode === 'surface'
    if (group.current) group.current.visible = surface
    if (!surface) return
    toBodyFixed(body, game.renderTime, game.renderPos, _here)
    // One class a frame: scattering takes about a millisecond.
    for (const c of classes) if (scatter(c, body)) break
  })
  return <><group ref={group} /><Boulders body={body} /></>
}

const _here = new THREE.Vector3(), _up = new THREE.Vector3(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _t = new THREE.Quaternion()
const _s = new THREE.Vector3(), _m = new THREE.Matrix4(), _dir = new THREE.Vector3(), _c = new THREE.Color(), _l = new THREE.Vector3()
const Y = new THREE.Vector3(0, 1, 0)

/** Lay out a class of rocks again if you have moved to another cell. */
function scatter(cls: RockClass, body: Body): boolean {
  const { cell, rings, min, max, shadow } = cls.of
  _up.copy(_here).normalize()
  // A grid fixed to the body: on the cube face you are over (as the terrain's quadtree),
  // cells of the two other body-fixed coordinates; so every rock has a permanent place.
  const a = [Math.abs(_up.x), Math.abs(_up.y), Math.abs(_up.z)]
  const k = a[0] > a[1] && a[0] > a[2] ? 0 : a[1] > a[2] ? 1 : 2
  const [ui, vi] = k === 0 ? [1, 2] : k === 1 ? [0, 2] : [0, 1]
  const sign = Math.sign(_up.getComponent(k))
  const gx = Math.round(_here.getComponent(ui) / cell), gy = Math.round(_here.getComponent(vi) / cell)
  const high = _here.length() - body.terrain.radiusAt(_up.x, _up.y, _up.z) > 60 * cell // far above, they are less than a pixel
  const share = quality().rocks
  const key = high ? 'none' : `${k}${sign},${gx},${gy},${share}`
  if (key === cls.anchor) return false
  cls.anchor = key
  const count = cls.meshes.map(() => 0)
  if (!high) {
    const buildings = game.runner ? buildingsOn(game.runner.world, body.id) : []
    // Rocks are placed relative to the meshes' own position (near you), so their numbers stay small.
    const origin = body.terrain.surfacePoint(_up.x, _up.y, _up.z)
    const R2 = body.radius ** 2, rgb = [0, 0, 0]
    const each = DENSITY * (min ** -SLOPE - max ** -SLOPE) * cell ** 2
    for (const m of cls.meshes) m.position.copy(origin)
    for (let i = -rings; i <= rings; i++) for (let j = -rings; j <= rings; j++) {
      const cx = gx + i, cy = gy + j
      const rng = seedRandom(`rocks:${body.id}:${min}:${k}${sign}:${cx}:${cy}`)
      // Rocks lie in clusters, where a block has fallen apart: cells hold from none to twice the mean.
      const n = Math.floor(each * 2 * rng() + rng())
      for (let r = 0; r < n; r++) {
        const U = (cx + rng() - 0.5) * cell, V = (cy + rng() - 0.5) * cell
        // Size from N(>D) ∝ D^-2.5 between min and max (inverse transform).
        const D = (min ** -SLOPE - rng() * (min ** -SLOPE - max ** -SLOPE)) ** (-1 / SLOPE)
        const turn = 2 * Math.PI * rng(), tilt = 0.5 * rng(), wide = 0.8 + 0.4 * rng(), deep = 0.8 + 0.4 * rng(), flat = 0.55 + 0.4 * rng()
        const shape = Math.floor(rng() * SHAPES), tone = 0.8 + 0.4 * rng(), bare = rng()
        if (rng() > share || count[shape] >= cls.meshes[shape].instanceMatrix.count) continue
        // Dropped onto the true surface; not under a building or its steps.
        _dir.setComponent(ui, U).setComponent(vi, V).setComponent(k, sign * Math.sqrt(Math.max(0, R2 - U * U - V * V))).normalize()
        body.terrain.surfacePoint(_dir.x, _dir.y, _dir.z, _p)
        if (buildings.some(bd => onFootprint(bd, _p))) continue
        surfaceColor(body.terrain, _dir.x, _dir.y, _dir.z, _p.length() - body.radius, 0.4 * bare, rgb)
        _q.setFromUnitVectors(Y, _dir).multiply(_t.setFromAxisAngle(Y, turn)).multiply(_t.setFromAxisAngle(_s.set(1, 0, 0), tilt))
        _s.set(D * wide, D * flat, D * deep)
        // A third of it sunk in the ground.
        _p.addScaledVector(_dir, 0.12 * D).sub(origin)
        const m = cls.meshes[shape], at = count[shape]++
        m.setMatrixAt(at, _m.compose(_p, _q, _s))
        m.setColorAt(at, _c.setRGB(rgb[0] * tone, rgb[1] * tone, rgb[2] * tone))
      }
    }
  }
  cls.meshes.forEach((m, s) => {
    m.count = count[s]
    m.instanceMatrix.needsUpdate = true
    if (m.instanceColor) m.instanceColor.needsUpdate = true
  })
  if (shadow) renderer.shadowsChanged(true)
  return true
}

/** Is a body-fixed point under the foundation or steps of a building (with a margin)? */
function onFootprint(b: Building, p: THREE.Vector3): boolean {
  toLocal(b, p, _l)
  const h = Math.hypot(_l.x, _l.z)
  return b.rings.some(r => r.part === 'foundation' && h < r.r1 + 0.5) || b.boxes.some(x => x.part === 'step'
    && Math.abs(_l.x - x.c[0]) < x.h[0] + 0.5 && Math.abs(_l.z - x.c[2]) < x.h[2] + 0.5)
}
