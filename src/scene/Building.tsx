import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'

import type { Pointing } from '../sim/mount'
import { OBSERVATORY, SMALL_DOME, floorOf, type Box, type Building as BuildingData, type Fixture, type Ring } from '../sim/observatory'
import { MOSAIC_INSTRUMENT } from '../sim/derelict'
import type { Vec3 } from '../sim/vec'
import { NOBODY, pointingOf, type Structure } from '../sim/world'
import BigTelescope from './BigTelescope'
import SmallTelescope from './SmallTelescope'
import Dome from './Dome'
import { Bars } from './Bars'
import { MAT, PARTS, SMALL_PARTS, UNIT_BOX, domeLit } from './buildingMaterials'
import { game, ui } from './game'
import { Screen, type ScreenKind } from './screens'
import { FACE, MONITORS, seatDom } from './seat'
import { barMatrix, ringGeometry } from './shapes'
import { nitsToRadiance } from './light'
import { mergeStatic } from './mergeStatic'
import { addLamp } from './render/lamps'
import { renderer } from './render/state'
import { PANEL_HALF } from './roomLight'
import { PANEL_NITS } from './rooms'

/**
 * The observatory drawn from its plain-data plan (sim/observatory.ts): the
 * solids players collide with, dressed by part, and its fixtures: consoles
 * with monitors showing your data, the big screen, the breaker panel, lamps
 * and server racks; above, the telescope under its dome (Dome.tsx,
 * BigTelescope.tsx). Lights and screens come on when the breaker is thrown.
 *
 * Light levels are physical, in the units of light.ts: the control room's
 * panels give about 300 lux on the floor (roomLight.ts), monitors are dimmed to 80 cd/m²
 * (observatory control rooms keep screens dim to spare the observers' night
 * vision), the lamp panels glow at 3,000 cd/m². Under the dome there are
 * only work lights, and they go out for every exposure.
 */
