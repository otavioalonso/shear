import { useMemo, useRef, type RefObject } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'

import type { Pointing } from '../sim/mount'
import { SMALL_DOME, type Building } from '../sim/observatory'
import { Bars } from './Bars'
import { MAT } from './buildingMaterials'
import { polarFrame, usePolarAngles } from './equatorial'
import { barMatrix } from './shapes'

/**
 * The 0.9-metre telescope: a Cassegrain on a fork, on a concrete-filled
 * steel pier. An f/2.4 primary mirror in a closed cell, a 0.36 m secondary
 * 1.4 m in front of it that sends the light back through the hole in the
 * primary to the camera behind (6.75 m of focal length in a tube of two:
 * content/instruments/cassegrain-09.ts), a light baffle round the hole, and
 * an open truss between, so the tube cools with the night air.
 *
 * The fork turns about the polar axis, the tube between its arms in
 * declination.
 */
const TUBE_R = 0.56         // m, outside of the mirror cell and the top ring
const MIRROR_Z = -0.62      // m along the tube from the declination axis
const TOP_Z = 0.84          // m: the secondary, 1.46 m in front
const ARM = 0.74            // m from the tube's axis to the middle of each fork arm
const BASE = 1.36           // m below the crossing of the axes, along the polar axis: the fork's base

