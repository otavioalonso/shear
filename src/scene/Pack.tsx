import { useEffect, useMemo } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'

import type { Body } from '../sim/body'
import { PARTS, RAIL, factoryBoard, type Axis, type Board, type Part, type PartKind, type Wire } from '../sim/circuit'
import type { Pack as PackState } from '../sim/pack'
import { PACK_RADIUS, lonePosition } from '../sim/lone-pack'
import { corotatingVelocity, toBodyFixed } from '../sim/body'
import { load } from '../sim/vec'
import { worldTime } from '../sim/world'
import { Hands as TileHands, drawSheet } from './tileSheet'
import { sendPack } from '../ui/actions'
import { submit } from '../sim/runner'
import { SHADOW_LAYER } from './render/shadows'
import {
  JACK, KNOB, METER, PLATE, RESET, SPARES, TILE, addPart, cable, cableOf, freeInput, inputAt, move, nextAxis, outputAt, pick, plug, slotAt, spareAt, takeOff, turn, unplug,
  type Hit, type Point,
} from './boardLayout'
import { game, ui, uiChanged } from './game'
import { nitsToRadiance } from './light'
import { BOARD, packMatrix } from './packPose'
import { addLamp } from './render/lamps'
import { renderer } from './render/state'
import { click, clunk, plugIn, plugOut } from './sound'

/**
 * Your jetpack, when it stands on the ground: tanks, jets, and its board
 * under a small lamp. The board is the real one (sim/circuit.ts): every
 * cable glows with the voltage it carries at this moment, amber for more
 * than nothing and blue for less, and you work on it with your hands: pull a
 * cable off, plug it in elsewhere, turn a knob, take a part from the spares.
 * Turned over, it is a sheet of tiles that gives it its orders when you send
 * it off alone (tileSheet.ts), and it is drawn wherever it then is.
 */

/** The reading lamp, m above the board's middle and out from it: far enough to light it evenly, beside your head. */
const LAMP = { y: 0.52, z: 0.62 }
const PX = 3000 // pixels of its labels to the metre
const SHEET_PX = 2 // of the tiles' side, to the mm
const std = (color: string, roughness: number, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness })
const M = {
  plate: std('#20302b', 0.6), frame: std('#5b6068', 0.45, 0.8), tank: std('#d8d3c6', 0.4), band: std('#d9603b', 0.5), dark: std('#1a1d21', 0.6),
  brass: std('#c9a24a', 0.3, 0.9), hole: std('#0c0d0f', 0.9), knob: std('#e9e4d8', 0.4), mark: std('#c23c22', 0.5), reset: std('#b8321e', 0.45),
  sense: std('#2f6f77', 0.55), think: std('#5a5f6b', 0.55), act: std('#a65a2a', 0.55), ghost: new THREE.MeshStandardMaterial({ color: '#ffffff', transparent: true, opacity: 0.35 }),
}
const FAMILY: Record<PartKind, THREE.Material> = {
  stick: M.sense, speed: M.sense, height: M.sense, wrist: M.sense, knob: M.sense,
  diff: M.think, amp: M.think, compare: M.think, relay: M.think, slow: M.think, store: M.think, lamp: M.act, jet: M.act,
}
const G = {
  box: new THREE.BoxGeometry(1, 1, 1),
  tile: new THREE.BoxGeometry(TILE.width, TILE.height, TILE.thick),
  jack: new THREE.CylinderGeometry(JACK, JACK * 1.25, 0.008, 14).rotateX(Math.PI / 2),
  hole: new THREE.CylinderGeometry(JACK * 0.5, JACK * 0.5, 0.0084, 10).rotateX(Math.PI / 2),
  knob: new THREE.CylinderGeometry(KNOB.r * 0.9, KNOB.r, 0.009, 24).rotateX(Math.PI / 2),
  plug: new THREE.CapsuleGeometry(0.0024, 0.008, 3, 8).rotateX(Math.PI / 2),
  bulb: new THREE.SphereGeometry(0.0085, 20, 12, 0, 2 * Math.PI, 0, Math.PI / 2).rotateX(Math.PI / 2),
}
const NAMES: Record<Axis, string> = { ahead: 'AHEAD', across: 'ACROSS', up: 'UP' }
const SIGNS: Record<Axis, string> = { ahead: '+ ahead  − back', across: '+ right  − left', up: '+ up  − down' }
const nameOf = (p: Pick<Part, 'kind' | 'axis'>) => (p.axis ? `${PARTS[p.kind].name} ${NAMES[p.axis]}` : PARTS[p.kind].name)
const setting = (p: Part) => { const k = PARTS[p.kind].knob; return !k ? '' : k.unit === '×' ? `×${p.value}` : p.kind === 'store' ? `${p.value}/s` : `${p.value} ${k.unit === 's' ? 's' : 'V'}` }
const volts = (v: number) => `${v < 0 ? '−' : v > 0 ? '+' : ' '}${Math.abs(v).toFixed(2)} V`

