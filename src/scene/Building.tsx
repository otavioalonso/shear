import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'

import type { Box, Building as BuildingData, Fixture } from '../sim/observatory'
import type { Structure } from '../sim/world'
import { game, ui } from './game'
import { Screen, type ScreenKind } from './screens'
import { FACE, MONITORS, seatDom } from './seat'
import { luxToIntensity, nitsToRadiance } from './light'

/**
 * A building drawn from its plain-data plan (sim/observatory.ts): the solid
 * boxes players collide with, dressed by part, and its fixtures: consoles
 * with monitors showing your data, the big screen, the breaker panel,
 * ceiling lamps and server racks. Lights and screens come on when the
 * breaker is thrown.
 *
 * Light levels are physical, in the units of Sun.tsx: ceiling lamps give
 * about 300 lux on the floor, monitors are dimmed to 80 cd/m² (observatory
 * control rooms keep screens dim to spare the observers' night vision), the
 * lamp panels glow at 2,000 cd/m².
 */
export default function Building({ structure }: { structure: Structure }) {
  const b = structure.building!
  const { position, quaternion } = useMemo(() => frameOf(b), [b])
  const powered = b.powered
  const screens = useMemo(() => makeScreens(), [])
  useEffect(() => () => Object.values(screens).forEach(s => s.dispose()), [screens])

  // The monitor faces of each console, so a seat can look at them and draw on them.
  const faces = useRef(new Map<string, (THREE.Object3D | null)[]>())
  useFrame(() => {
    const seat = ui.seat
    const mine = seat && seat.structureId === structure.id ? faces.current.get(seat.consoleId) : undefined
    if (mine) { seatDom.faces[0] = mine[0]; seatDom.faces[1] = mine[1] }
    else if (!seat) { seatDom.faces[0] = null; seatDom.faces[1] = null }
  })

  // Screens follow the world and your products; once a second is plenty.
  const last = useRef(-1)
  useFrame(({ clock }) => {
    const t = clock.elapsedTime
    if (t - last.current < 1) return
    last.current = t
    const s = game.runner?.world.structures[structure.id] ?? structure
    for (const screen of Object.values(screens)) screen.update(s, !!s.building?.powered)
  })

  const floor = b.interior.c[1] - b.interior.h[1]
  return (
    <group position={position} quaternion={quaternion}>
      {b.boxes.map((box, i) => <Solid key={i} box={box} />)}
      <Lining b={b} floor={floor} powered={powered} />
      <Trim b={b} floor={floor} />
      {b.fixtures.map(f => (
        <FixtureView key={f.id} fixture={f} powered={powered} screens={screens} floor={floor}
          onFace={(k, o) => {
            const list = faces.current.get(f.id) ?? [null, null]
            list[k] = o
            faces.current.set(f.id, list)
          }} />
      ))}
      <DoorLamp b={b} floor={floor} powered={powered} />
    </group>
  )
}

function frameOf(b: BuildingData) {
  const m = new THREE.Matrix4().makeBasis(new THREE.Vector3(...b.x), new THREE.Vector3(...b.y), new THREE.Vector3(...b.z))
  return { position: new THREE.Vector3(...b.origin), quaternion: new THREE.Quaternion().setFromRotationMatrix(m) }
}

function makeScreens(): Record<string, Screen> {
  return {
    wall: new Screen('image', 1024, 512),
    image: new Screen('image', 512, 512),
    telescope: new Screen('telescope', 512, 320),
    focus: new Screen('focus', 512, 320),
    objectives: new Screen('objectives', 512, 400),
    products: new Screen('products', 512, 320),
  }
}

// --- Materials ---------------------------------------------------------------

const MATERIALS: Record<Box['part'], THREE.Material> = {
  foundation: new THREE.MeshStandardMaterial({ color: '#8b8175', roughness: 0.95 }),
  floor: new THREE.MeshStandardMaterial({ color: '#2f3946', roughness: 0.55, metalness: 0.1 }),
  wall: new THREE.MeshStandardMaterial({ color: '#efe2c9', roughness: 0.8 }),
  glass: new THREE.MeshPhysicalMaterial({
    color: '#a9dcff', roughness: 0.05, metalness: 0, transparent: true, opacity: 0.22, depthWrite: false,
  }),
  roof: new THREE.MeshStandardMaterial({ color: '#3b3f47', roughness: 0.7 }),
  step: new THREE.MeshStandardMaterial({ color: '#9a8f82', roughness: 0.9 }),
  desk: new THREE.MeshStandardMaterial({ color: '#46505f', roughness: 0.5, metalness: 0.2 }),
  rack: new THREE.MeshStandardMaterial({ color: '#1d222b', roughness: 0.4, metalness: 0.5 }),
  pier: new THREE.MeshStandardMaterial({ color: '#8b8175', roughness: 0.95 }),
}
const ACCENT = new THREE.MeshStandardMaterial({ color: '#d9603b', roughness: 0.6 })