export default function Building({ structure }: { structure: Structure }) {
  const b = structure.building!
  const { position, quaternion } = useMemo(() => frameOf(b), [b])
  const steps = useMemo(() => b.rings.filter(r => r.part === 'step'), [b])
  const powered = b.powered
  const screens = useMemo(() => makeScreens(), [])
  useEffect(() => () => Object.values(screens).forEach(s => s.dispose()), [screens])

  // Where the telescope and dome point now: worked out once a frame for everything that turns.
  const pointing = useRef<Pointing | null>(null)
  useFrame(() => {
    const world = game.runner?.world
    const s = world?.structures[structure.id]
    if (world && s) pointing.current = pointingOf(world, s, game.renderTime)
  })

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

  const floor = floorOf(b), small = b.plan === 'small'
  // Everything that stands still, joined by material; again whenever this is drawn anew, after its parts have placed their bars.
  const root = useRef<THREE.Group>(null)
  useEffect(() => {
    if (!root.current) return
    const undo = mergeStatic(root.current)
    renderer.shadowsChanged(true)
    return undo
  }, [structure])
  return (
    <group ref={root} position={position} quaternion={quaternion}>
      {b.boxes.map((box, i) => (box.part === 'crate' ? <Crate key={i} box={box} empty={structure.instrumentId === MOSAIC_INSTRUMENT} />
        : <Solid key={i} box={box} small={small} />))}
      {b.rings.map((r, i) => (r.part === 'rail' ? <Rail key={i} ring={r} /> : <Curved key={i} ring={r} observing={floor + OBSERVATORY.observing} small={small} />))}
      <StairRail steps={steps} />
      {small ? <SmallFacade floor={floor} /> : <Facade floor={floor} />}
      {b.dome && <Dome dome={b.dome} pointing={pointing} />}
      {b.mount && (small ? <SmallTelescope mount={b.mount} floor={floor} pointing={pointing} />
        : <BigTelescope mount={b.mount} pointing={pointing} dusty={(structure.condition?.dust ?? 0) > 0}
          mosaic={structure.instrumentId === MOSAIC_INSTRUMENT} />)}
      {b.fixtures.map(f => (
        <FixtureView key={f.id} fixture={f} powered={powered} screens={screens} floor={floor} small={small}
          calling={structure.owner === NOBODY} lit={() => domeLit(game.runner?.world, structure.id)}
          onFace={(k, o) => {
            const list = faces.current.get(f.id) ?? [null, null]
            list[k] = o
            faces.current.set(f.id, list)
          }} />
      ))}
      {!small && b.rings.filter(r => r.part === 'glass').map((r, i) => <WindowLight key={i} ring={r} powered={powered} />)}
      <DoorLamp y={floor + (small ? 3 : 5.25)} z={(small ? SMALL_DOME : OBSERVATORY).outer + (small ? 0.12 : 0.35)} size={small ? 0.5 : 1} powered={powered} />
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

// --- The building's parts ------------------------------------------------------

function Solid({ box, small }: { box: Box, small: boolean }) {
  return (
    <mesh position={box.c} rotation={[0, box.yaw ?? 0, 0]} material={(small && SMALL_PARTS[box.part]) || PARTS[box.part]} castShadow receiveShadow>
      <boxGeometry args={[2 * box.h[0], 2 * box.h[1], 2 * box.h[2]]} />
    </mesh>
  )
}

/** The mosaic camera's crate, battened and strapped; while that camera is on the telescope, the old one stands on it. */
function Crate({ box: { c, h: [x, y, z], yaw }, empty }: { box: Box, empty: boolean }) {
  const batten = (key: string, size: [number, number, number], at: [number, number, number], material = MAT.crate) => (
    <mesh key={key} position={at} material={material} castShadow receiveShadow><boxGeometry args={size} /></mesh>
  )
  return (
    <group position={c} rotation={[0, yaw ?? 0, 0]}>
      {batten('body', [2 * x - 0.08, 2 * y - 0.08, 2 * z - 0.08], [0, 0, 0])}
      {[-1, 1].flatMap(a => [-1, 1].map(b => batten(`post${a}${b}`, [0.14, 2 * y, 0.14], [a * (x - 0.07), 0, b * (z - 0.07)])))}
      {[-1, 1].flatMap(a => [-1, 1].map(b => batten(`rim${a}${b}`, [2 * x, 0.14, 0.14], [0, a * (y - 0.07), b * (z - 0.07)])))}
      {[-0.5, 0.5].map(a => batten(`strap${a}`, [0.07, 2 * y + 0.02, 2 * z + 0.02], [a * x, 0, 0], MAT.steel))}
      {empty && (
        <group position={[0, y, 0]}>
          <mesh position={[0, 0.3, 0]} material={MAT.dark} castShadow><cylinderGeometry args={[0.32, 0.38, 0.6, 28]} /></mesh>
          <mesh position={[0, 0.66, 0]} material={MAT.steel} castShadow><cylinderGeometry args={[0.2, 0.2, 0.14, 24]} /></mesh>
        </group>
      )}
    </group>
  )
}

/** A curved wall, floor or stair, its faces dressed by what they face: outdoors, the control room, or the dome. */
function Curved({ ring, observing, small }: { ring: Ring, observing: number, small: boolean }) {
  // Floors run a little way into the wall, so no light shows between them.
  const geometry = useMemo(() => ringGeometry(ring.part === 'floor' && ring.r1 === OBSERVATORY.inner ? { ...ring, r1: ring.r1 + 0.2 } : ring), [ring])
  useEffect(() => () => geometry.dispose(), [geometry])
  const glass = ring.part === 'glass'
  const material = useMemo(() => {
    const m = (small && SMALL_PARTS[ring.part]) || PARTS[ring.part]
    if (small) return ring.part === 'wall' ? [MAT.tower, MAT.domeInside, MAT.tower, MAT.domeInside] : [m, m, m, m]
    const up = ring.y0 > observing - 0.01
    if (ring.part === 'wall') return [MAT.tower, up ? MAT.domeInside : MAT.lining, MAT.tower, MAT.lining]
    // The slab between the rooms: the control room's ceiling below, the observing floor above.
    if (ring.part === 'floor' && Math.abs(ring.y1 - observing) < 0.01) return [MAT.lining, MAT.lining, MAT.observingFloor, MAT.ceiling]
    return [m, m, m, m]
  }, [ring, observing, small])
  return <mesh geometry={geometry} material={material} castShadow={!glass} receiveShadow={!glass} renderOrder={glass ? 10 : 0} />
}

/** A handrail: two bars and posts, along what is a solid barrier to walk into. */
function Rail({ ring }: { ring: Ring }) {
  const bars = useMemo(() => [ring.y1 - 0.06, (ring.y0 + ring.y1) / 2 - 0.02]
    .map(y => ringGeometry({ ...ring, y0: y, y1: y + 0.06 })), [ring])
  const posts = useMemo(() => {
    const a0 = ring.a0 ?? 0, span = ring.a1 === undefined ? 2 * Math.PI : ring.a1 - a0
    const out: THREE.Matrix4[] = []
    const across = span * ring.r1 < 0.5 // a rail straight across, not along an arc
    const n = across ? 3 : Math.max(2, Math.round((span * ring.r1) / 1.6))
    for (let i = 0; i <= n; i++) {
      const a = across ? a0 : a0 + (span * i) / n
      const h = across ? ring.r0 + ((ring.r1 - ring.r0) * i) / n : (ring.r0 + ring.r1) / 2
      const p = new THREE.Vector3(h * Math.sin(a), ring.y0, h * Math.cos(a))
      out.push(barMatrix(p, p.clone().setY(ring.y1), 0.03))
    }
    return out
  }, [ring])
  return (
    <group>
      {bars.map((g, i) => <mesh key={i} geometry={g} material={MAT.rail} castShadow />)}
      <Bars matrices={posts} material={MAT.rail} />
    </group>
  )
}

/** The handrail up the open side of the stairs. */
function StairRail({ steps }: { steps: Ring[] }) {
  const bars = useMemo(() => {
    const at = (s: Ring, up: number) => {
      const a = (s.a0! + s.a1!) / 2, h = s.r0 + 0.06
      return new THREE.Vector3(h * Math.sin(a), s.y1 + up, h * Math.cos(a))
    }
    return steps.flatMap((s, i) => [
      ...(i % 3 === 0 || i === steps.length - 1 ? [barMatrix(at(s, 0), at(s, 1.05), 0.03)] : []),
      ...(i ? [1.05, 0.55].map(up => barMatrix(at(steps[i - 1], up), at(s, up), 0.035)) : []),
    ])
  }, [steps])
  return bars.length ? <Bars matrices={bars} material={MAT.rail} /> : null
}

/** The outside of the tower: shallow piers up the wall above a ledge, a warm band under the catwalk, the door's frame, the dome's track. */
function Facade({ floor }: { floor: number }) {
  const O = OBSERVATORY
  const ribs = useMemo(() => Array.from({ length: 24 }, (_, i) => (i + 0.5) * (Math.PI / 12)).map(a =>
    new THREE.Matrix4().compose(new THREE.Vector3((O.outer + 0.1) * Math.sin(a), floor + 8, (O.outer + 0.1) * Math.cos(a)),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), a), new THREE.Vector3(0.7, 7.4, 0.35))), [floor, O])
  const ribRef = useRef<THREE.InstancedMesh>(null)
  useEffect(() => {
    const m = ribRef.current
    if (!m) return
    ribs.forEach((x, i) => m.setMatrixAt(i, x))
    m.instanceMatrix.needsUpdate = true
    m.computeBoundingSphere()
  }, [ribs])
  const [ledge, pier, band, track] = useMemo(() => [
    ringGeometry({ part: 'wall', r0: O.outer, r1: O.outer + 0.35, y0: floor + 3.95, y1: floor + 4.3, a0: 0.16, a1: 2 * Math.PI - 0.16 }),
    ringGeometry({ part: 'wall', r0: O.pier, r1: O.pier + 0.03, y0: floor + 1.15, y1: floor + 1.45 }),
    ringGeometry({ part: 'wall', r0: O.outer, r1: O.outer + 0.32, y0: floor + 11.6, y1: floor + 12.3 }),
    ringGeometry({ part: 'wall', r0: O.inner - 0.25, r1: O.outer + 0.3, y0: floor + O.spring - 0.22, y1: floor + O.spring }),
  ], [floor, O])
  return (
    <group>
      <instancedMesh ref={ribRef} args={[UNIT_BOX, MAT.tower, ribs.length]} castShadow receiveShadow />
      <mesh geometry={ledge} material={MAT.tower} castShadow receiveShadow />
      <mesh geometry={pier} material={MAT.accent} />
      <mesh geometry={band} material={MAT.accent} castShadow receiveShadow />
      <mesh geometry={track} material={MAT.steel} castShadow receiveShadow />
      {[-1, 1].map(s => (
        <mesh key={s} position={[s * 2.4, floor + 2.4, O.outer]} material={MAT.accent} castShadow><boxGeometry args={[0.4, 4.9, 0.7]} /></mesh>
      ))}
      <mesh position={[0, floor + 4.85, O.outer]} material={MAT.accent} castShadow><boxGeometry args={[5.2, 0.45, 0.9]} /></mesh>
    </group>
  )
}