const mesh = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); return o }
const box = (m: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number) => { const o = mesh(G.box, m, x, y, z); o.scale.set(w, h, d); return o }

function canvasPlane(width: number, height: number, px: number) {
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(width * px)
  canvas.height = Math.round(height * px)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 8
  return { canvas, texture, g: canvas.getContext('2d')!, geometry: new THREE.PlaneGeometry(width, height) }
}

/** The pack itself, standing on its feet, its board aside. */
function buildPack(): THREE.Group {
  const pack = new THREE.Group()
  const tank = new THREE.CapsuleGeometry(0.105, 0.44, 8, 24), pipe = new THREE.CylinderGeometry(0.012, 0.012, 1, 10), bell = new THREE.CylinderGeometry(0.018, 0.045, 0.085, 20, 1, true)
  for (const s of [-1, 1]) {
    pack.add(mesh(tank, M.tank, s * 0.125, 0.56, -0.1))
    for (const y of [0.42, 0.7]) { const band = mesh(new THREE.CylinderGeometry(0.108, 0.108, 0.03, 24), M.band, s * 0.125, y, -0.1); pack.add(band) }
    // Legs, a foot at the end of each, and an arm with its jets.
    for (const z of [-0.3, 0.22]) {
      const a = new THREE.Vector3(s * 0.2, 0.34, -0.08), b = new THREE.Vector3(s * 0.34, 0.015, z), leg = mesh(pipe, M.frame)
      leg.position.lerpVectors(a, b, 0.5); leg.scale.y = a.distanceTo(b); leg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize())
      pack.add(leg, mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.02, 20), M.dark, b.x, 0.01, b.z))
    }
    const arm = mesh(pipe, M.frame, s * 0.31, 0.62, -0.1)
    arm.rotation.z = Math.PI / 2
    arm.scale.y = 0.2
    pack.add(arm)
    M.dark.side = THREE.DoubleSide
    for (const turn of [0, Math.PI]) { const n = mesh(bell, M.dark, s * 0.4, 0.62 - Math.cos(turn) * 0.05, -0.1); n.rotation.z = turn; pack.add(n) }
    for (const turn of [-1, 1]) { const n = mesh(bell, M.dark, s * 0.4, 0.62, -0.1 + turn * 0.05); n.rotation.x = -turn * Math.PI / 2; pack.add(n) }
  }
  pack.add(box(M.frame, 0.42, 0.05, 0.05, 0, 0.34, -0.08), box(M.frame, 0.3, 0.04, 0.05, 0, 0.84, -0.08), box(M.dark, 0.2, 0.3, 0.1, 0, 0.56, 0))
  // What holds the board, and the arm of its lamp.
  pack.add(box(M.frame, 0.04, 0.04, 0.3, 0, 0.7, 0.05))
  pack.traverse(o => { if (o instanceof THREE.Mesh) o.layers.enable(SHADOW_LAYER) })
  return pack
}