/**
 * Light that has bounced around the room. A real room is lit as much by
 * its walls and ceiling as by its lamps; three.js draws only direct light,
 * so the indirect part is added as a glow of the room's own surfaces when
 * the lamps are on: radiance ρ E / π for albedo ρ under illuminance E, with
 * E at the ratios lighting design aims for (EN 12464-1: walls about half
 * the illuminance of the work surfaces, the ceiling about a third, the
 * floor's share from the light bouncing back down). Interior faces only:
 * the outside of the walls stays lit by the Sun alone.
 */
const FILL_LUX = { wall: 150, ceiling: 100, floor: 60, furniture: 120 }
const LINING = {
  wall: new THREE.MeshStandardMaterial({ color: '#d9d2c4', roughness: 0.85 }),
  ceiling: new THREE.MeshStandardMaterial({ color: '#f1eee8', roughness: 0.9 }),
}
/** Set a material's bounce-light glow for illuminance `lux` (0 when the lights are off). */
function fill(m: THREE.MeshStandardMaterial, lux: number) {
  m.emissive.copy(m.color).multiplyScalar((lux * luxToIntensity()) / Math.PI)
}

function Solid({ box }: { box: Box }) {
  const glass = box.part === 'glass'
  // The pier is drawn by the telescope model.
  if (box.part === 'pier') return null
  return (
    <mesh position={box.c} material={MATERIALS[box.part]} castShadow={!glass} receiveShadow={!glass}
      renderOrder={glass ? 10 : 0}>
      <boxGeometry args={[2 * box.h[0], 2 * box.h[1], 2 * box.h[2]]} />
    </mesh>
  )
}

/** The inside faces of the room: wall panels (round the window band), and the ceiling. */
function Lining({ b, floor, powered }: { b: BuildingData, floor: number, powered: boolean }) {
  useFrame(() => {
    fill(LINING.wall, powered ? FILL_LUX.wall : 0)
    fill(LINING.ceiling, powered ? FILL_LUX.ceiling : 0)
    fill(MATERIALS.floor as THREE.MeshStandardMaterial, powered ? FILL_LUX.floor : 0)
    fill(MATERIALS.desk as THREE.MeshStandardMaterial, powered ? FILL_LUX.furniture : 0)
    fill(MATERIALS.rack as THREE.MeshStandardMaterial, powered ? FILL_LUX.furniture : 0)
  })
  const { c, h } = b.interior
  const H = 2 * h[1], e = 0.01
  const { bottom, top } = { bottom: 1.3, top: 3.6 } // the window band (observatory.ts)
  // A panel on the inside of a wall: [centre along, half length] at height band [y0, y1].
  const panels: { pos: [number, number, number], rot: number, w: number, hgt: number }[] = []
  const wall = (side: 'n' | 's' | 'e' | 'w', y0: number, y1: number, from = -1, to = 1) => {
    const along = side === 'n' || side === 's' ? h[0] : h[2]
    const a0 = from * along, a1 = to * along
    const mid = (a0 + a1) / 2, len = a1 - a0, y = floor + (y0 + y1) / 2
    if (side === 'n') panels.push({ pos: [c[0] + mid, y, c[2] - h[2] + e], rot: 0, w: len, hgt: y1 - y0 })
    if (side === 's') panels.push({ pos: [c[0] + mid, y, c[2] + h[2] - e], rot: Math.PI, w: len, hgt: y1 - y0 })
    if (side === 'w') panels.push({ pos: [c[0] - h[0] + e, y, c[2] + mid], rot: Math.PI / 2, w: len, hgt: y1 - y0 })
    if (side === 'e') panels.push({ pos: [c[0] + h[0] - e, y, c[2] + mid], rot: -Math.PI / 2, w: len, hgt: y1 - y0 })
  }
  wall('n', 0, H)
  for (const side of ['e', 'w'] as const) { wall(side, 0, bottom); wall(side, top, H) }
  // Front: either side of the door (2.2 m half width), and above it.
  const d = 2.2 / h[0]
  for (const [f0, f1] of [[-1, -d], [d, 1]]) { wall('s', 0, bottom, f0, f1); wall('s', top, H, f0, f1) }
  wall('s', 4.6, H, -d, d)
  return (
    <group>
      {panels.map((p, i) => (
        <mesh key={i} position={p.pos} rotation={[0, p.rot, 0]} material={LINING.wall} receiveShadow>
          <planeGeometry args={[p.w, p.hgt]} />
        </mesh>
      ))}
      <mesh position={[c[0], floor + H - e, c[2]]} rotation={[Math.PI / 2, 0, 0]} material={LINING.ceiling} receiveShadow>
        <planeGeometry args={[2 * h[0], 2 * h[2]]} />
      </mesh>
    </group>
  )
}

