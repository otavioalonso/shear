import { AXES, COLS, PARTS, ROWS, type Axis, type Board, type Part, type PartKind, type Wire } from '../sim/circuit'

/**
 * Where everything is on a jetpack's board, m from the middle of its plate
 * (x to the right, y up), and what lies under a point of it: what the board
 * is drawn from (Pack.tsx), and what your hand finds.
 */
export const PLATE = { width: 0.728, height: 0.462 }
export const TILE = { width: 0.062, height: 0.05, thick: 0.008 }
const PITCH = { x: 0.076, y: 0.058 }
const LEFT = -PLATE.width / 2 + 0.02 + PITCH.x / 2, TOP = PLATE.height / 2 - 0.03 - PITCH.y / 2
/** The spare parts: as many of each as you like. */
export const SPARES: readonly PartKind[] = ['stick', 'speed', 'height', 'wrist', 'knob', 'lamp', 'jet', 'diff', 'amp', 'compare', 'relay', 'slow', 'store']
const TRAY = { x: PLATE.width / 2 - 0.02 - 0.034 - 0.068, y: TOP, dx: 0.068, dy: 0.0555, rows: 7 }
export const METER = { x: -0.075, y: -PLATE.height / 2 + 0.036, width: 0.54, height: 0.046 }
/** The button that puts the factory's board back: where a fourteenth spare would lie. */
export const RESET = { x: TRAY.x + TRAY.dx, y: TRAY.y - 6 * TRAY.dy, r: 0.011 }
export const JACK = 0.0035
export const KNOB = { x: 0.013, y: -0.007, r: 0.0085 }

export type Point = [number, number]
export const slotAt = (col: number, row: number): Point => [LEFT + col * PITCH.x, TOP - row * PITCH.y]
export const spareAt = (i: number): Point => [TRAY.x + Math.floor(i / TRAY.rows) * TRAY.dx, TRAY.y - (i % TRAY.rows) * TRAY.dy]
export const inputAt = (p: Pick<Part, 'col' | 'row' | 'kind'>, port: number): Point => {
  const [x, y] = slotAt(p.col, p.row), n = PARTS[p.kind].inputs.length
  return [x - TILE.width / 2, y + (n > 1 ? 0.012 - 0.024 * port : 0)]
}
export const outputAt = (p: Pick<Part, 'col' | 'row'>): Point => { const [x, y] = slotAt(p.col, p.row); return [x + TILE.width / 2, y] }

/** A cable from an output to an input, hanging a little and standing off the board: points along it, m, z off the plate. */
export function cable(from: Point, to: Point, points = 20): [number, number, number][] {
  const d = Math.hypot(to[0] - from[0], to[1] - from[1]), out = Math.min(0.03, 0.008 + 0.3 * d), lift = 0.012 + Math.min(0.03, 0.12 * d), sag = 0.05 * d
  const p = [[from[0], from[1], 0.012], [from[0] + out, from[1] - sag, lift], [to[0] - out, to[1] - sag, lift], [to[0], to[1], 0.012]]
  return Array.from({ length: points + 1 }, (_, i) => {
    const t = i / points, s = 1 - t, b = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t]
    return [0, 1, 2].map(k => b.reduce((sum, w, j) => sum + w * p[j][k], 0)) as [number, number, number]
  })
}

export type Hit =
  | { kind: 'output', part: Part }
  | { kind: 'input', part: Part, port: number }
  | { kind: 'knob', part: Part }
  | { kind: 'wire', wire: Wire }
  | { kind: 'part', part: Part }
  | { kind: 'spare', spare: PartKind }
  | { kind: 'reset' }
  | { kind: 'slot', col: number, row: number }