/** What is on the plate, drawn afresh when the board has changed. */
function buildBoard(board: Board, labels: ReturnType<typeof canvasPlane>) {
  const group = new THREE.Group()
  const { g, canvas, texture } = labels
  g.setTransform(1, 0, 0, 1, 0, 0)
  g.clearRect(0, 0, canvas.width, canvas.height)
  g.setTransform(PX, 0, 0, PX, canvas.width / 2, canvas.height / 2) // metres, y down
  const text = (s: string, x: number, y: number, size: number, color = '#f3efe4', align: CanvasTextAlign = 'left', weight = 600) => {
    // Canvas type below a pixel in size is not drawn right: scaled up for it.
    g.save(); g.translate(x, -y); g.scale(0.001, 0.001); g.fillStyle = color; g.textAlign = align; g.textBaseline = 'middle'
    g.font = `${weight} ${size * 1000}px "Inter", "Helvetica Neue", Arial, sans-serif`; g.fillText(s, 0, 0); g.restore()
  }
  // Slots without a part: just their outline on the plate.
  g.strokeStyle = 'rgba(190,215,200,0.16)'
  g.lineWidth = 0.0005
  const taken = new Set(board.parts.map(p => `${p.col},${p.row}`))
  for (let row = 0; row < 6; row++) for (let col = 0; col < 7; col++) if (!taken.has(`${col},${row}`)) { const [x, y] = slotAt(col, row); g.strokeRect(x - TILE.width / 2, -y - TILE.height / 2, TILE.width, TILE.height) }
  text('SPARES', spareAt(0)[0] - TILE.width / 2, PLATE.height / 2 - 0.014, 0.0085, '#a9bdb2')
  text('ASKED FOR, AND HAD', slotAt(0, 0)[0] - TILE.width / 2, PLATE.height / 2 - 0.014, 0.0085, '#a9bdb2')
  text('JETS', slotAt(4, 0)[0] - TILE.width / 2, PLATE.height / 2 - 0.014, 0.0085, '#a9bdb2')
  text('FACTORY', RESET.x, RESET.y - 0.017, 0.0058, '#e6c9bf', 'center')

  const knobs = new Map<string, THREE.Object3D>(), bulbs: { id: string, m: THREE.MeshStandardMaterial }[] = []
  const tile = (p: Part, [x, y]: Point, spare: boolean) => {
    const type = PARTS[p.kind], l = x - TILE.width / 2, jacks = type.inputs.length > 0
    group.add(mesh(G.tile, FAMILY[p.kind], x, y, TILE.thick / 2))
    const left = l + (jacks && !spare ? 0.0075 : 0.004)
    text(type.name, left, y + 0.0175, type.name.length > 8 ? 0.0068 : 0.0082)
    if (p.axis && !spare) text(NAMES[p.axis], left, y + 0.0075, 0.0082, '#ffd9a0', 'left', 700)
    if (spare) return
    if (type.inputs.length > 1) type.inputs.forEach((n, i) => text(n, l + 0.0075, y + 0.012 - 0.024 * i - (i ? -0.0055 : 0.0075), 0.0075, '#dfe6f2'))
    if (type.output) group.add(mesh(G.jack, M.brass, x + TILE.width / 2, y, 0.011), mesh(G.hole, M.hole, x + TILE.width / 2, y, 0.0112))
    type.inputs.forEach((_, i) => { const [u, v] = inputAt(p, i); group.add(mesh(G.jack, M.brass, u, v, 0.011), mesh(G.hole, M.hole, u, v, 0.0112)) })
    if (type.knob) {
      const k = new THREE.Group(), at = type.knob.stops.indexOf(p.value!) / (type.knob.stops.length - 1)
      k.add(mesh(G.knob, M.knob, 0, 0, 0.0045), box(M.mark, 0.0016, KNOB.r * 0.95, 0.0008, 0, KNOB.r * 0.45, 0.0092))
      k.position.set(x + KNOB.x, y + KNOB.y, TILE.thick)
      k.rotation.z = (0.5 - at) * 1.6 * Math.PI
      group.add(k)
      knobs.set(p.id, k)
      text(setting(p), l + (jacks ? 0.0075 : 0.004), y - (type.inputs.length > 1 ? 0.0195 : 0.0145), 0.0085, '#ffffff', 'left', 700)
    }
    if (p.kind === 'lamp') { const m = std('#fff1d6', 0.3); bulbs.push({ id: p.id, m }); group.add(mesh(G.bulb, m, x + 0.01, y - 0.004, TILE.thick)) }
  }
  for (const p of board.parts) tile(p, slotAt(p.col, p.row), false)
  SPARES.forEach((kind, i) => tile({ id: '', kind, col: 0, row: 0, ...(PARTS[kind].axes ? { axis: 'ahead' as Axis } : {}) }, spareAt(i), true))
  texture.needsUpdate = true

  const wires: { wire: Wire, m: THREE.MeshStandardMaterial }[] = []
  for (const wire of board.wires) {
    const line = cableOf(board, wire)
    if (!line) continue
    const m = std('#2a2624', 0.6)
    group.add(tube(line, m), mesh(G.plug, m, ...line[0]), mesh(G.plug, m, ...line.at(-1)!))
    wires.push({ wire, m })
  }
  group.add(mesh(new THREE.CylinderGeometry(RESET.r, RESET.r * 1.1, 0.008, 24).rotateX(Math.PI / 2), M.reset, RESET.x, RESET.y, 0.004))
  return {
    group, wires, bulbs, knobs,
    dispose() {
      const shared = new Set<unknown>(Object.values(G))
      group.traverse(o => { if (o instanceof THREE.Mesh && !shared.has(o.geometry)) o.geometry.dispose() })
      for (const w of wires) w.m.dispose()
      for (const b of bulbs) b.m.dispose()
    },
  }
}
const tube = (line: [number, number, number][], m: THREE.Material) =>
  new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(line.map(p => new THREE.Vector3(...p))), 24, 0.0017, 7), m)