export default function SmallTelescope({ mount, floor, pointing }: {
  mount: NonNullable<Building['mount']>, floor: number, pointing: RefObject<Pointing | null>,
}) {
  const frame = useMemo(() => polarFrame(mount.pole), [mount])
  const yoke = useRef<THREE.Group>(null)
  const tube = useRef<THREE.Group>(null)
  const angles = usePolarAngles(frame, pointing)
  useFrame(() => {
    if (!yoke.current || !tube.current) return
    yoke.current.rotation.z = angles.current.hour
    tube.current.rotation.x = -angles.current.dec
  })

  const { truss, vanes, wedge } = useMemo(() => {
    const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
    const at = (a: number, r: number, z: number) => V(r * Math.cos(a), r * Math.sin(a), z)
    const truss: THREE.Matrix4[] = [], q = Math.PI / 4
    for (let i = 0; i < 8; i++) truss.push(barMatrix(at(i * q, TUBE_R - 0.04, 0.17), at((i + (i % 2 ? -1 : 1)) * q, TUBE_R - 0.04, TOP_Z - 0.08), 0.018))
    const vanes = [0, 1, 2, 3].map(i => barMatrix(at(i * 2 * q + q, 0.14, TOP_Z + 0.02), at(i * 2 * q + q, TUBE_R - 0.03, TOP_Z + 0.02), 0.008))
    // The wedge: from the top of the pier up to the bearing of the polar axis.
    const foot = V(0, floor + 1.5, 0)
    const bearing = V(...mount.pivot).addScaledVector(V(...mount.pole), -BASE - 0.1)
    return { truss, vanes, wedge: barMatrix(foot, bearing, 0.3) }
  }, [mount, floor])

  // Facing up the tube, with the hole the light comes back through.
  const mirror = useMemo(() => new THREE.LatheGeometry(
    Array.from({ length: 9 }, (_, i) => 0.45 - (0.33 * i) / 8).map(r => new THREE.Vector2(r, (r * r) / (4 * 2.16))), 48).rotateX(Math.PI / 2), [])
  // Half metal, as the big mirror: reflections of the dome are not drawn.
  const silver = useMemo(() => new THREE.MeshStandardMaterial({ color: '#eef2f4', metalness: 0.45, roughness: 0.22 }), [])
  const across: [number, number, number] = [Math.PI / 2, 0, 0]
  return (
    <group>
      <Bars matrices={[wedge]} material={MAT.mount} />
      <mesh position={[0, floor + 1.5, 0]} material={MAT.steel} castShadow receiveShadow><cylinderGeometry args={[SMALL_DOME.pier + 0.06, SMALL_DOME.pier + 0.06, 0.1, 36]} /></mesh>
      <group position={mount.pivot} quaternion={frame}>
        <mesh position={[0, 0, -BASE - 0.08]} rotation={across} material={MAT.steel} castShadow><cylinderGeometry args={[0.4, 0.4, 0.14, 36]} /></mesh>
        <group ref={yoke}>
          <mesh position={[0, 0, -BASE + 0.08]} material={MAT.mount} castShadow receiveShadow><boxGeometry args={[2 * ARM + 0.2, 0.55, 0.18]} /></mesh>
          {[-1, 1].map(s => (
            <group key={s}>
              <mesh position={[s * ARM, 0, -BASE / 2 + 0.06]} material={MAT.mount} castShadow receiveShadow><boxGeometry args={[0.18, 0.44, BASE + 0.14]} /></mesh>
              <mesh position={[s * ARM, 0, 0.04]} rotation={[0, 0, Math.PI / 2]} material={MAT.mount} castShadow><cylinderGeometry args={[0.24, 0.24, 0.22, 32]} /></mesh>
              <mesh position={[s * (ARM + 0.13), 0, 0.04]} rotation={[0, 0, Math.PI / 2]} material={MAT.steel} castShadow><cylinderGeometry args={[0.15, 0.15, 0.08, 24]} /></mesh>
            </group>
          ))}
          <group ref={tube}>
            {/* The cell, open to the front; the band the axles hold. */}
            <mesh position={[0, 0, -0.27]} rotation={across} material={MAT.tube} castShadow receiveShadow><cylinderGeometry args={[TUBE_R, TUBE_R, 0.9, 48, 1, true]} /></mesh>
            <mesh position={[0, 0, -0.27]} rotation={across} material={MAT.dark}><cylinderGeometry args={[TUBE_R - 0.03, TUBE_R - 0.03, 0.88, 48, 1, true]} /></mesh>
            <mesh position={[0, 0, 0.17]} material={MAT.accent}><torusGeometry args={[TUBE_R - 0.01, 0.025, 10, 60]} /></mesh>
            <mesh position={[0, 0, -0.76]} rotation={across} material={MAT.tube} castShadow><cylinderGeometry args={[TUBE_R, TUBE_R - 0.08, 0.1, 48]} /></mesh>
            <mesh geometry={mirror} position={[0, 0, MIRROR_Z]} material={silver} receiveShadow />
            <mesh position={[0, 0, MIRROR_Z + 0.24]} rotation={across} material={MAT.dark} castShadow><cylinderGeometry args={[0.07, 0.11, 0.5, 24, 1, true]} /></mesh>
            <Bars matrices={truss} material={MAT.tube} />
            <mesh position={[0, 0, TOP_Z]} material={MAT.tube} castShadow><torusGeometry args={[TUBE_R - 0.03, 0.045, 10, 60]} /></mesh>
            <Bars matrices={vanes} material={MAT.dark} />
            <mesh position={[0, 0, TOP_Z + 0.06]} rotation={across} material={MAT.cage} castShadow><cylinderGeometry args={[0.18, 0.18, 0.24, 32]} /></mesh>
            {/* The camera in its cooled housing, behind the mirror. */}
            <mesh position={[0, 0, -0.87]} rotation={across} material={MAT.steel} castShadow><cylinderGeometry args={[0.17, 0.2, 0.14, 28]} /></mesh>
            <mesh position={[0, 0, -1.03]} material={MAT.accent} castShadow><boxGeometry args={[0.24, 0.24, 0.2]} /></mesh>
            {/* The finder, a small refractor along the tube. */}
            <mesh position={[0, TUBE_R + 0.09, -0.2]} rotation={across} material={MAT.dark} castShadow><cylinderGeometry args={[0.05, 0.04, 0.6, 16]} /></mesh>
          </group>
        </group>
      </group>
    </group>
  )
}
