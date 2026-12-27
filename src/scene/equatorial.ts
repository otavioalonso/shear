import { useRef, type RefObject } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import type { Pointing } from '../sim/mount'
import type { Vec3 } from '../sim/vec'

/** Marks a group that turns on its own (mergeStatic.ts). */
export const MOVING = { moving: true }

/** The frame of an equatorial mount: z to the pole, y as near up as can be, x = y × z. */
export function polarFrame(pole: Vec3): THREE.Quaternion {
  const z = new THREE.Vector3(...pole)
  const y = new THREE.Vector3(0, 1, 0).addScaledVector(z, -z.y)
  if (y.lengthSq() < 1e-6) y.set(0, 0, 1)
  y.normalize()
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(y.clone().cross(z), y, z))
}

/** The mount's two angles this frame: its turn about the polar axis, and the tube's from the pole. */
export function usePolarAngles(frame: THREE.Quaternion, pointing: RefObject<Pointing | null>) {
  const angles = useRef({ hour: 0, dec: 0, set: false })
  useFrame((_, delta) => {
    if (!pointing.current) return
    const d = new THREE.Vector3(...pointing.current.dir).applyQuaternion(frame.clone().invert())
    // The yoke's turn that puts the tube's plane through d, and the tube's angle from the pole. Past six
    // hours from the meridian, the tube reaches it the other way, beyond the pole, and the yoke stays upright.
    let hour = Math.atan2(-d.x, d.y), dec = Math.acos(Math.max(-1, Math.min(1, d.z)))
    if (Math.abs(hour) > Math.PI / 2) { hour -= Math.sign(hour) * Math.PI; dec = -dec }
    const a = angles.current
    if (!a.set) Object.assign(a, { hour, dec, set: true })
    // Follow exactly, but ease through that change of sides rather than jump (about a second).
    const k = Math.min(1, delta * 3)
    a.hour += Math.abs(hour - a.hour) < 0.02 ? hour - a.hour : (hour - a.hour) * k
    a.dec += Math.abs(dec - a.dec) < 0.02 ? dec - a.dec : (dec - a.dec) * k
  })
  return angles
}