/** The outside of the small dome: a plinth, the dome's track, and the door's frame in the great one's red. */
function SmallFacade({ floor }: { floor: number }) {
  const S = SMALL_DOME
  const [plinth, track, band] = useMemo(() => [
    ringGeometry({ part: 'wall', r0: S.outer, r1: S.outer + 0.08, y0: floor - 0.15, y1: floor + 0.35, a0: 0.34, a1: 2 * Math.PI - 0.34 }),
    ringGeometry({ part: 'wall', r0: S.inner - 0.06, r1: S.outer + 0.09, y0: floor + S.spring - 0.09, y1: floor + S.spring }),
    ringGeometry({ part: 'wall', r0: S.outer, r1: S.outer + 0.05, y0: floor + S.spring - 0.34, y1: floor + S.spring - 0.16 }),
  ], [floor, S])
  // The frame stands where the wall ends, 1.3 m either side of the door's middle.
  const z = Math.sqrt(S.outer ** 2 - 1.3 ** 2)
  return (
    <group>
      <mesh geometry={plinth} material={MAT.concrete} castShadow receiveShadow />
      <mesh geometry={track} material={MAT.steel} castShadow receiveShadow />
      <mesh geometry={band} material={MAT.accent} castShadow receiveShadow />
      {[-1, 1].map(s => (
        <mesh key={s} position={[s * 1.38, floor + 1.35, z]} material={MAT.accent} castShadow><boxGeometry args={[0.16, 2.7, 0.36]} /></mesh>
      ))}
      <mesh position={[0, floor + 2.78, z + 0.06]} material={MAT.accent} castShadow><boxGeometry args={[2.92, 0.16, 0.5]} /></mesh>
    </group>
  )
}

