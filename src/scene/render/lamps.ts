import * as THREE from 'three'
import { LAMP_TILES, LIT, MAX_LAMPS } from './lit'
import type { SpotShadow } from './shadows'
import { luxToIntensity } from '../light'

/**
 * The lamps of the scene. Components add theirs; each frame those that are
 * on and near enough to matter are handed to the materials (lit.ts). None
 * of them is a three.js light: those make every material work through all of
 * them, on or off, and recompile when their number changes.
 */
export interface Lamp {
  /** Where it is and points: its own −z axis (a spotlight) or nowhere in particular. */
  at: THREE.Object3D
  /** Luminous intensity now, cd. */
  candela: () => number
  color: THREE.Color
  /** Half angle of its cone, rad, and the fraction of it over which the edge fades; all round if absent. */
  angle?: number
  penumbra?: number
  /** Where it shines: outdoors, under the dome, or everywhere. */
  zone: 'outdoors' | 'dome' | 'anywhere'
  /** Casts shadows, out to this many metres (four lamps at most). */
  shadows?: number
}

const lamps = new Set<Lamp>()
export function addLamp(lamp: Lamp): () => void {
  lamps.add(lamp)
  return () => { lamps.delete(lamp) }
}

const ZONE = { outdoors: 0, dome: 2, anywhere: -1 }
const _p = new THREE.Vector3(), _d = new THREE.Vector3(), _q = new THREE.Quaternion()

/** Fill the lamp uniforms for this view, nearest first, and list the shadows wanted (`spots`, by tile, body-fixed). */
export function collectLamps(view: THREE.Matrix4, eye: THREE.Vector3, toFixed: THREE.Matrix4, spots: (SpotShadow | null)[]): void {
  const k = luxToIntensity()
  const on: { lamp: Lamp, cd: number, p: THREE.Vector3, d: number }[] = []
  for (const lamp of lamps) {
    const cd = lamp.candela()
    if (cd <= 0) continue
    const p = lamp.at.getWorldPosition(new THREE.Vector3()), d = p.distanceTo(eye)
    // Under a thousandth of the Sun's light at your distance and closer than you to nothing else you can see well.
    if (d > 60 && (cd * k) / (d * d) < 1e-6) continue
    on.push({ lamp, cd, p, d })
  }
  on.sort((a, b) => a.d - b.d)
  spots.fill(null)
  let tile = 0
  const n = Math.min(on.length, MAX_LAMPS)
  for (let i = 0; i < n; i++) {
    const { lamp, cd, p } = on[i]
    _d.set(0, 0, -1).applyQuaternion(lamp.at.getWorldQuaternion(_q))
    const shadows = lamp.shadows && lamp.angle && tile < LAMP_TILES ? tile++ : -1
    if (shadows >= 0) spots[shadows] = { position: p.clone().applyMatrix4(toFixed), direction: _d.clone().transformDirection(toFixed), angle: lamp.angle!, reach: lamp.shadows! }
    _p.copy(p).applyMatrix4(view)
    _d.transformDirection(view)
    LIT.uLampPos.value[i].set(_p.x, _p.y, _p.z, lamp.angle ? Math.cos(lamp.angle) : -2)
    LIT.uLampDir.value[i].set(_d.x, _d.y, _d.z, lamp.angle ? Math.cos(lamp.angle * (1 - (lamp.penumbra ?? 0))) : 1)
    LIT.uLampColor.value[i].set(lamp.color.r * cd * k, lamp.color.g * cd * k, lamp.color.b * cd * k, ZONE[lamp.zone])
    LIT.uLampTile.value[i] = shadows
  }
  LIT.uLampCount.value = n
}
