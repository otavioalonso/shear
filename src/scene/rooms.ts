import * as THREE from 'three'
import { DEG } from '../sim/astro/constants'
import { toFixed, type Building } from '../sim/observatory'
import { pointingOf, type Structure, type WorldState } from '../sim/world'
import { MAT, domeLit } from './buildingMaterials'
import { game } from './game'
import { SUN_INTENSITY, luxToIntensity, nitsToRadiance } from './light'
import { LIT } from './render/lit'
import { renderer } from './render/state'
import { style } from './style'
import { PANEL_HALF, roomPlan, type RoomLight } from './roomLight'

/** Luminance of the control room's ceiling panels, cd/m²: that of office lighting, and about 300 lux on the floor (roomLight.test.ts). */
export const PANEL_NITS = 3000
/** Work lights under the domes: flux of each lamp, lumens (its candela over its cone's solid angle, faded at the edge). */
const FLOOD_LUMENS = { big: 9000 * 2 * Math.PI * (1 - Math.cos(0.7)), small: 800 * 2 * Math.PI * (1 - Math.cos(0.75)) }
/** Mean albedo inside a dome: grey walls, floor and steel. */
const DOME_ALBEDO = 0.3

const lin = (m: THREE.MeshStandardMaterial) => [m.color.r, m.color.g, m.color.b]
/** The dome nearest you: its centre (body-fixed), radius, what can be seen in it, and body-fixed → its building's local frame. */
export const dome = { centre: new THREE.Vector3(), radius: 0, state: '', toLocal: new THREE.Matrix4() }
let pointed = ''

let baked: { key: string, worker: Worker | null } | null = null

function texture3(data: Uint8Array | Float32Array, [w, h, d]: [number, number, number]): THREE.Data3DTexture {
  const half = data instanceof Float32Array
  const t = new THREE.Data3DTexture(half ? Uint16Array.from(data, v => THREE.DataUtils.toHalfFloat(v)) : data as Uint8Array<ArrayBuffer>, w, h, d)
  t.format = THREE.RGBAFormat
  t.type = half ? THREE.HalfFloatType : THREE.UnsignedByteType
  t.minFilter = t.magFilter = THREE.LinearFilter
  t.needsUpdate = true
  return t
}

/** Work out the control room's light, once for each building that has one, in a worker. */
function bake(id: string, b: Building) {
  const key = `${id}:${b.origin.join()}`
  if (baked?.key === key || typeof Worker === 'undefined') return
  baked?.worker?.terminate()
  const plan = roomPlan(b, { floor: lin(MAT.floor), wall: lin(MAT.lining), ceiling: lin(MAT.ceiling), pier: lin(MAT.pier), desk: lin(MAT.desk), rack: lin(MAT.rack), step: lin(MAT.stair) })
  if (!plan) return
  const worker = new Worker(new URL('./roomLight.worker.ts', import.meta.url), { type: 'module' })
  baked = { key, worker }
  worker.onmessage = e => {
    const r = e.data as RoomLight
    for (const u of [LIT.uRoomSees, LIT.uRoomBounce, LIT.uRoomFlow]) u.value?.dispose()
    LIT.uRoomSees.value = texture3(r.sees, r.seesSize)
    LIT.uRoomBounce.value = texture3(r.bounce, r.bounceSize)
    LIT.uRoomFlow.value = texture3(r.flow, r.bounceSize)
    plan.panels.forEach((p, i) => LIT.uPanels.value[i].set(p.x, plan.y1 - 0.02, p.z, p.turn))
    LIT.uPanelHalf.value.set(...PANEL_HALF)
    worker.terminate()
  }
  worker.postMessage(plan)
}

/**
 * Light for the rooms of the building nearest you (once a frame).
 *
 * A dome is close to an integrating sphere: light in it is reflected so
 * often, from all sides, that what has bounced is nearly even, and it is
 * E = Φ ρ / (A (1 − ρ)) for a flux Φ let in, mean albedo ρ and inner area A.
 * Its flux is the work lights', and by day the sunlight that falls through
 * the slit.
 */
export function lightRooms(world: WorldState, s: Structure | null): void {
  const b = s?.building
  dome.radius = 0
  if (!s || !b) { LIT.uControl.value.set(0, 0, 0); LIT.uDome.value.set(0, 0, 0); return }
  const control = b.rooms.find(r => r.id === 'control'), hall = b.rooms.find(r => r.id === 'dome')
  if (control) bake(s.id, b)
  LIT.uControl.value.set(control && LIT.uRoomSees.value ? control.r + 0.05 : 0, control ? control.y0 - 0.1 : 0, control?.y1 ?? 0)
  LIT.uPanelColor.value.setRGB(1, 0.93, 0.82).multiplyScalar(b.powered ? nitsToRadiance(PANEL_NITS) : 0)
  if (!hall || !b.dome) { LIT.uDome.value.set(0, 0, 0); return }
  LIT.uDome.value.set(hall.r + 0.02, hall.y0 + (control ? 0.3 : -0.1), b.dome.y)
  const R = b.dome.r0, wall = b.dome.y - hall.y0
  const area = 2 * Math.PI * R * R + 2 * Math.PI * R * wall + Math.PI * R * R
  // When the telescope or the dome has turned a fifth of a degree, their shadows have moved.
  const at = pointingOf(world, s, game.renderTime), lit = domeLit(world, s.id)
  const now = at ? `${s.id} ${at.dir.map(x => Math.round(x * 300)).join()} ${Math.round(at.slit * 300)}` : ''
  if (now !== pointed) { pointed = now; renderer.shadowsChanged(true) }
  toFixed(b, [0, b.dome.y, 0], dome.centre)
  dome.toLocal.makeBasis(_x.set(...b.x), _y.set(...b.y), _z.set(...b.z)).setPosition(_o.set(...b.origin)).invert()
  dome.radius = R
  dome.state = `${now} ${lit} ${Math.round(game.sunAltitude * 2)}`
  const lamps = lit ? 2 * (b.plan === 'small' ? FLOOD_LUMENS.small : FLOOD_LUMENS.big) * luxToIntensity() : 0
  // The slit seen from the Sun: its width by its length across the rays, for the part turned to it.
  let sun = 0
  const slit = at?.slit ?? 0
  if (game.sunAltitude > 0) {
    const up = game.sunAltitude * DEG
    _sun.copy(game.sunFixed)
    const az = Math.atan2(_sun.dot(_a.set(...b.x)), _sun.dot(_a.set(...b.z)))
    // The slit is an arc in the plane of its azimuth, from the sill over the top; rays in that plane fall straight in.
    const inPlane = Math.hypot(Math.sin(up), Math.cos(up) * Math.cos(az - slit)), facing = Math.max(0, Math.cos(az - slit)) * Math.cos(up) + Math.sin(up)
    sun = SUN_INTENSITY * 2 * b.dome.slit * R * inPlane * Math.min(1, facing)
  }
  LIT.uDomeLight.value.setRGB(1, 0.93, 0.85).multiplyScalar(lamps).add(_c.setRGB(sun, sun, sun)).multiplyScalar(DOME_ALBEDO / (area * (1 - DOME_ALBEDO))).addScalar(style().nightLight * 0.3)
}
const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3(), _o = new THREE.Vector3()
const _sun = new THREE.Vector3(), _a = new THREE.Vector3(), _c = new THREE.Color()