/** A warm-coloured fascia round the roof and a stripe along the walls: the stylised accent. */
function Trim({ b, floor }: { b: BuildingData, floor: number }) {
  const roof = b.boxes.find(x => x.part === 'roof')!
  const [cx, , cz] = roof.c
  const [hx, , hz] = roof.h
  const y = roof.c[1]
  const t = 0.06
  return (
    <group>
      {[[0, hz], [0, -hz]].map(([, z], i) => (
        <mesh key={`z${i}`} position={[cx, y, cz + z + Math.sign(z) * t]} material={ACCENT} castShadow>
          <boxGeometry args={[2 * hx + 2 * t, 0.62, t * 2]} />
        </mesh>
      ))}
      {[hx, -hx].map((x, i) => (
        <mesh key={`x${i}`} position={[cx + x + Math.sign(x) * t, y, cz]} material={ACCENT} castShadow>
          <boxGeometry args={[t * 2, 0.62, 2 * hz]} />
        </mesh>
      ))}
      {/* a stripe just under the windows, outside */}
      {(() => {
        const { c, h } = b.interior
        const yy = floor + 1.2
        return (
          <group>
            <mesh position={[c[0], yy, c[2] + h[2] + 0.42]} material={ACCENT}><boxGeometry args={[2 * h[0] + 0.9, 0.14, 0.04]} /></mesh>
            <mesh position={[c[0], yy, c[2] - h[2] - 0.42]} material={ACCENT}><boxGeometry args={[2 * h[0] + 0.9, 0.14, 0.04]} /></mesh>
            <mesh position={[c[0] + h[0] + 0.42, yy, c[2]]} material={ACCENT}><boxGeometry args={[0.04, 0.14, 2 * h[2] + 0.9]} /></mesh>
            <mesh position={[c[0] - h[0] - 0.42, yy, c[2]]} material={ACCENT}><boxGeometry args={[0.04, 0.14, 2 * h[2] + 0.9]} /></mesh>
          </group>
        )
      })()}
    </group>
  )
}

/** Rotation that turns a fixture's +z towards its facing (horizontal). */
const yawOf = (f: Fixture) => Math.atan2(f.facing[0], f.facing[2])

const CONSOLE_SCREENS: ScreenKind[][] = [
  ['telescope', 'objectives'], ['image', 'focus'], ['objectives', 'products'], ['focus', 'telescope'], ['products', 'image'],
]

function FixtureView({ fixture: f, powered, screens, floor, onFace }: {
  fixture: Fixture, powered: boolean, screens: Record<string, Screen>, floor: number,
  onFace: (k: 0 | 1, face: THREE.Object3D | null) => void,
}) {
  if (f.kind === 'console') {
    const k = Number(f.id.split('-')[1]) || 0
    const [a, b] = CONSOLE_SCREENS[k % CONSOLE_SCREENS.length]
    const pick = (kind: ScreenKind) => (kind === 'image' ? screens.image : screens[kind])
    return (
      <group position={[f.p[0], floor + 0.9, f.p[2]]} rotation={[0, yawOf(f), 0]}>
        {([a, b] as const).map((kind, k) => (
          <Monitor key={k} screen={pick(kind)} position={MONITORS[k].pos} yaw={MONITORS[k].yaw} pitch={MONITORS[k].pitch}
            powered={powered} onFace={o => onFace(k as 0 | 1, o)} />
        ))}
        {/* keyboard */}
        <mesh position={[0, 0.01, 0.18]}><boxGeometry args={[0.5, 0.02, 0.16]} /><meshStandardMaterial color="#20242b" /></mesh>
      </group>
    )
  }
  if (f.kind === 'wall-screen') {
    return (
      <group position={f.p} rotation={[0, yawOf(f), 0]}>
        <mesh position={[0, 0, -0.03]}><boxGeometry args={[7.3, 3.9, 0.06]} /><meshStandardMaterial color="#111418" /></mesh>
        <ScreenFace screen={screens.wall} width={7} height={3.5} powered={powered} />
      </group>
    )
  }
  if (f.kind === 'breaker') return <Breaker f={f} powered={powered} />
  if (f.kind === 'lamp') return <CeilingLamp f={f} powered={powered} />
  return null
}

