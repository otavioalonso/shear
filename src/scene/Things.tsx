import { useEffect, useMemo } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { PACK_RADIUS, lonePosition } from '../sim/lone-pack'
import type { Body } from '../sim/body'
import { load } from '../sim/vec'
import { worldTime } from '../sim/world'
import { game } from './game'
import { nitsToRadiance } from './light'
import { addLamp } from './render/lamps'
import { SHADOW_LAYER } from './render/shadows'

/**
 * Things that lie about: a camera's chip, in the open carrier it is shipped
 * in (a 2k × 4k CCD of 15 µm pixels is 3 × 6 cm; the carrier is as big as a
 * lunch box, and has a lamp so that it is found). One in a jetpack's claw
 * hangs under it.
 */
export default function Things({ body }: { body: Body }) {
  const { root, chips } = useMemo(() => {
    const root = new THREE.Group()
    const chips = Object.values(game.runner?.world.things ?? {}).filter(x => x.bodyId === body.id).map(x => {
      const o = new THREE.Group(), lamp = new THREE.MeshStandardMaterial({ color: '#ffb45a', roughness: 0.4 })
      const add = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => { const q = new THREE.Mesh(g, m); q.position.set(x, y, z); q.layers.enable(SHADOW_LAYER); o.add(q) }
      add(new THREE.BoxGeometry(0.3, 0.05, 0.22), new THREE.MeshStandardMaterial({ color: '#d9603b', roughness: 0.5 }))
      add(new THREE.BoxGeometry(0.2, 0.02, 0.13), new THREE.MeshStandardMaterial({ color: '#c9a24a', roughness: 0.3, metalness: 0.9 }), 0, 0.03, 0)
      // Silicon under its antireflection coat: dark blue.
      add(new THREE.BoxGeometry(0.15, 0.01, 0.09), new THREE.MeshStandardMaterial({ color: '#1b2f6b', roughness: 0.12, metalness: 0.6 }), 0, 0.044, 0)
      for (const s of [-1, 1]) add(new THREE.SphereGeometry(0.018, 14, 10), lamp, s * 0.13, 0.04, 0.085)
      root.add(o)
      return { id: x.id, o, lamp }
    })
    return { root, chips }
  }, [body])
  useEffect(() => {
    const off = chips.map(c => addLamp({ at: c.o, candela: () => (c.o.visible ? 2 : 0), color: new THREE.Color(1, 0.6, 0.25), zone: 'anywhere' }))
    return () => off.forEach(f => f())
  }, [chips])
  useFrame(() => {
    const world = game.runner?.world
    if (!world) return
    for (const { id, o, lamp } of chips) {
      const x = world.things[id], pack = Object.values(world.packs).find(p => p.holds === id)
      o.visible = !!x && x.owner === undefined
      if (!o.visible) continue
      if (pack?.out) lonePosition(pack, body, worldTime(world), o.position)!.addScaledVector(_up.copy(o.position).normalize(), 0.06 - PACK_RADIUS)
      else load(x.p, o.position)
      o.quaternion.setFromUnitVectors(Y, _up.copy(o.position).normalize())
      lamp.emissive.setRGB(1, 0.5, 0.12).multiplyScalar(nitsToRadiance(6000))
    }
  })
  return <primitive object={root} />
}
const Y = new THREE.Vector3(0, 1, 0), _up = new THREE.Vector3()