/** Rotation that turns a fixture's +z towards its facing (horizontal). */
const yawOf = (f: Fixture) => Math.atan2(f.facing[0], f.facing[2])

const CONSOLE_SCREENS: ScreenKind[][] = [
  ['telescope', 'objectives'], ['image', 'focus'], ['objectives', 'products'], ['focus', 'telescope'], ['products', 'image'],
]

function FixtureView({ fixture: f, powered, screens, floor, small, calling, lit, onFace }: {
  fixture: Fixture, powered: boolean, screens: Record<string, Screen>, floor: number, small: boolean, calling: boolean, lit: () => boolean,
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
        <mesh position={[0, 0.01, 0.18]}><boxGeometry args={[0.5, 0.02, 0.16]} /><primitive object={MAT.plastic} attach="material" /></mesh>
      </group>
    )
  }
  if (f.kind === 'wall-screen') {
    return (
      <group position={f.p} rotation={[0, yawOf(f), 0]}>
        <mesh position={[0, 0, -0.03]}><boxGeometry args={[7.3, 3.9, 0.06]} /><primitive object={MAT.plastic} attach="material" /></mesh>
        <group position={[0, 0, 0.01]}><ScreenFace screen={screens.wall} width={7} height={3.5} powered={powered} /></group>
      </group>
    )
  }
  if (f.kind === 'breaker') return <Breaker f={f} powered={powered} />
  if (f.kind === 'lamp') return <CeilingLamp f={f} powered={powered} />
  if (f.kind === 'floodlight') return <Floodlight f={f} lit={lit} small={small} />
  if (f.kind === 'antenna') return <Antenna f={f} calling={calling} />
  return null
}