function Monitor({ screen, position, yaw, pitch, powered, onFace }: {
  screen: Screen, position: [number, number, number], yaw: number, pitch: number, powered: boolean,
  onFace: (face: THREE.Object3D | null) => void,
}) {
  return (
    <group position={position} rotation={[pitch, yaw, 0]}>
      <mesh position={[0, 0, -0.03]}><boxGeometry args={[FACE.width + 0.08, FACE.height + 0.08, 0.05]} /><meshStandardMaterial color="#15181d" /></mesh>
      <mesh position={[0, -0.42, -0.05]}><boxGeometry args={[0.06, 0.2, 0.06]} /><meshStandardMaterial color="#15181d" /></mesh>
      <ScreenFace screen={screen} width={FACE.width} height={FACE.height} powered={powered} faceRef={onFace} />
    </group>
  )
}

/** A glowing face showing a screen's canvas, at a monitor's luminance (80 cd/m²). */
function ScreenFace({ screen, width, height, powered, faceRef }: {
  screen: Screen, width: number, height: number, powered: boolean, faceRef?: (face: THREE.Object3D | null) => void,
}) {
  const mat = useRef<THREE.MeshBasicMaterial>(null)
  useFrame(() => {
    if (mat.current) mat.current.color.setScalar(powered ? nitsToRadiance(80) : 0.02)
  })
  return (
    <mesh ref={faceRef}>
      <planeGeometry args={[width, height]} />
      <meshBasicMaterial ref={mat} map={screen.texture} />
    </mesh>
  )
}

function Breaker({ f, powered }: { f: Fixture, powered: boolean }) {
  const led = useRef<THREE.MeshBasicMaterial>(null)
  useFrame(() => {
    // A status lamp: red while off (on its own battery), green when on. About 300 cd/m².
    if (led.current) led.current.color.setRGB(powered ? 0.1 : 1, powered ? 1 : 0.08, 0.05).multiplyScalar(nitsToRadiance(300))
  })
  return (
    <group position={f.p} rotation={[0, yawOf(f), 0]}>
      <mesh position={[0, 0, 0.08]} castShadow><boxGeometry args={[0.8, 1.1, 0.16]} /><meshStandardMaterial color="#c4b46a" roughness={0.6} /></mesh>
      <mesh position={[0, 0.1, 0.19]} rotation={[powered ? -0.6 : 0.6, 0, 0]}>
        <boxGeometry args={[0.08, 0.3, 0.08]} /><meshStandardMaterial color="#2a2a2a" />
      </mesh>
      <mesh position={[0.25, 0.4, 0.17]}><sphereGeometry args={[0.035, 10, 8]} /><meshBasicMaterial ref={led} /></mesh>
    </group>
  )
}

/**
 * A ceiling lamp: a glowing panel and a spotlight pointed at the floor,
 * about 12,000 cd so the floor 6 m below gets about 300 lux (E = I / d²).
 * The lights stay mounted with zero intensity when off: adding or removing
 * lights makes three.js recompile every material.
 */
function CeilingLamp({ f, powered }: { f: Fixture, powered: boolean }) {
  const light = useRef<THREE.SpotLight>(null)
  const panel = useRef<THREE.MeshBasicMaterial>(null)
  const target = useMemo(() => new THREE.Object3D(), [])
  useFrame(() => {
    if (light.current) light.current.intensity = powered ? 12000 * luxToIntensity() : 0
    if (panel.current) panel.current.color.setRGB(1, 0.93, 0.82).multiplyScalar(powered ? nitsToRadiance(2000) : 0.01)
  })
  return (
    <group position={f.p}>
      <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, -0.02, 0]}>
        <planeGeometry args={[1.6, 0.6]} />
        <meshBasicMaterial ref={panel} side={THREE.DoubleSide} />
      </mesh>
      <primitive object={target} position={[0, -6, 0]} />
      <spotLight ref={light} target={target} angle={0.6} penumbra={0.7} decay={2} distance={0} color="#ffe7c8" intensity={0} />
    </group>
  )
}

/** A lamp over the door, about 60 cd, so the way in shows at night. */
function DoorLamp({ b, floor, powered }: { b: BuildingData, floor: number, powered: boolean }) {
  const light = useRef<THREE.PointLight>(null)
  const glow = useRef<THREE.MeshBasicMaterial>(null)
  const { c, h } = b.interior
  useFrame(() => {
    if (light.current) light.current.intensity = powered ? 60 * luxToIntensity() : 0
    if (glow.current) glow.current.color.setRGB(1, 0.8, 0.55).multiplyScalar(powered ? nitsToRadiance(3000) : 0.01)
  })
  return (
    <group position={[c[0], floor + 5.0, c[2] + h[2] + 0.9]}>
      <mesh><boxGeometry args={[1.2, 0.12, 0.3]} /><meshBasicMaterial ref={glow} /></mesh>
      <pointLight ref={light} position={[0, -0.3, 0.3]} decay={2} distance={0} color="#ffd6a0" intensity={0} />
    </group>
  )
}
