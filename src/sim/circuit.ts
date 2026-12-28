/**
 * Circuits that work: parts in the slots of a board, wires between them, and
 * a signal on every wire. What a board does follows from what is on it and
 * nothing else; nowhere does the game know what a circuit is "for".
 *
 * A signal is a voltage from −10 to +10 V, as in an analogue computer or a
 * control loop of the 1960s. Every part works out its output from what its
 * inputs carried a tick ago, so signals take a tick (1/120 s) through each
 * part, and any loop of parts is allowed. Wires that end in the same input
 * add up, as currents do where wires meet. No part gives more than its
 * supply: outputs stop at ±10 V.
 *
 * What is left out: noise, loading (an input takes no current) and drift.
 */
export const RAIL = 10

export type Axis = 'ahead' | 'across' | 'up'
export const AXES: readonly Axis[] = ['ahead', 'across', 'up']

export type PartKind =
  | 'stick' | 'speed' | 'height' | 'wrist' | 'knob'
  | 'diff' | 'amp' | 'compare' | 'relay' | 'slow' | 'store'
  | 'lamp' | 'jet'

export interface Part {
  id: string
  kind: PartKind
  /** Slot on the board. */
  col: number
  row: number
  /** For parts that come one for each direction. */
  axis?: Axis
  /** Where its knob points (PARTS[kind].knob). */
  value?: number
}

/** From a part's output to one of another's inputs. */
export interface Wire { from: string, to: string, port: number }

export interface Board { parts: Part[], wires: Wire[] }

/** What the parts of a board have at the moment: what each puts out, V, and what some remember. */
export interface Run { out: Record<string, number>, mem: Record<string, number> }
export const newRun = (): Run => ({ out: {}, mem: {} })

export const COLS = 7
export const ROWS = 6
export const MAX_WIRES = 80

interface PartType {
  name: string
  /** What it does, in a few words, for whoever puts a probe to it. */
  about: string
  /** Names of its inputs. */
  inputs: readonly string[]
  output: boolean
  axes?: true
  /** The settings of its knob, in order; the unit they are in; where it stands when new. */
  knob?: { stops: readonly number[], unit: string, start: number }
}

const signs = (v: readonly number[]) => [...v].reverse().map(x => -x).concat(v)

export const PARTS: Record<PartKind, PartType> = {
  stick: { name: 'STICK', about: 'what your hands ask for', inputs: [], output: true, axes: true, knob: { stops: [1, 2, 3, 4, 6, 8, 10], unit: 'V at full', start: 4 } },
  speed: { name: 'SPEED', about: 'speed over the ground, 1 V for 10 m/s', inputs: [], output: true, axes: true },
  height: { name: 'HEIGHT', about: 'height over the ground, 1 V for 10 m', inputs: [], output: true },
  wrist: { name: 'WRIST', about: 'the switch on your wrist (B): 10 V while on', inputs: [], output: true },
  knob: { name: 'VOLTS', about: 'always the same voltage', inputs: [], output: true, knob: { stops: [...signs([0.1, 0.2, 0.5, 1, 2, 3, 4, 5, 7, 10]).slice(0, 10), 0, 0.1, 0.2, 0.5, 1, 2, 3, 4, 5, 7, 10], unit: 'V', start: 1 } },
  diff: { name: 'DIFFERENCE', about: 'the first less the second, times its gain', inputs: ['+', '−'], output: true, knob: { stops: [1, 2, 5, 10, 20, 50, 100, 200, 500], unit: '×', start: 50 } },
  amp: { name: 'TIMES', about: 'its input, times its gain', inputs: ['in'], output: true, knob: { stops: signs([0.1, 0.2, 0.5, 1, 2, 5, 10]), unit: '×', start: -1 } },
  compare: { name: 'MORE THAN', about: '10 V while the first is more than the second', inputs: ['+', '−'], output: true },
  relay: { name: 'RELAY', about: 'lets its input through while the other is over 1 V', inputs: ['in', 'on'], output: true },
  slow: { name: 'SLOW', about: 'follows its input, late and smoothly', inputs: ['in'], output: true, knob: { stops: [0.1, 0.2, 0.5, 1, 2, 5], unit: 's', start: 0.5 } },
  store: { name: 'STORE', about: 'fills while its input is positive, empties while negative', inputs: ['in'], output: true, knob: { stops: [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2], unit: 'V a second for each V', start: 0.1 } },
  lamp: { name: 'LAMP', about: 'glows', inputs: ['in'], output: false },
  jet: { name: 'JETS', about: 'push: 10 V is all they have, less than nothing is the other way', inputs: ['in'], output: false, axes: true },
}

/** What the world tells the sensors: sticks −1..1, speeds over the ground m/s, height m. */
export interface Senses {
  stick: Record<Axis, number>
  speed: Record<Axis, number>
  height: number
  wrist: boolean
}

/** s: how late a speed sensor's reading is (a Doppler radar averages over about this long), and how long gas takes to fill a thruster's chamber. Both first-order. */
export const SENSOR_LAG = 0.05
export const JET_LAG = 0.05
/** V per m/s and per m. */
export const PER_SPEED = 0.1
export const PER_HEIGHT = 0.1

const clip = (v: number) => (v > RAIL ? RAIL : v < -RAIL ? -RAIL : v)
const NONE: Record<Axis, number> = { ahead: 0, across: 0, up: 0 }

/**
 * One tick of a board, changing `run`. Returns how hard its jets push along
 * each axis, −1..1.
 */
