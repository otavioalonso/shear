import * as THREE from 'three'
import { toInertial, type Body } from '../sim/body'
import type { Pack } from '../sim/pack'
import { load } from '../sim/vec'

/** How a jetpack stands on the ground, and where your eyes go to work on its board. In its own frame y is up, z towards whoever put it down, x to their right. */

/** m above its feet of the board's middle, and in front of the pack's own; and how far it leans back, rad. */
export const BOARD = { y: 0.78, z: 0.2, lean: 0.5 }
/** m from the board to your eyes: near enough to read. */
const EYES = 0.43

const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3(), _p = new THREE.Vector3()

/** The pack's frame, body-fixed. */
export function packMatrix(down: NonNullable<Pack['down']>, target: THREE.Matrix4): THREE.Matrix4 {
  load(down.p, _p)
  _y.copy(_p).normalize()
  load(down.facing, _z).addScaledVector(_y, -_z.dot(_y)).normalize()
  _x.crossVectors(_y, _z)
  return target.makeBasis(_x, _y, _z).setPosition(_p)
}

const _m = new THREE.Matrix4()
/** Eyes and what they look at (inertial, at world time t); false if the pack is not on the ground. */
export function boardView(pack: Pack | undefined, body: Body, t: number, eye: THREE.Vector3, look: THREE.Vector3): boolean {
  if (!pack?.down) return false
  packMatrix(pack.down, _m)
  look.set(0, BOARD.y, BOARD.z).applyMatrix4(_m)
  eye.set(0, BOARD.y + EYES * Math.sin(BOARD.lean), BOARD.z + EYES * Math.cos(BOARD.lean)).applyMatrix4(_m)
  toInertial(body, t, look, look)
  toInertial(body, t, eye, eye)
  return true
}
