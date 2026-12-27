import * as THREE from 'three'
import type { Part } from '../sim/observatory'
import type { WorldState } from '../sim/world'
import { luxToIntensity } from './light'

/** Materials of the observatory, and the light that bounces about inside it. */

const std = (color: string, roughness: number, metalness = 0, more: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness, ...more })

/** Seams of the dome's plates: lines across and along, and faint differences from plate to plate. */
function plates(): THREE.Texture | null {
  if (typeof document === 'undefined') return null
  const c = document.createElement('canvas')
  c.width = c.height = 1024
  const g = c.getContext('2d')!
  g.fillStyle = '#fff'
  g.fillRect(0, 0, 1024, 1024)
  const nx = 24, ny = 24
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) {
      // A fixed scatter, so the dome looks the same every time.
      const k = 0.93 + 0.07 * Math.abs(Math.sin(12.9898 * i + 78.233 * j) * 43758.5453 % 1)
      g.fillStyle = `rgb(${255 * k},${255 * k},${252 * k})`
      g.fillRect((i * 1024) / nx, (j * 1024) / ny, 1024 / nx, 1024 / ny)
    }
  }
  g.strokeStyle = 'rgba(70,72,78,0.55)'
  g.lineWidth = 1.6
  g.beginPath()
  for (let i = 0; i <= nx; i++) { g.moveTo((i * 1024) / nx, 0); g.lineTo((i * 1024) / nx, 1024) }
  for (let j = 0; j <= ny; j++) { g.moveTo(0, (j * 1024) / ny); g.lineTo(1024, (j * 1024) / ny) }
  g.stroke()
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}

export const MAT = {
  concrete: std('#8b8175', 0.95),
  tower: std('#efe6d6', 0.8),
  dome: std('#f7f5ef', 0.5, 0.1, { map: plates() }),
  domeEdge: std('#c9c6bd', 0.6, 0.2),
  arch: std('#e6e2d8', 0.6, 0.1),
  accent: std('#d9603b', 0.6),
  steel: std('#6d7480', 0.5, 0.5),
  rail: std('#e8b04a', 0.55, 0.2),
  grating: std('#7d828a', 0.7, 0.4),
  // The control room.
  floor: std('#6f7884', 0.5, 0.05),
  lining: std('#d9d2c4', 0.85),
  ceiling: std('#f1eee8', 0.9),
  stair: std('#8f8a80', 0.85),
  pier: std('#a39a8b', 0.95),
  desk: std('#46505f', 0.5, 0.2),
  rack: std('#1d222b', 0.4, 0.5),
  glass: new THREE.MeshPhysicalMaterial({
    color: '#a9dcff', roughness: 0.05, metalness: 0, transparent: true, opacity: 0.22, depthWrite: false,
  }),
  // Under the dome: grey, so little light is thrown about (many real domes are painted dark or bare inside for it).
  domeInside: std('#9aa0a6', 0.9),
  observingFloor: std('#59606a', 0.8),
  mount: std('#2f628f', 0.5, 0.25),
  tube: std('#ece7dc', 0.55, 0.15),
  cage: std('#d9603b', 0.55, 0.1),
  crate: std('#b39468', 0.85),
  dark: std('#1c2026', 0.6, 0.3),
}

export const PARTS: Record<Part, THREE.Material> = {
  foundation: MAT.concrete, floor: MAT.floor, wall: MAT.lining, glass: MAT.glass, step: MAT.stair, desk: MAT.desk, rack: MAT.rack,
  pier: MAT.pier, pedestal: MAT.mount, catwalk: MAT.grating, rail: MAT.rail, crate: MAT.crate,
}
/** In the small dome everything stands under the dome, and takes its light from there. */
export const SMALL_PARTS: Partial<Record<Part, THREE.Material>> = {
  floor: MAT.observingFloor, desk: MAT.domeInside, pier: MAT.domeInside,
}
export const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1)

/**
 * Light that has bounced around a room. A real room is lit as much by its
 * walls and ceiling as by its lamps; three.js draws only direct light, so
 * the indirect part is added as a glow of the room's own surfaces when the
 * lamps are on: radiance ρ E / π for albedo ρ under illuminance E. In the
 * control room E is at the ratios lighting design aims for (EN 12464-1:
 * walls about half the illuminance of the work surfaces, the ceiling about
 * a third). Under the dome, two work lights of 7 klm or so in 3,000 m² of
 * grey wall and floor (albedo about 0.3): about 2 lux of bounce, drawn as 6
 * near the telescope. Interior faces only: the outside of the walls stays
 * lit by the Sun alone.
 */
const FILL: [THREE.MeshStandardMaterial, number][] = [
  [MAT.lining, 150], [MAT.ceiling, 100], [MAT.floor, 60], [MAT.desk, 120], [MAT.rack, 120], [MAT.pier, 130], [MAT.stair, 80],
]
const DOME_FILL = 6
const DOME = [MAT.domeInside, MAT.observingFloor, MAT.mount, MAT.tube, MAT.cage, MAT.crate]

/** Set the bounce light of the control room and of the dome (call once a frame, for the building nearest the player). */
export function setInteriorLight(control: boolean, dome: boolean): void {
  const k = luxToIntensity() / Math.PI
  for (const [m, lux] of FILL) m.emissive.copy(m.color).multiplyScalar(control ? lux * k : 0)
  for (const m of DOME) m.emissive.copy(m.color).multiplyScalar(dome ? DOME_FILL * k : 0)
}

/** Under the dome the work lights are on while nothing is being observed: they go out for every exposure and the turn before it. */
export function domeLit(world: WorldState | undefined, structureId: string): boolean {
  const s = world?.structures[structureId]
  if (!world || !s?.building?.powered) return false
  return !Object.values(world.jobs).some(j => j.structureId === structureId && j.endTick > world.tick)
}