export function stepBoard(board: Board, run: Run, senses: Senses, dt: number): Record<Axis, number> {
  const was = run.out, out: Record<string, number> = {}, mem: Record<string, number> = {}
  const push = { ...NONE }
  const into = new Map<string, number>()
  for (const w of board.wires) {
    const key = `${w.to}.${w.port}`
    into.set(key, (into.get(key) ?? 0) + (was[w.from] ?? 0))
  }
  for (const p of board.parts) {
    const a = clip(into.get(`${p.id}.0`) ?? 0), b = clip(into.get(`${p.id}.1`) ?? 0)
    const k = p.value ?? 0, m = run.mem[p.id] ?? 0
    /** First-order lag: exact for an input that holds still over the tick. Under a nanovolt from it, far below any circuit's noise, it is there. */
    const follow = (to: number, tau: number) => (mem[p.id] = Math.abs(m - to) < 1e-9 ? to : to + (m - to) * Math.exp(-dt / tau))
    switch (p.kind) {
      case 'stick': out[p.id] = clip(k * senses.stick[p.axis!]); break
      case 'speed': out[p.id] = follow(clip(PER_SPEED * senses.speed[p.axis!]), SENSOR_LAG); break
      case 'height': out[p.id] = follow(clip(PER_HEIGHT * senses.height), SENSOR_LAG); break
      case 'wrist': out[p.id] = senses.wrist ? RAIL : 0; break
      case 'knob': out[p.id] = k; break
      case 'diff': out[p.id] = clip(k * (a - b)); break
      case 'amp': out[p.id] = clip(k * a); break
      case 'compare': out[p.id] = a > b ? RAIL : 0; break
      case 'relay': out[p.id] = b > 1 ? a : 0; break
      case 'slow': out[p.id] = follow(a, k); break
      case 'store': out[p.id] = mem[p.id] = clip(m + k * a * dt); break
      case 'lamp': out[p.id] = a; break
      case 'jet': {
        const v = follow(a, JET_LAG)
        out[p.id] = v
        push[p.axis!] = Math.max(-1, Math.min(1, push[p.axis!] + v / RAIL))
      }
    }
  }
  run.out = out
  run.mem = mem
  return push
}

/**
 * The board every jetpack leaves the factory with: three times the same
 * loop, one for each direction. What you ask for, less what you have, times
 * fifty, to the jets: so it brings you to the speed you ask for, and to a
 * stop when you ask for none. That is all that hovering is.
 *
 * (Almost a stop: the up jets only hold your weight if there is a difference
 * to amplify, so it sinks at g / (thrust × gain / 100 m/s) ≈ 0.1 m/s.)
 */
export function factoryBoard(): Board {
  const parts: Part[] = [], wires: Wire[] = []
  AXES.forEach((axis, i) => {
    const row = 2 * i, id = (k: string) => `${k}-${axis}`
    parts.push(
      { id: id('stick'), kind: 'stick', axis, col: 0, row, value: axis === 'up' ? 2 : 4 },
      { id: id('speed'), kind: 'speed', axis, col: 0, row: row + 1 },
      { id: id('diff'), kind: 'diff', col: 2, row, value: 50 },
      { id: id('jet'), kind: 'jet', axis, col: 4, row })
    wires.push({ from: id('stick'), to: id('diff'), port: 0 }, { from: id('speed'), to: id('diff'), port: 1 }, { from: id('diff'), to: id('jet'), port: 0 })
  })
  return { parts, wires }
}

const ID = /^[\w-]{1,24}$/

/** A board made safe to run, from anywhere: null if it is not one. Knobs go to their nearest stop. */
export function cleanBoard(raw: unknown): Board | null {
  const b = raw as Board | null
  if (!b || !Array.isArray(b.parts) || !Array.isArray(b.wires) || b.parts.length > COLS * ROWS || b.wires.length > MAX_WIRES) return null
  const parts: Part[] = [], byId = new Map<string, Part>(), slots = new Set<number>()
  for (const p of b.parts) {
    if (!p || typeof p.id !== 'string' || !ID.test(p.id) || byId.has(p.id) || !Object.hasOwn(PARTS, p.kind)) return null
    if (!Number.isInteger(p.col) || !Number.isInteger(p.row) || p.col < 0 || p.row < 0 || p.col >= COLS || p.row >= ROWS || slots.has(p.row * COLS + p.col)) return null
    const type = PARTS[p.kind]
    if (type.axes ? !AXES.includes(p.axis!) : p.axis !== undefined) return null
    const part: Part = { id: p.id, kind: p.kind, col: p.col, row: p.row }
    if (type.axes) part.axis = p.axis
    if (type.knob) {
      if (!Number.isFinite(p.value)) return null
      part.value = type.knob.stops.reduce((s, v) => (Math.abs(v - p.value!) < Math.abs(s - p.value!) ? v : s))
    }
    slots.add(p.row * COLS + p.col)
    byId.set(p.id, part)
    parts.push(part)
  }
  const wires: Wire[] = [], seen = new Set<string>()
  for (const w of b.wires) {
    const from = byId.get(w?.from), to = byId.get(w?.to)
    if (!from || !to || !PARTS[from.kind].output || !Number.isInteger(w.port) || w.port < 0 || w.port >= PARTS[to.kind].inputs.length) return null
    const key = `${w.from}>${w.to}.${w.port}`
    if (seen.has(key)) continue
    seen.add(key)
    wires.push({ from: w.from, to: w.to, port: w.port })
  }
  return { parts, wires }
}
