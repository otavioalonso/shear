/**
 * Tiles that give a jetpack its orders. A sheet of square cells: copper, and
 * pulses that run along it, by the rules of Brian Silverman's Wireworld
 * (1987; A. K. Dewdney, Scientific American, January 1990). Every beat, at
 * once for all cells:
 *
 * - a pulse's head becomes its tail, and a tail becomes copper again;
 * - copper becomes a head if exactly one or two of its eight neighbours are.
 *
 * That is all there is to it, and it is enough to build any computer. Three
 * kinds of cell are ours: pads at the left edge, which send a pulse in when
 * something happens; pads at the right edge, which give an order for every
 * pulse that reaches them; and gates, copper that a pulse can enter only
 * while what the gate feels is so.
 */
export const TILE_COLS = 36
export const TILE_ROWS = 19
/** Ticks to a beat: twenty beats a second, slow enough to watch. A pulse takes 1.8 s across the sheet. */
export const BEAT = 6
/** Beats between two pulses of the clock pad. A wire carries one every 3 at most. */
export const CLOCK = 12

export type Pad = 'start' | 'clock' | 'tap'
export type Order = 'up' | 'down' | 'ahead' | 'back' | 'left' | 'right' | 'grab'
/** Row of each pad: the first in the leftmost column, the others in the rightmost. */
export const PADS: Record<Pad, number> = { start: 3, clock: 9, tap: 15 }
export const ORDERS: Record<Order, number> = { up: 0, ahead: 3, back: 6, left: 9, right: 12, down: 15, grab: 18 }

/** What a gate can feel. */
export interface Feel {
  /** Ground, or a floor, close under its feet (pack.ts says how close). */
  ground: boolean
  /** Something close ahead of it. */
  wall: boolean
  /** It carries something. */
  holding: boolean
}

export const NOTHING: Feel = { ground: false, wall: false, holding: false }

export const EMPTY = '.', COPPER = '#'
/** Gates by their letter on the sheet: a capital is open while it feels the thing, a small one while it does not. */
export const GATES: Record<string, { feels: keyof Feel, when: boolean, name: string, about: string }> = {
  G: { feels: 'ground', when: true, name: 'GROUND', about: 'lets pulses in while there is ground close below' },
  g: { feels: 'ground', when: false, name: 'NO GROUND', about: 'lets pulses in while there is no ground close below' },
  W: { feels: 'wall', when: true, name: 'WALL', about: 'lets pulses in while something is close ahead' },
  w: { feels: 'wall', when: false, name: 'NO WALL', about: 'lets pulses in while the way ahead is clear' },
  H: { feels: 'holding', when: true, name: 'HOLDING', about: 'lets pulses in while the claw holds something' },
  h: { feels: 'holding', when: false, name: 'EMPTY CLAW', about: 'lets pulses in while the claw is empty' },
}

export interface Tiles {
  /** What is laid, row by row from the top: one letter a cell. */
  plan: string
  /** Where pulses are: 0 none, 1 a head, 2 a tail. */
  live: string
  /** Running (else it lies still, without pulses). */
  on: boolean
  /** Ticks since it was started. */
  ticks: number
  /** Pads touched and not yet sent in. */
  touched: Pad[]
}

const SIZE = TILE_COLS * TILE_ROWS
const at = (col: number, row: number) => row * TILE_COLS + col
const still = '0'.repeat(SIZE)
const inputs = new Map<number, Pad>(Object.entries(PADS).map(([k, row]) => [at(0, row), k as Pad]))
const outputs = new Map<number, Order>(Object.entries(ORDERS).map(([k, row]) => [at(TILE_COLS - 1, row), k as Order]))
/** The pad at a cell, if one is there. */
export const padAt = (col: number, row: number): Pad | Order | undefined => inputs.get(at(col, row)) ?? outputs.get(at(col, row))

export const newTiles = (plan = SHEETS.hop.plan): Tiles => ({ plan, live: still, on: false, ticks: 0, touched: [] })

/** A plan as it may be laid: the right size, known letters, the pads where they belong; null if it is none. */
export function cleanPlan(plan: unknown): string | null {
  if (typeof plan !== 'string' || plan.length !== SIZE) return null
  let out = ''
  for (let i = 0; i < SIZE; i++) {
    const c = plan[i]
    if (c !== EMPTY && c !== COPPER && !Object.hasOwn(GATES, c)) return null
    out += inputs.has(i) || outputs.has(i) ? COPPER : c
  }
  return out
}

/** Lay another plan; pulses go on where there still is something to run on. */
export function lay(tiles: Tiles, plan: string): void {
  tiles.live = [...tiles.live].map((s, i) => (plan[i] === EMPTY ? '0' : s)).join('')
  tiles.plan = plan
}

/** Start it, with a pulse from START; or stop it, and every pulse is gone. */
export function run(tiles: Tiles, on: boolean): void {
  if (tiles.on === on) return
  tiles.on = on
  tiles.ticks = 0
  tiles.live = still
  tiles.touched = on ? ['start'] : []
}

