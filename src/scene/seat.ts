import * as THREE from 'three'
import { toBodyFixed, toInertial, type Body } from '../sim/body'

/**
 * Sitting at a control-room console: where its two monitors are, and the
 * link between their faces in the 3D scene and the DOM panels drawn onto
 * them (ui/ConsoleSeat.tsx). The panels are real, interactive HTML, warped
 * each frame by a perspective transform onto the four projected corners of
 * their monitor's face, so you read and click the screens in the room.
 */

/** A console's monitors, relative to its desk top (Building.tsx draws them; the seat looks at them). */
export const MONITORS = [
  { pos: [-0.68, 0.42, -0.15] as [number, number, number], yaw: 0.12, pitch: -0.08 },
  { pos: [0.68, 0.42, -0.15] as [number, number, number], yaw: -0.12, pitch: -0.08 },
]
/** The glowing part of a monitor, m. */
export const FACE = { width: 1.04, height: 0.64 }
/** CSS size of a panel drawn on a face: the same aspect, about 650 px wide on a 720p view. */
export const PANEL = { width: 676, height: 416 }
/** How far in front of a monitor your eyes are when you sit and turn to it, m. */
export const VIEW_DISTANCE = 0.78

export const seatDom = {
  /** The seated console's two monitor faces (set by Building.tsx while you sit). */
  faces: [null, null] as (THREE.Object3D | null)[],
  /** The two DOM panels (set by ConsoleSeat.tsx). */
  panels: [null, null] as (HTMLElement | null)[],
}

const _c = new THREE.Vector3()

/**
 * The CSS transform that maps a W × H element onto the quadrilateral p
 * (top-left, top-right, bottom-right, bottom-left, in px): the projective
 * map of the unit square onto a quad (Heckbert 1989, "Fundamentals of
 * texture mapping and image warping", §2.2.3), scaled to the element.
 */
export function quadTransform(p: { x: number, y: number }[], W: number, H: number): string {
  const [p0, p1, p2, p3] = p
  const dx1 = p1.x - p2.x, dx2 = p3.x - p2.x, dx3 = p0.x - p1.x + p2.x - p3.x
  const dy1 = p1.y - p2.y, dy2 = p3.y - p2.y, dy3 = p0.y - p1.y + p2.y - p3.y
  const den = dx1 * dy2 - dx2 * dy1
  const g = den ? (dx3 * dy2 - dx2 * dy3) / den : 0
  const h = den ? (dx1 * dy3 - dx3 * dy1) / den : 0
  const a = p1.x - p0.x + g * p1.x, b = p3.x - p0.x + h * p3.x, c = p0.x
  const d = p1.y - p0.y + g * p1.y, e = p3.y - p0.y + h * p3.y, f = p0.y
  // (u, v) = (x / W, y / H): divide the u and v columns.
  return `matrix3d(${a / W},${d / W},0,${g / W},${b / H},${e / H},0,${h / H},0,0,1,0,${c},${f},0,1)`
}

const CORNERS = [[-1, 1], [1, 1], [1, -1], [-1, -1]]

/** Place each panel over its monitor face as the camera sees it now; hide it if the face is behind you. */
export function projectPanels(camera: THREE.Camera, width: number, height: number) {
  camera.updateMatrixWorld()
  for (let k = 0; k < 2; k++) {
    const face = seatDom.faces[k], panel = seatDom.panels[k]
    if (!panel) continue
    if (!face) { panel.style.visibility = 'hidden'; continue }
    face.updateWorldMatrix(true, false)
    const pts: { x: number, y: number }[] = []
    let behind = false
    for (const [sx, sy] of CORNERS) {
      _c.set((sx * FACE.width) / 2, (sy * FACE.height) / 2, 0).applyMatrix4(face.matrixWorld)
      // In front of the camera? (Its view axis is −z in camera space.)
      if (_c.clone().applyMatrix4(camera.matrixWorldInverse).z > -0.05) behind = true
      _c.project(camera)
      pts.push({ x: ((_c.x + 1) / 2) * width, y: ((1 - _c.y) / 2) * height })
    }
    panel.style.visibility = behind ? 'hidden' : 'visible'
    if (!behind) panel.style.transform = quadTransform(pts, PANEL.width, PANEL.height)
  }
}

/**
 * Where your eyes go when you sit and face monitor `k`, and what they look
 * at (world), at world time t. The monitor turns with the body, whose
 * surface moves at about 200 m/s here: the body's group (Planet.tsx) is
 * turned to time t first, or the eye would trail the room by a frame's
 * worth of spin (metres).
 */
export function seatView(k: 0 | 1, t: number, eye: THREE.Vector3, look: THREE.Vector3): boolean {
  const face = seatDom.faces[k]
  if (!face) return false
  for (let o: THREE.Object3D | null = face; o; o = o.parent) {
    const spin = o.userData.spinAt as ((t: number) => number) | undefined
    if (spin) { o.rotation.set(0, spin(t), 0); break }
  }
  face.updateWorldMatrix(true, false)
  face.getWorldPosition(look)
  const normal = new THREE.Vector3(0, 0, 1).transformDirection(face.matrixWorld)
  eye.copy(look).addScaledVector(normal, VIEW_DISTANCE)
  return true
}

/** How fast the eyes close on the seat, 1/s: about a third of a second to get there. */
const GLIDE = 8

/**
 * The glide from where you stood to the seat's view, and from one monitor to
 * the other. It is worked out in the body-fixed frame, in which the room
 * stands still: in the inertial one the room moves at some 200 m/s, and
 * eyes closing on it by a share of the distance each frame would trail
 * v / GLIDE = 25 m behind for as long as you sat.
 */
export class Glide {
  private eye = new THREE.Vector3()
  private look = new THREE.Vector3()
  private to = new THREE.Vector3()

  /** Begin from this view (inertial, at world time t). */
  start(body: Body, t: number, eye: THREE.Vector3, look: THREE.Vector3) {
    toBodyFixed(body, t, eye, this.eye)
    toBodyFixed(body, t, look, this.look)
  }

  /** `dt` s later, at world time t: `eye` and `look` hold the seat's view (inertial) and are given the view on the way to it. */
  step(body: Body, t: number, dt: number, eye: THREE.Vector3, look: THREE.Vector3) {
    const k = 1 - Math.exp(-GLIDE * dt)
    toInertial(body, t, this.eye.lerp(toBodyFixed(body, t, eye, this.to), k), eye)
    toInertial(body, t, this.look.lerp(toBodyFixed(body, t, look, this.to), k), look)
  }
}