const near = (a: Point, x: number, y: number) => Math.hypot(a[0] - x, a[1] - y)
/** What a finger at (x, y) is on: the nearest socket within a centimetre first, for they are small. */
export function pick(board: Board, x: number, y: number): Hit | null {
  let best: Hit | null = null, least = 0.0105
  for (const part of board.parts) {
    if (PARTS[part.kind].output) { const d = near(outputAt(part), x, y); if (d < least) { least = d; best = { kind: 'output', part } } }
    PARTS[part.kind].inputs.forEach((_, port) => { const d = near(inputAt(part, port), x, y); if (d < least) { least = d; best = { kind: 'input', part, port } } })
  }
  if (best) return best
  for (const part of board.parts) {
    if (!PARTS[part.kind].knob) continue
    const [px, py] = slotAt(part.col, part.row)
    if (near([px + KNOB.x, py + KNOB.y], x, y) < 0.0115) return { kind: 'knob', part }
  }
  least = 0.0045
  for (const wire of board.wires) {
    const line = cableOf(board, wire)
    for (let i = 1; line && i < line.length; i++) {
      const [ax, ay] = line[i - 1], ux = line[i][0] - ax, uy = line[i][1] - ay, l = ux * ux + uy * uy
      const t = l ? Math.max(0, Math.min(1, ((x - ax) * ux + (y - ay) * uy) / l)) : 0
      const d = near([ax + t * ux, ay + t * uy], x, y)
      if (d < least) { least = d; best = { kind: 'wire', wire } }
    }
  }
  if (best) return best
  const on = ([cx, cy]: Point) => Math.abs(x - cx) < TILE.width / 2 && Math.abs(y - cy) < TILE.height / 2
  for (const part of board.parts) if (on(slotAt(part.col, part.row))) return { kind: 'part', part }
  for (let i = 0; i < SPARES.length; i++) if (on(spareAt(i))) return { kind: 'spare', spare: SPARES[i] }
  if (near([RESET.x, RESET.y], x, y) < RESET.r * 1.4) return { kind: 'reset' }
  const col = Math.round((x - LEFT) / PITCH.x), row = Math.round((TOP - y) / PITCH.y)
  return col >= 0 && row >= 0 && col < COLS && row < ROWS ? { kind: 'slot', col, row } : null
}

/** The cable of a wire of this board. */
export function cableOf(board: Board, w: Wire) {
  const from = board.parts.find(p => p.id === w.from), to = board.parts.find(p => p.id === w.to)
  return from && to ? cable(outputAt(from), inputAt(to, w.port)) : null
}

// --- What hands do to it: each gives a new board ----------------------------

export const same = (a: Wire, b: Wire) => a.from === b.from && a.to === b.to && a.port === b.port
export const plug = (b: Board, w: Wire): Board => (b.wires.some(v => same(v, w)) ? b : { ...b, wires: [...b.wires, w] })
export const unplug = (b: Board, w: Wire): Board => ({ ...b, wires: b.wires.filter(v => !same(v, w)) })
const change = (b: Board, id: string, to: Partial<Part>): Board => ({ ...b, parts: b.parts.map(p => (p.id === id ? { ...p, ...to } : p)) })
export const move = (b: Board, id: string, col: number, row: number) => change(b, id, { col, row })
export const takeOff = (b: Board, id: string): Board => ({ parts: b.parts.filter(p => p.id !== id), wires: b.wires.filter(w => w.from !== id && w.to !== id) })
/** A knob, so many stops on. */
export function turn(b: Board, id: string, by: number): Board {
  const p = b.parts.find(q => q.id === id), stops = p && PARTS[p.kind].knob?.stops
  if (!stops) return b
  const at = Math.max(0, stops.indexOf(p.value!))
  return change(b, id, { value: stops[Math.max(0, Math.min(stops.length - 1, at + by))] })
}
/** A stick, a speed sensor or a jet, set to the next direction. */
export function nextAxis(b: Board, id: string): Board {
  const p = b.parts.find(q => q.id === id)
  return p?.axis ? change(b, id, { axis: AXES[(AXES.indexOf(p.axis) + 1) % AXES.length] }) : b
}
export function addPart(b: Board, kind: PartKind, col: number, row: number): Board {
  let n = 1
  while (b.parts.some(p => p.id === `${kind}${n}`)) n++
  const { axes, knob } = PARTS[kind]
  return { ...b, parts: [...b.parts, { id: `${kind}${n}`, kind, col, row, ...(axes ? { axis: 'ahead' as Axis } : {}), ...(knob ? { value: knob.start } : {}) }] }
}
/** Where this part would take a wire dropped on it: its first input with none, or else its first. */
export function freeInput(b: Board, p: Part): number | null {
  const n = PARTS[p.kind].inputs.length
  if (!n) return null
  for (let port = 0; port < n; port++) if (!b.wires.some(w => w.to === p.id && w.port === port)) return port
  return 0
}