export function touch(tiles: Tiles, pad: Pad): void {
  if (tiles.on && tiles.touched.length < 4) tiles.touched.push(pad)
}

/** One tick; returns the orders given in it. `feel` is asked only on a beat, and only if there is a gate. */
export function stepTiles(tiles: Tiles, feel: () => Feel): Order[] {
  if (!tiles.on || tiles.ticks++ % BEAT) return []
  const { plan, live } = tiles, beat = (tiles.ticks - 1) / BEAT, orders: Order[] = []
  let felt: Feel | null = null
  const next: string[] = new Array(SIZE)
  for (let row = 0, i = 0; row < TILE_ROWS; row++) for (let col = 0; col < TILE_COLS; col++, i++) {
    const c = plan[i], s = live[i]
    if (c === EMPTY) next[i] = '0'
    else if (s !== '0') next[i] = s === '1' ? '2' : '0'
    else if (inputs.has(i)) {
      const pad = inputs.get(i)!, k = tiles.touched.indexOf(pad)
      if (k >= 0) tiles.touched.splice(k, 1)
      next[i] = k >= 0 || (pad === 'clock' && beat % CLOCK === 0) ? '1' : '0'
    } else {
      let heads = 0
      for (let y = Math.max(0, row - 1); y <= Math.min(TILE_ROWS - 1, row + 1); y++) for (let x = Math.max(0, col - 1); x <= Math.min(TILE_COLS - 1, col + 1); x++) if (live[at(x, y)] === '1') heads++
      const gate = GATES[c]
      const fires = (heads === 1 || heads === 2) && (!gate || (felt ??= feel())[gate.feels] === gate.when)
      next[i] = fires ? '1' : '0'
      if (fires && outputs.has(i)) orders.push(outputs.get(i)!)
    }
  }
  tiles.live = next.join('')
  return orders
}

// --- Laying -------------------------------------------------------------------

export type Cell = [col: number, row: number]

export function put(plan: string, [col, row]: Cell, letter: string): string {
  if (col < 0 || row < 0 || col >= TILE_COLS || row >= TILE_ROWS || padAt(col, row)) return plan
  const i = at(col, row)
  return plan[i] === letter ? plan : plan.slice(0, i) + letter + plan.slice(i + 1)
}
export const letterAt = (plan: string, [col, row]: Cell): string => plan[at(col, row)] ?? EMPTY

/** The cells from one to another in king's steps, both included: a stroke of the pencil. */
export function stroke([x, y]: Cell, [X, Y]: Cell): Cell[] {
  const cells: Cell[] = [[x, y]]
  while (x !== X || y !== Y) cells.push([(x += Math.sign(X - x)), (y += Math.sign(Y - y))])
  return cells
}

/** A wire through the corners given. */
export const wire = (plan: string, ...corners: Cell[]): string =>
  corners.slice(1).flatMap((c, i) => stroke(corners[i], c)).reduce((p, c) => put(p, c, COPPER), plan)

/**
 * A one-way piece in a level wire, its gap at `cell`: a pulse that comes to
 * the gap goes round it over both sides and joins again beyond; from the
 * other side it meets three heads at once, and stops.
 */
export const oneWay = (plan: string, [col, row]: Cell, right = true): string => {
  const f = right ? -1 : 1
  let p = put(put(plan, [col, row], EMPTY), [col + f, row], COPPER)
  for (const s of [-1, 1]) p = put(put(p, [col, row + s], COPPER), [col + f, row + s], COPPER)
  return p
}

export const BLANK = cleanPlan(EMPTY.repeat(SIZE))!
const R = TILE_COLS - 1

/** Sheets to begin from: each shows one idea, none solves anything. */
export const SHEETS: Record<string, { name: string, plan: string }> = {
  hop: { name: 'HOP', plan: wire(BLANK, [0, 3], [30, 3], [33, 0], [R, 0]) },
  /** Longer wires bring the pulse later: one touch, three orders, one after the other. */
  later: {
    name: 'LATER',
    plan: wire(wire(wire(BLANK, [0, 15], [4, 15], [4, 0], [R, 0]),
      [4, 3], [8, 3], [8, 6], [10, 6], [10, 3], [12, 3], [12, 6], [14, 6], [14, 3], [R, 3]),
    [4, 15], [8, 15], ...[8, 12, 16, 20, 24].flatMap((x): Cell[] => [[x, 15], [x, 10], [x + 2, 10], [x + 2, 15]]), [R, 15]),
  },
  /** A pulse that goes round for ever, and gives an order each time it passes. */
  round: { name: 'ROUND', plan: oneWay(wire(wire(wire(BLANK, [0, 15], [6, 15], [6, 9]), [6, 9], [6, 6], [16, 6], [16, 12], [6, 12], [6, 9]), [16, 6], [19, 3], [R, 3]), [11, 12], false) },
}
