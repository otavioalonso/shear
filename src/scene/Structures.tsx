import { useEffect, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'

import { NOBODY, type Structure } from '../sim/world'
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
      {list.map(s => (s.condition ? <Derelict key={s.id} structure={s} /> : <Telescope key={s.id} structure={s} />))}
      {list.filter(s => s.building).map(s => <Building key={`${s.id}-building`} structure={s} />)}
    </>
  )
}

/** Orientation that stands a model's +Y on the ground at its site. */
function standing(structure: Structure) {
  const site = new THREE.Vector3(...structure.site)
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), site.clone().normalize())
  return { site, q }
}

/**
 * The abandoned telescope: a squat pier, a fork mount with the camera left
 * pointing low, a radioisotope generator with cooling fins, and the beacon's
 * whip antenna, whose lamp blinks until someone claims it. Dusty until
 * cleaned.
 */
function Derelict({ structure }: { structure: Structure }) {
  const { site, q } = standing(structure)
  const lamp = useRef<THREE.MeshBasicMaterial>(null)
  const calling = structure.owner === NOBODY
  const dusty = (structure.condition?.dust ?? 0) > 0
  useFrame(() => {
    // One flash a second, a fifth of a second long, in world time.
    if (lamp.current) lamp.current.color.setRGB(calling && game.renderTime % 1 < 0.2 ? 6 : 0.15, 0.05, 0.03)
  })
  const metal = { color: '#8d8a84', metalness: 0.5, roughness: 0.7 }
  return (
    <group position={site} quaternion={q}>
      {/* pier and base plate */}
      <mesh position={[0, 0.05, 0]} receiveShadow castShadow>
        <cylinderGeometry args={[0.55, 0.6, 0.1, 20]} />
        <meshStandardMaterial color="#6f6a64" roughness={0.95} />
      </mesh>
      <mesh position={[0, 0.65, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[0.16, 0.2, 1.1, 14]} />
        <meshStandardMaterial {...metal} />
      </mesh>
      {/* fork */}
      {[-1, 1].map(side => (
        <mesh key={side} position={[side * 0.16, 1.4, 0]} castShadow>
          <boxGeometry args={[0.04, 0.4, 0.1]} />
          <meshStandardMaterial {...metal} />
        </mesh>
      ))}
      {/* the camera, left tilted towards the horizon; a lens hood at the front */}
      <group position={[0, 1.5, 0]} rotation={[1.15, 0.4, 0]}>
        <mesh castShadow>
          <cylinderGeometry args={[0.09, 0.1, 0.42, 18]} />
          <meshStandardMaterial color={dusty ? '#b29a86' : '#2a2d33'} metalness={0.3} roughness={dusty ? 0.95 : 0.45} />
        </mesh>
        <mesh position={[0, 0.25, 0]}>
          <cylinderGeometry args={[0.11, 0.1, 0.1, 18, 1, true]} />
          <meshStandardMaterial color={dusty ? '#a8907c' : '#15171b'} side={THREE.DoubleSide} roughness={0.9} />
        </mesh>
        <mesh position={[0, 0.215, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <circleGeometry args={[0.085, 24]} />
          <meshStandardMaterial color={dusty ? '#9c8574' : '#0c1a2a'} metalness={dusty ? 0 : 0.9} roughness={dusty ? 1 : 0.05} />
        </mesh>
      </group>
      {/* radioisotope generator with fins */}
      <group position={[0.9, 0.3, 0.3]}>
        <mesh castShadow receiveShadow>
          <cylinderGeometry args={[0.14, 0.14, 0.5, 12]} />
          <meshStandardMaterial color="#5a5752" metalness={0.6} roughness={0.5} />
        </mesh>
        {[0, 1, 2, 3, 4, 5].map(i => (
          <mesh key={i} rotation={[0, (i * Math.PI) / 3, 0]} position={[0, 0, 0]} castShadow>
            <boxGeometry args={[0.5, 0.45, 0.015]} />
            <meshStandardMaterial color="#6c6862" metalness={0.6} roughness={0.5} />
          </mesh>
        ))}
      </group>
      {/* beacon antenna and lamp */}
      <mesh position={[-0.45, 1.1, -0.3]} castShadow>
        <cylinderGeometry args={[0.008, 0.012, 2.2, 6]} />
        <meshStandardMaterial {...metal} />
      </mesh>
      <mesh position={[-0.45, 2.22, -0.3]}>
        <sphereGeometry args={[0.035, 10, 8]} />
        <meshBasicMaterial ref={lamp} toneMapped={false} />
      </mesh>
    </group>
  )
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