const AMBER = new THREE.Color(1, 0.5, 0.13), BLUE = new THREE.Color(0.2, 0.5, 1)
/** A cable's or a lamp's glow at a voltage: brighter with it, less than in step, so that a tenth of a volt still shows. */
const glow = (m: THREE.MeshStandardMaterial, v: number, nits: number) =>
  m.emissive.copy(v < 0 ? BLUE : AMBER).multiplyScalar(nitsToRadiance(Math.abs(v) < 0.005 ? 0 : nits * Math.pow(Math.abs(v) / RAIL, 0.6)))

type Drag =
  | { kind: 'wire', from: Part, lifted?: Wire }
  | { kind: 'back', to: Part, port: number }
  | { kind: 'knob', part: Part, y: number, done: number }
  | { kind: 'part', part: Part, x: number, y: number, moved: boolean }
  | { kind: 'spare', spare: PartKind }

export default function Pack({ body }: { body: Body }) {
  const { camera, gl } = useThree()

  const scene = useMemo(() => {
    const root = new THREE.Group(), holder = new THREE.Group(), plate = new THREE.Group()
    root.matrixAutoUpdate = false
    root.visible = false
    root.add(buildPack(), holder)
    holder.position.set(0, BOARD.y, BOARD.z)
    holder.rotation.x = -BOARD.lean
    holder.add(plate)
    const back = box(M.plate, PLATE.width, PLATE.height, 0.014, 0, 0, -0.007)
    back.layers.enable(SHADOW_LAYER)
    plate.add(back)
    for (const [w, h, x, y] of [[PLATE.width + 0.024, 0.012, 0, PLATE.height / 2 + 0.006], [PLATE.width + 0.024, 0.012, 0, -PLATE.height / 2 - 0.006], [0.012, PLATE.height, PLATE.width / 2 + 0.006, 0], [0.012, PLATE.height, -PLATE.width / 2 - 0.006, 0]]) {
      plate.add(box(M.frame, w, h, 0.026, x, y, -0.003))
    }
    const labels = canvasPlane(PLATE.width, PLATE.height, PX)
    // Its lettering is in luminous paint, faint, so that it reads in the dark.
    const print_ = new THREE.MeshStandardMaterial({ map: labels.texture, emissiveMap: labels.texture, transparent: true, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2 })
    const print = mesh(labels.geometry, print_, 0, 0, TILE.thick + 0.0004)
    const meter = canvasPlane(METER.width, METER.height, 2600)
    const face = mesh(meter.geometry, new THREE.MeshBasicMaterial({ map: meter.texture }), METER.x, METER.y, 0.0012)
    plate.add(print, face)
    // The other side.
    const sheet = canvasPlane(PLATE.width, PLATE.height, 1000 * SHEET_PX)
    const back_ = mesh(sheet.geometry, new THREE.MeshBasicMaterial({ map: sheet.texture }), 0, 0, -0.0148)
    back_.rotation.y = Math.PI
    plate.add(back_)

    // The gas of each jet, as faint as it is: two jets a side for each axis but the sideways one.
    const plume = new THREE.ConeGeometry(0.07, 0.5, 24, 12, true).translate(0, -0.25, 0)
    // Thinning as it spreads: density falls as the cone's section grows.
    const along = plume.attributes.position, fade = new Float32Array(along.count * 3)
    for (let i = 0; i < along.count; i++) fade.fill(0.02 / Math.max(0.02, (-along.getY(i) / 0.5 + 0.14) ** 2) * Math.max(0, 1 + along.getY(i) / 0.5), 3 * i, 3 * i + 3)
    plume.setAttribute('color', new THREE.BufferAttribute(fade, 3))
    const gas = ([['up', 0, -1, 0], ['up', 0, 1, 0], ['ahead', 0, 0, 1], ['ahead', 0, 0, -1], ['across', -1, 0, 0], ['across', 1, 0, 0]] as [Axis, number, number, number][]).flatMap(([axis, x, y, z], i) => [-1, 1].map(s => {
      const m = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }), o = mesh(plume, m, s * 0.4, 0.62, -0.1)
      // The cone opens the way the gas goes, against the push.
      o.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), new THREE.Vector3(x, y, z))
      root.add(o)
      return { o, m, axis, sign: i % 2 ? -1 : 1 }
    }))

    // A lamp on a stalk over the board, and a light to find it by.
    const reading = new THREE.Object3D()
    reading.position.set(0, LAMP.y, LAMP.z)
    holder.add(reading)
    const beacon = mesh(new THREE.SphereGeometry(0.022, 16, 12), std('#ffb45a', 0.4), 0, 0.89, -0.08)
    root.add(beacon)
    return { root, plate, labels, meter, sheet, sheetFace: back_.material as THREE.MeshBasicMaterial, gas, reading, beacon, print: print_, face: face.material as THREE.MeshBasicMaterial }
  }, [])

  const st = useMemo(() => ({
    built: null as ReturnType<typeof buildBoard> | null, key: '', downKey: '', board: null as Board | null, draft: null as Board | null, edits: 0,
    at: [9, 9] as Point, hit: null as Hit | null, drag: null as Drag | null, ghost: null as THREE.Object3D | null, trace: new Float32Array(150), shown: '', since: 0,
    tiles: new TileHands(), plan: null as string | null, plans: 0, held: false, drawn: '', turned: ui.side === 'tiles' ? Math.PI : 0, held_: undefined as string | undefined, shaded: { t: 0, p: new THREE.Vector3() },
    ray: new THREE.Raycaster(), mouse: new THREE.Vector2(), inv: new THREE.Matrix4(), blink: 0,
  }), [])

  useEffect(() => {
    const { reading, beacon } = scene
    const pack = () => game.runner?.world.packs[game.localId], down = () => !!pack()?.down, about = () => !!pack()?.down || !!pack()?.out
    const off = [
      // A small reading lamp of some 200 lumens: about 100 lux on the board, a dim desk's.
      addLamp({ at: reading, candela: () => (down() ? 60 : 0), color: new THREE.Color(1, 0.9, 0.75), angle: 0.75, penumbra: 0.7, zone: 'anywhere' }),
      addLamp({ at: beacon, candela: () => (about() && !ui.board ? 3 * st.blink : 0), color: new THREE.Color(1, 0.6, 0.2), zone: 'anywhere' }),
    ]
    return () => { off.forEach(f => f()); st.built?.dispose() }
  }, [scene, st])

  // Hands.
  useEffect(() => {
    const dom = gl.domElement
    const world = () => game.runner!.world.packs[game.localId]
    const board = () => st.draft ?? world().board
    const edit = (f: (b: Board) => Board) => {
      const was = board(), next = f(was)
      if (next === was) return
      const n = ++st.edits
      st.draft = next
      submit(game.runner!, { type: 'rewire', player: game.localId, board: next }, () => { if (n === st.edits) st.draft = null })
    }
    const point = (e: PointerEvent | WheelEvent, z: number = TILE.thick) => {
      const r = dom.getBoundingClientRect()
      st.mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2)
      st.ray.setFromCamera(st.mouse, camera)
      const ray = st.ray.ray.clone().applyMatrix4(st.inv.copy(scene.plate.matrixWorld).invert())
      const k = (z - ray.origin.z) / ray.direction.z
      st.at = [ray.origin.x + k * ray.direction.x, ray.origin.y + k * ray.direction.y]
      st.hit = pick(board(), ...st.at)
    }
    // The tiles' side: mm, as seen from behind.
    const lay = (plan: string) => {
      if (plan === (st.plan ?? world().tiles.plan)) return
      const n = ++st.plans
      st.plan = plan
      submit(game.runner!, { type: 'lay-tiles', player: game.localId, plan }, () => { if (n === st.plans) st.plan = null })
    }
    const planNow = () => st.plan ?? world().tiles.plan
    const pointSheet = (e: PointerEvent): Point => { point(e, -0.0148); st.hit = null; return [-1000 * st.at[0], -1000 * st.at[1]] }
    const pressSheet = (e: PointerEvent) => {
      const did = st.tiles.press(planNow(), ...pointSheet(e), e.button === 2)
      st.held = true
      if (did.plan) { lay(did.plan); click(800) }
      else if (did.touch) { submit(game.runner!, { type: 'touch-pad', player: game.localId, pad: did.touch }); click(1500) }
      else if (did.act === 'send') sendPack()
      else if (did.act === 'side') { ui.side = 'circuit'; clunk(); uiChanged() }
      else if (st.tiles.over?.kind === 'button') click(700)
    }
    const working = () => ui.board && !ui.menu && !!world()?.down
    const onDown = (e: PointerEvent) => {
      if (!working()) return
      if (ui.side === 'tiles') { pressSheet(e); return }
      if (e.button !== 0) return
      point(e)
      const h = st.hit
      if (!h) return
      if (h.kind === 'output') st.drag = { kind: 'wire', from: h.part }
      else if (h.kind === 'input' || h.kind === 'wire') {
        const wires = h.kind === 'wire' ? [h.wire] : board().wires.filter(w => w.to === h.part.id && w.port === h.port), wire = wires.at(-1)
        const from = wire && board().parts.find(p => p.id === wire.from)
        if (wire && from) { st.drag = { kind: 'wire', from, lifted: wire }; edit(b => unplug(b, wire)); plugOut() }
        else if (h.kind === 'input') st.drag = { kind: 'back', to: h.part, port: h.port }
      } else if (h.kind === 'knob') st.drag = { kind: 'knob', part: h.part, y: e.clientY, done: 0 }
      else if (h.kind === 'part') st.drag = { kind: 'part', part: h.part, x: e.clientX, y: e.clientY, moved: false }
      else if (h.kind === 'spare') { st.drag = { kind: 'spare', spare: h.spare }; click(700) }
      else if (h.kind === 'reset') { edit(factoryBoard); clunk() }
    }
    const onMove = (e: PointerEvent) => {
      if (!working()) return
      if (ui.side === 'tiles') {
        const at = pointSheet(e)
        lay(st.tiles.drag(planNow(), ...at))
        return
      }
      point(e)
      const d = st.drag
      if (d?.kind === 'knob') {
        // A stop for every 14 pixels, up for more.
        const by = Math.round((d.y - e.clientY) / 14)
        if (by !== d.done) { const was = board(); edit(b => turn(b, d.part.id, by - d.done)); if (st.draft && st.draft !== was) click(); d.done = by }
      } else if (d?.kind === 'part' && !d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6) { d.moved = true; click(700) }
    }
    const onMenu = (e: Event) => { if (working()) e.preventDefault() }
    const onUp = (e: PointerEvent) => {
      if (st.held) { st.held = false; st.tiles.release(); return }
      const d = st.drag
      st.drag = null
      if (!d || !working()) return
      point(e)
      const h = st.hit
      if (d.kind === 'wire') {
        const port = h?.kind === 'input' ? h.port : h && (h.kind === 'part' || h.kind === 'knob') ? freeInput(board(), h.part) : null
        if (port !== null && h && 'part' in h) { edit(b => plug(b, { from: d.from.id, to: h.part.id, port })); plugIn() }
      } else if (d.kind === 'back') {
        if (h && 'part' in h && PARTS[h.part.kind].output && h.kind !== 'input') { edit(b => plug(b, { from: h.part.id, to: d.to.id, port: d.port })); plugIn() }
      } else if (d.kind === 'part') {
        if (!d.moved) { if (d.part.axis) { edit(b => nextAxis(b, d.part.id)); click() } }
        else if (h?.kind === 'slot') { edit(b => move(b, d.part.id, h.col, h.row)); click(600) }
        // Over the spares or off the board: it goes back to them, its cables off.
        else if (!h || h.kind === 'spare' || h.kind === 'reset') { edit(b => takeOff(b, d.part.id)); plugOut() }
      } else if (d.kind === 'spare' && h?.kind === 'slot') { edit(b => addPart(b, d.spare, h.col, h.row)); click(600) }
    }
    const onWheel = (e: WheelEvent) => {
      if (!working() || st.drag || ui.side === 'tiles') return
      point(e)
      const h = st.hit
      if (h && (h.kind === 'knob' || h.kind === 'part') && PARTS[h.part.kind].knob) { const was = board(); edit(b => turn(b, h.part.id, e.deltaY < 0 ? 1 : -1)); if (board() !== was) click() }
    }
    dom.addEventListener('pointerdown', onDown)
    dom.addEventListener('contextmenu', onMenu)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    dom.addEventListener('wheel', onWheel, { passive: true })
    return () => {
      dom.removeEventListener('pointerdown', onDown)
      dom.removeEventListener('contextmenu', onMenu)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      dom.removeEventListener('wheel', onWheel)
      dom.style.cursor = ''
    }
  }, [gl, camera, scene, st])

  useFrame((_, dt) => {
    const pack = game.runner?.world.packs[game.localId], me = game.runner?.world.players[game.localId], { root, plate, reading } = scene
    const out = me?.bodyId === body.params.id ? pack?.out : undefined
    const downKey = out ? 'out' : pack?.down && me?.bodyId === body.params.id ? pack.down.p.join() : ''
    if (downKey !== st.downKey) {
      st.downKey = downKey
      root.visible = !!downKey
      if (pack?.down) { packMatrix(pack.down, root.matrix); root.matrixWorldNeedsUpdate = true }
      renderer.shadowsChanged(true)
      reading.rotation.set(-Math.atan2(LAMP.y, LAMP.z), 0, 0)
    }
    if (!downKey || !pack) { st.drag = null; st.held = false; return }
    if (out) {
      // Between two ticks: where it was a moment before the last, by its speed over the ground.
      const t = worldTime(game.runner!.world), v = load(out.vel, _v).sub(corotatingVelocity(body, load(out.pos, _a), _b))
      toBodyFixed(body, t, v, v)
      const p = lonePosition(pack, body, t, _a)!.addScaledVector(v, game.renderTime - t)
      p.addScaledVector(_b.copy(p).normalize(), -PACK_RADIUS)
      packMatrix({ p: [p.x, p.y, p.z], facing: [-out.ahead[0], -out.ahead[1], -out.ahead[2]] }, root.matrix)
      root.matrixWorldNeedsUpdate = true
      // Its shadow follows it in steps of 3 cm, no oftener than fifteen times a second.
      if (t - st.shaded.t > 1 / 15 && p.distanceTo(st.shaded.p) > 0.03 && p.distanceTo(toBodyFixed(body, game.renderTime, game.renderPos, _b)) < 60) { st.shaded.t = t; st.shaded.p.copy(p); renderer.shadowsChanged(true) }
    }
    if (st.held_ !== pack.holds) { if (pack.holds) clunk(); st.held_ = pack.holds }
    // Its board turns over in about a third of a second.
    const side = ui.side === 'tiles' ? Math.PI : 0
    if (st.turned !== side) {
      st.turned = Math.abs(side - st.turned) < 0.01 ? side : st.turned + (side - st.turned) * Math.min(1, 10 * dt)
      plate.rotation.y = st.turned
      renderer.shadowsChanged(true)
    } else if (plate.rotation.y !== side) plate.rotation.y = side
    const tiles = { plan: st.plan ?? pack.tiles.plan, live: pack.tiles.live }
    if (st.turned > 0.1) {
      const drawn = `${tiles.plan}${tiles.live}${st.tiles.tool}${ui.board ? JSON.stringify(st.tiles.over) : ''}`
      if (drawn !== st.drawn) { st.drawn = drawn; drawSheet(scene.sheet.g, SHEET_PX, tiles, st.tiles); scene.sheet.texture.needsUpdate = true }
      scene.sheetFace.color.setScalar(nitsToRadiance(75))
    }
    const board = st.draft ?? pack.board
    // Only a changed board is built again; a world that is loaded has a new object with the same in it.
    if (board !== st.board) {
      st.board = board
      const key = JSON.stringify(board)
      if (key !== st.key) {
        st.key = key
        if (st.built) { plate.remove(st.built.group); st.built.dispose() }
        st.built = buildBoard(board, scene.labels)
        plate.add(st.built.group)
      }
    }
    const volts_ = pack.run.out
    for (const w of st.built!.wires) glow(w.m, volts_[w.wire.from] ?? 0, 220)
    for (const b of st.built!.bulbs) glow(b.m, volts_[b.id] ?? 0, 900)
    for (const { o, m, axis, sign } of scene.gas) {
      const f = Math.max(0, sign * pack.push[axis])
      o.visible = f > 0.01
      o.scale.set(0.4 + 0.6 * f, 0.3 + 0.7 * f, 0.4 + 0.6 * f)
      m.color.setRGB(0.75, 0.85, 1).multiplyScalar(nitsToRadiance(12 * f))
    }
    scene.print.emissive.setScalar(nitsToRadiance(9))
    scene.face.color.setScalar(nitsToRadiance(60))
    st.blink = game.renderTime % 2 < 0.25 ? 1 : 0
    ;(scene.beacon.material as THREE.MeshStandardMaterial).emissive.setRGB(1, 0.5, 0.12).multiplyScalar(nitsToRadiance(st.blink * 20000 + 10))
    drawMeter(scene.meter, st, pack, board, dt)
    drawGhost(plate, st)
    if (ui.board && ui.side === 'tiles') gl.domElement.style.cursor = st.tiles.over?.kind === 'cell' ? 'crosshair' : st.tiles.over ? 'pointer' : 'default'
    else if (ui.board) gl.domElement.style.cursor = st.drag ? 'grabbing' : !st.hit || st.hit.kind === 'slot' ? 'default' : st.hit.kind === 'reset' ? 'pointer' : st.hit.kind === 'knob' ? 'ns-resize' : 'grab'
    else if (gl.domElement.style.cursor) gl.domElement.style.cursor = ''
  })

  return <primitive object={scene.root} />
}

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _v = new THREE.Vector3()