function Monitor({ screen, position, yaw, pitch, powered, onFace }: {
  screen: Screen, position: [number, number, number], yaw: number, pitch: number, powered: boolean,
  onFace: (face: THREE.Object3D | null) => void,
}) {
  return (
    <group position={position} rotation={[pitch, yaw, 0]}>
      <mesh position={[0, 0, -0.03]}><boxGeometry args={[FACE.width + 0.08, FACE.height + 0.08, 0.05]} /><primitive object={MAT.plastic} attach="material" /></mesh>
      <mesh position={[0, -0.42, -0.05]}><boxGeometry args={[0.06, 0.2, 0.06]} /><primitive object={MAT.plastic} attach="material" /></mesh>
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
      <mesh position={[0, 0, 0.08]} castShadow><boxGeometry args={[0.8, 1.1, 0.16]} /><primitive object={MAT.panel} attach="material" /></mesh>
      <mesh position={[0, 0.1, 0.19]} rotation={[powered ? -0.6 : 0.6, 0, 0]}>
        <boxGeometry args={[0.08, 0.3, 0.08]} /><primitive object={MAT.dark} attach="material" />
      </mesh>
      <mesh position={[0.25, 0.4, 0.17]}><sphereGeometry args={[0.035, 10, 8]} /><meshBasicMaterial ref={led} /></mesh>
    </group>
  )
}

/** A spotlight at p shining at `aim` (local), `candela` strong while `on()`, with shadows. */
function Spot({ p, aim, candela, on, angle, reach }: {
  p: Vec3, aim: Vec3, candela: number, on: () => boolean, angle: number, reach: number,
}) {
  const at = useRef<THREE.Group>(null)
  const lit = useRef(on)
  useEffect(() => { lit.current = on })
  useLayoutEffect(() => { at.current!.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), new THREE.Vector3(...aim).sub(new THREE.Vector3(...p)).normalize()) })
  useEffect(() => addLamp({
    at: at.current!, candela: () => (lit.current() ? candela : 0), color: new THREE.Color('#ffe7c8'), angle, penumbra: 0.5, zone: 'dome', shadows: reach,
  }), [candela, angle, reach])
  return <group ref={at} position={p} />
}

/**
 * What a lit control room sends out through one of its windows: an area A of
 * glass in front of walls and ceiling of luminance L about 90 cd/m² (300 lux
 * on surfaces of albedo 0.7, and the panels themselves now and then in view)
 * shines like a lamp of L A candela, straight out. It is put a few metres
 * inside, as a window is not a point: near the wall its light does not grow
 * without end.
 */
function WindowLight({ ring, powered }: { ring: Ring, powered: boolean }) {
  const at = useRef<THREE.Group>(null), on = useRef(powered)
  useEffect(() => { on.current = powered })
  const a = (ring.a0! + ring.a1!) / 2, width = 2 * ring.r1 * Math.sin((ring.a1! - ring.a0!) / 2), y = (ring.y0 + ring.y1) / 2
  const candela = 90 * width * (ring.y1 - ring.y0)
  useLayoutEffect(() => { at.current!.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), a + Math.PI) }, [a])
  useEffect(() => addLamp({
    at: at.current!, candela: () => (on.current && game.sunAltitude < 3 ? candela : 0), color: new THREE.Color(1, 0.86, 0.68), angle: 1.3, penumbra: 0.6, zone: 'outdoors',
  }), [candela])
  return <group ref={at} position={[(ring.r1 - 4) * Math.sin(a), y, (ring.r1 - 4) * Math.cos(a)]} />
}

