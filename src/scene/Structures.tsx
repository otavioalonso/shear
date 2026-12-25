import { useEffect, useState } from 'react'
import * as THREE from 'three'

import type { Structure } from '../sim/world'
import Building from './Building'
import { game } from './game'

/**
 * Structures on a body (telescopes for now), placed in body-fixed
 * coordinates: render them as children of the body's turning group.
 */
export default function Structures({ bodyId }: { bodyId: string }) {
  const [list, setList] = useState<Structure[]>([])
  useEffect(() => {
    // Redraw when structures come and go, change hands or get cleaned.
    let signature = ''
    const refresh = () => {
      const all = Object.values(game.runner?.world.structures ?? {}).filter(s => s.bodyId === bodyId)
      const sig = all.map(s => `${s.id}|${s.owner}|${s.condition?.dust ?? ''}|${s.building?.powered ?? ''}`).join(';')
      if (sig === signature) return
      signature = sig
      setList(all.map(s => ({ ...s, condition: s.condition && { ...s.condition }, building: s.building && { ...s.building } })))
    }
    refresh()
    const id = window.setInterval(refresh, 300)
    return () => window.clearInterval(id)
  }, [bodyId])
  return (
    <>
      {list.map(s => (s.building ? <Building key={s.id} structure={s} /> : <Telescope key={s.id} structure={s} />))}
    </>
  )
}

/** Orientation that stands a model's +Y on the ground at its site. */
function standing(structure: Structure) {
  const site = new THREE.Vector3(...structure.site)
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), site.clone().normalize())
  return { site, q }
}

function Telescope({ structure }: { structure: Structure }) {
  const { site, q } = standing(structure)
  return (
    <group position={site} quaternion={q}>
      {/* tripod */}
      {[0, 1, 2].map(i => {
        const a = (i * 2 * Math.PI) / 3
        return (
          <mesh key={i} position={[0.35 * Math.cos(a), 0.55, 0.35 * Math.sin(a)]}
            rotation={[Math.sin(a) * 0.35, 0, -Math.cos(a) * 0.35]}>
            <cylinderGeometry args={[0.025, 0.025, 1.15, 6]} />
            <meshStandardMaterial color="#9a9fa6" metalness={0.6} roughness={0.4} />
          </mesh>
        )
      })}
      {/* mount and camera */}
      <mesh position={[0, 1.15, 0]}>
        <boxGeometry args={[0.18, 0.18, 0.18]} />
        <meshStandardMaterial color="#30343a" metalness={0.5} roughness={0.5} />
      </mesh>
      <mesh position={[0, 1.35, 0.05]} rotation={[0.5, 0, 0]}>
        <cylinderGeometry args={[0.06, 0.07, 0.32, 16]} />
        <meshStandardMaterial color="#1c1f24" metalness={0.3} roughness={0.6} />
      </mesh>
    </group>
  )
}