interface Hands { at: Point, hit: Hit | null, drag: Drag | null, ghost: THREE.Object3D | null, trace: Float32Array, shown: string, since: number }

/** What you hold: a part, or the end of a cable. */
function drawGhost(plate: THREE.Group, st: Hands): void {
  if (st.ghost) {
    plate.remove(st.ghost)
    if (st.ghost instanceof THREE.Mesh && st.ghost.geometry !== G.tile) st.ghost.geometry.dispose()
    st.ghost = null
  }
  const d = st.drag
  if (d?.kind === 'wire') st.ghost = tube(cable(outputAt(d.from), st.at), M.band)
  else if (d?.kind === 'back') st.ghost = tube(cable(st.at, inputAt(d.to, d.port)), M.band)
  else if (d?.kind === 'spare' || (d?.kind === 'part' && d.moved)) st.ghost = mesh(G.tile, M.ghost, st.at[0], st.at[1], 0.02)
  if (st.ghost) plate.add(st.ghost)
}

/** The strip along the foot of the board: what is under your finger, what it carries, and how that went in the last seconds. */
function drawMeter({ g, canvas, texture }: ReturnType<typeof canvasPlane>, st: Hands, pack: PackState, board: Board, dt: number): void {
  const h = st.drag?.kind === 'knob' ? { kind: 'knob' as const, part: board.parts.find(p => p.id === (st.drag as { part: Part }).part.id) ?? st.drag.part } : st.hit
  const { out } = pack.run, sum = (id: string, port: number) => Math.max(-RAIL, Math.min(RAIL, board.wires.filter(w => w.to === id && w.port === port).reduce((s, w) => s + (out[w.from] ?? 0), 0)))
  let title = '', about = 'Touch a part, a socket or a cable to read it.', v: number | null = null, id = ''
  const find = (q: string) => board.parts.find(p => p.id === q)
  if (h && ui.board) {
    if (h.kind === 'output' || h.kind === 'part') {
      const type = PARTS[h.part.kind]
      title = nameOf(h.part); about = h.part.axis ? `${type.about} (${SIGNS[h.part.axis]})` : type.about; id = h.part.id; v = out[id] ?? 0
    } else if (h.kind === 'knob') { const k = PARTS[h.part.kind].knob!; title = nameOf(h.part); about = `its knob: ${h.part.value} ${k.unit}. ${PARTS[h.part.kind].about}`; id = h.part.id; v = out[id] ?? 0 }
    else if (h.kind === 'input') { title = `${nameOf(h.part)}, ${PARTS[h.part.kind].inputs[h.port]}`; about = 'socket: cables that meet here add up'; id = `${h.part.id}.${h.port}`; v = sum(h.part.id, h.port) }
    else if (h.kind === 'wire') { const a = find(h.wire.from), b = find(h.wire.to); title = a && b ? `${nameOf(a)} → ${nameOf(b)}` : ''; about = 'pull it off, or plug it in elsewhere'; id = `${h.wire.from}>`; v = out[h.wire.from] ?? 0 }
    else if (h.kind === 'spare') { title = PARTS[h.spare].name; about = PARTS[h.spare].about }
    else if (h.kind === 'reset') { title = 'FACTORY'; about = 'puts everything back as it came' }
  }
  if (id !== st.shown) { st.shown = id; st.trace.fill(v ?? 0) }
  // Thirty readings a second: five seconds of them across the strip.
  st.since += dt
  if (st.since < 1 / 30) return
  st.since = 0
  st.trace.copyWithin(0, 1)
  st.trace[st.trace.length - 1] = v ?? 0
  const w = canvas.width, H = canvas.height, k = H / 120
  g.fillStyle = '#07130f'
  g.fillRect(0, 0, w, H)
  g.textBaseline = 'middle'
  g.textAlign = 'left'
  g.fillStyle = '#9df5c8'
  g.font = `700 ${40 * k}px "JetBrains Mono", monospace`
  g.fillText(title, 24 * k, 36 * k)
  g.fillStyle = '#6fbf9b'
  g.font = `500 ${32 * k}px "JetBrains Mono", monospace`
  g.fillText(about, 24 * k, 84 * k, w * 0.72)
  if (v !== null) {
    const x0 = w * 0.78, x1 = w - 20 * k
    g.strokeStyle = '#1f4a3b'
    g.lineWidth = 2 * k
    g.beginPath(); g.moveTo(x0, H / 2); g.lineTo(x1, H / 2); g.stroke()
    g.strokeStyle = '#9df5c8'
    g.lineWidth = 4 * k
    g.beginPath()
    st.trace.forEach((q, i) => g.lineTo(x0 + ((x1 - x0) * i) / (st.trace.length - 1), H / 2 - (q / RAIL) * 0.42 * H))
    g.stroke()
    g.textAlign = 'right'
    g.fillStyle = '#d8ffee'
    g.font = `700 ${40 * k}px "JetBrains Mono", monospace`
    g.fillText(volts(v), x0 - 24 * k, 36 * k)
  }
  texture.needsUpdate = true
}