/** A ceiling panel, 3.6 m by 1.2: four of them light the control room (roomLight.ts). */
function CeilingLamp({ f, powered }: { f: Fixture, powered: boolean }) {
  const panel = useRef<THREE.MeshBasicMaterial>(null)
  useFrame(() => { panel.current?.color.setRGB(1, 0.93, 0.82).multiplyScalar(powered ? nitsToRadiance(PANEL_NITS) : 0.01) })
  return (
    <group position={f.p}>
      <mesh position={[0, 0.01, 0]} material={MAT.steel}><boxGeometry args={[2 * PANEL_HALF[0] + 0.12, 0.05, 2 * PANEL_HALF[1] + 0.12]} /></mesh>
      <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, -0.02, 0]}>
        <planeGeometry args={[2 * PANEL_HALF[0], 2 * PANEL_HALF[1]]} />
        <meshBasicMaterial ref={panel} />
      </mesh>
    </group>
  )
}

/** A work light under the dome: about 50 lux at the telescope, 9,000 cd from 13 m off, or 800 cd from 4 m in the small dome. */
function Floodlight({ f, lit, small }: { f: Fixture, lit: () => boolean, small: boolean }) {
  const far = small ? 4 : 13, scale = small ? 0.4 : 1
  const glass = useRef<THREE.MeshBasicMaterial>(null)
  useFrame(() => { glass.current?.color.setRGB(1, 0.85, 0.62).multiplyScalar(lit() ? nitsToRadiance(6000) : 0.01) })
  return (
    <group>
      <group position={f.p} rotation={[0, yawOf(f), 0]} scale={scale}>
        <mesh position={[0, 0, -0.15]} material={MAT.steel}><boxGeometry args={[0.9, 0.5, 0.3]} /></mesh>
        <mesh position={[0, 0, 0.02]}><planeGeometry args={[0.8, 0.4]} /><meshBasicMaterial ref={glass} /></mesh>
      </group>
      <Spot p={f.p} aim={[f.p[0] + far * f.facing[0], f.p[1] + (small ? -1 : 0.5), f.p[2] + far * f.facing[2]]} candela={small ? 800 : 9000} on={lit}
        angle={small ? 1 : 0.95} reach={small ? 9 : 34} />
    </group>
  )
}

/** The beacon's whip antenna on the catwalk; its lamp blinks until someone claims the place. */
function Antenna({ f, calling }: { f: Fixture, calling: boolean }) {
  const lamp = useRef<THREE.MeshBasicMaterial>(null)
  useFrame(() => {
    // One flash a second, a fifth of a second long, in world time.
    lamp.current?.color.setRGB(calling && game.renderTime % 1 < 0.2 ? 30 : 0.15, 0.05, 0.03)
  })
  return (
    <group position={f.p}>
      <mesh position={[0, 0.2, 0]} material={MAT.steel}><boxGeometry args={[0.5, 0.4, 0.4]} /></mesh>
      <mesh position={[0, 1.8, 0]} material={MAT.steel} castShadow><cylinderGeometry args={[0.02, 0.035, 3.2, 6]} /></mesh>
      <mesh position={[0, 3.45, 0]}><sphereGeometry args={[0.09, 10, 8]} /><meshBasicMaterial ref={lamp} toneMapped={false} /></mesh>
    </group>
  )
}

/** A lamp over the door, about 60 cd, so the way in shows at night. */
function DoorLamp({ y, z, size, powered }: { y: number, z: number, size: number, powered: boolean }) {
  const at = useRef<THREE.Group>(null), on = useRef(powered)
  useEffect(() => { on.current = powered })
  useEffect(() => addLamp({ at: at.current!, candela: () => (on.current ? 60 : 0), color: new THREE.Color('#ffd6a0'), zone: 'outdoors' }), [])
  const glow = useRef<THREE.MeshBasicMaterial>(null)
  useFrame(() => {
    glow.current?.color.setRGB(1, 0.8, 0.55).multiplyScalar(powered ? nitsToRadiance(3000) : 0.01)
  })
  return (
    <group position={[0, y, z]}>
      <mesh scale={size}><boxGeometry args={[1.6, 0.14, 0.3]} /><meshBasicMaterial ref={glow} /></mesh>
      <group ref={at} position={[0, -0.3, 0.5]} />
    </group>
  )
}
