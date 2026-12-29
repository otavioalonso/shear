import * as THREE from 'three'
import type { Part } from '../sim/observatory'
import type { WorldState } from '../sim/world'
import { patchBuilding } from './render/weather'

/** Materials of the observatory. How they are lit is in render/lit.ts, how they have aged in render/weather.ts. */

const std = (color: string, roughness: number, metalness = 0, more: THREE.MeshStandardMaterialParameters & { wear?: number, bump?: number, tile?: number } = {}) => {
  const { wear = 0.5, bump = 0.15, tile = 0, ...rest } = more
  const m = new THREE.MeshStandardMaterial({ color, roughness, metalness, ...rest })
  // How stained and streaked it is, and how uneven its surface (1: like the ground's texture).
  Object.assign(m, { defines: { STANDARD: '', WEAR: wear.toFixed(2), BUMP: bump.toFixed(2), TILE: tile.toFixed(3) } })
  m.onBeforeCompile = patchBuilding
  return m
}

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
  concrete: std('#8b8175', 0.95, 0, { wear: 1, bump: 0.5, tile: 3 }),
  tower: std('#e4ddd0', 0.8, 0, { wear: 0.9, bump: 0.25 }),
  dome: std('#efede6', 0.45, 0, { map: plates(), wear: 0.6, bump: 0.06 }),
  domeEdge: std('#c9c6bd', 0.6),
  arch: std('#e6e2d8', 0.55),
  accent: std('#d9603b', 0.6),
  steel: std('#8a8f98', 0.42, 0.85),
  rail: std('#e0a63c', 0.45),
  grating: std('#8d9198', 0.6, 0.7),
  // The control room.
  floor: std('#6f7884', 0.32, 0, { wear: 0.35, bump: 0.05, tile: 0.9 }),
  lining: std('#d9d2c4', 0.85, 0, { wear: 0.35, bump: 0.12 }),
  ceiling: std('#f1eee8', 0.9, 0, { wear: 0.25, bump: 0.1, tile: 0.6 }),
  stair: std('#8f8a80', 0.85),
  pier: std('#a39a8b', 0.95, 0, { wear: 0.8, bump: 0.4 }),
  desk: std('#46505f', 0.45, 0, { wear: 0.25, bump: 0.05 }),
  rack: std('#1d222b', 0.4, 0, { wear: 0.2 }),
  glass: new THREE.MeshPhysicalMaterial({
    color: '#a9dcff', roughness: 0.05, metalness: 0, transparent: true, opacity: 0.22, depthWrite: false,
  }),
  // Under the dome: grey, so little light is thrown about (many real domes are painted dark or bare inside for it).
  domeInside: std('#9aa0a6', 0.9),
  observingFloor: std('#59606a', 0.55, 0, { wear: 0.8, bump: 0.12, tile: 1.5 }),
  mount: std('#2f628f', 0.38, 0, { wear: 0.5, bump: 0.05 }),
  tube: std('#ece7dc', 0.42, 0, { wear: 0.4, bump: 0.05 }),
  cage: std('#d9603b', 0.45),
  crate: std('#b39468', 0.85),
  dark: std('#1c2026', 0.6, 0),
  // Consoles and panels: moulded plastic, and the breaker's painted box.
  plastic: std('#15181d', 0.42, 0, { wear: 0.15, bump: 0.04 }),
  panel: std('#c4b46a', 0.5, 0, { wear: 0.6, bump: 0.05 }),
}

export const PARTS: Record<Part, THREE.Material> = {
  foundation: MAT.concrete, floor: MAT.floor, wall: MAT.lining, glass: MAT.glass, step: MAT.stair, desk: MAT.desk, rack: MAT.rack,
  pier: MAT.pier, pedestal: MAT.mount, catwalk: MAT.grating, rail: MAT.rail, crate: MAT.crate,  ice: MAT.glass,
}
/** In the small dome everything stands under the dome, and takes its light from there. */
export const SMALL_PARTS: Partial<Record<Part, THREE.Material>> = {
  floor: MAT.observingFloor, desk: MAT.domeInside, pier: MAT.domeInside,
}
export const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1)

/** Under the dome the work lights are on while nothing is being observed: they go out for every exposure and the turn before it. */
export function domeLit(world: WorldState | undefined, structureId: string): boolean {
  const s = world?.structures[structureId]
  if (!world || !s?.building?.powered) return false
  return !Object.values(world.jobs).some(j => j.structureId === structureId && j.endTick > world.tick)
}
