import {
  BLANK, COPPER, EMPTY, GATES, ORDERS, PADS, SHEETS, TILE_COLS, TILE_ROWS, letterAt, oneWay, padAt, put, stroke,
  type Cell, type Order, type Pad, type Tiles,
} from '../sim/tiles'
import { PLATE } from './boardLayout'

/**
 * The other side of a jetpack's board: the sheet of tiles that gives it its
 * orders (sim/tiles.ts), a row of tools to lay them with, and a line that
 * says what is under your finger. Where everything is, mm from the middle
 * of the plate (x to the right, y down), what a hand does there, and how it
 * is drawn.
 */
const CELL = 17.8
const LEFT = (-TILE_COLS * CELL) / 2, TOP = (-1000 * PLATE.height) / 2 + 12
const BELOW = TOP + TILE_ROWS * CELL

interface Button { id: string, x: number, y: number, w: number, h: number, label: string, about: string }
const row = (y: number, h: number, items: [id: string, w: number, label: string, about: string][]): Button[] => {
  let x = LEFT
  return items.map(([id, w, label, about]) => { const b = { id, x, y, w, h, label, about }; x += w + 5; return b })
}
export const TOOLS: Button[] = row(BELOW + 9, 26, [
  [COPPER, 74, 'COPPER', 'draw a wire; begin on a tile to wipe instead'],
  ...['G', 'g', 'W', 'w', 'H', 'h'].map((k): [string, number, string, string] => [k, 76, GATES[k].name, GATES[k].about]),
  ['one-way', 76, 'ONE WAY', 'put it in a level wire: pulses pass to the right only; again, to the left only'],
])
export const BUTTONS: Button[] = row(BELOW + 41, 24, [
  ...Object.entries(SHEETS).map(([k, s]): [string, number, string, string] => [`sheet-${k}`, 58, s.name, {
    hop: 'a sheet to begin from: one pulse, one hop', later: 'a sheet to begin from: longer wires bring a pulse later; touch TAP', round: 'a sheet to begin from: touch TAP, and it goes round for ever',
  }[k] ?? '']),
  ['blank', 58, 'WIPE', 'an empty sheet'], ['undo', 58, 'UNDO', 'takes back what you did last'],
  ['send', 166, 'SEND IT OFF', 'let it go, and it does what the tiles say (Enter)'],
  ['side', 118, 'OTHER SIDE', 'turn the board over, to its circuit (V)'],
])
const PAD_ABOUT: Record<Pad | Order, string> = {
  start: 'sends a pulse in when it sets out; touch it to try', clock: 'sends a pulse in every 0.6 s', tap: 'sends a pulse in when you press T, wherever it is; touch it to try',
  up: 'a metre up for every pulse', down: 'a metre down for every pulse', ahead: 'a metre ahead for every pulse: away from you, as it stands now', back: 'a metre back for every pulse',
  left: 'a metre to the left for every pulse', right: 'a metre to the right for every pulse', grab: 'closes its claw on what lies close below it',
}

export type Spot = { kind: 'cell', cell: Cell } | { kind: 'pad', pad: Pad | Order } | { kind: 'button', button: Button }

/** What is at a point, mm. */
export function spotAt(x: number, y: number): Spot | null {
  for (const button of [...TOOLS, ...BUTTONS]) if (x >= button.x && x <= button.x + button.w && y >= button.y && y <= button.y + button.h) return { kind: 'button', button }
  const col = Math.floor((x - LEFT) / CELL), r = Math.floor((y - TOP) / CELL)
  if (r < 0 || r >= TILE_ROWS) return null
  // A pad's name beside the sheet is as good as the pad.
  const pad = padAt(Math.max(0, Math.min(TILE_COLS - 1, col)), r)
  if (pad && col >= -3 && col < TILE_COLS + 3) return { kind: 'pad', pad }
  return col >= 0 && col < TILE_COLS ? { kind: 'cell', cell: [col, r] } : null
}
/** The middle of a cell, mm. */
export const cellAt = ([col, r]: Cell): [number, number] => [LEFT + (col + 0.5) * CELL, TOP + (r + 0.5) * CELL]

/** What you do with your hands on it. */
export class Hands {
  tool: string = COPPER
  over: Spot | null = null
  private last: Cell | null = null
  private wiping = false
  private undone: string[] = []

  /** Pressed at a point: the plan that comes of it, a pad touched, or something the view must do. */
  press(plan: string, x: number, y: number, wipe = false): { plan?: string, touch?: 'start' | 'tap', act?: 'send' | 'side' } {
    const s = (this.over = spotAt(x, y))
    if (s?.kind === 'pad') return s.pad === 'start' || s.pad === 'tap' ? { touch: s.pad } : {}
    if (s?.kind === 'button') {
      const { id } = s.button
      if (TOOLS.includes(s.button)) this.tool = id
      else if (id === 'send' || id === 'side') return { act: id }
      else if (id === 'undo') return { plan: this.undone.pop() ?? plan }
      else return { plan: this.keep(plan, id === 'blank' ? BLANK : SHEETS[id.slice(6)].plan) }
      return {}
    }
    if (!s) return {}
    if (this.tool === 'one-way' && !wipe) {
      const right = oneWay(plan, s.cell, true)
      return { plan: this.keep(plan, right === plan ? oneWay(plan, s.cell, false) : right) }
    }
    this.wiping = wipe || letterAt(plan, s.cell) === (this.tool === 'one-way' ? COPPER : this.tool)
    this.last = s.cell
    this.keep(plan)
    return { plan: this.mark(plan, s.cell) }
  }
  /** Moved to a point; a plan if that drew something. */
  drag(plan: string, x: number, y: number): string {
    this.over = spotAt(x, y)
    if (!this.last || this.over?.kind !== 'cell') return plan
    const from = this.last
    this.last = this.over.cell
    // Gates are set one by one; only copper is drawn, and anything wiped.
    if (!this.wiping && this.tool !== COPPER) return plan
    return stroke(from, this.last).reduce((p, c) => this.mark(p, c), plan)
  }
  release(): void { this.last = null }
  private mark(plan: string, cell: Cell): string { return put(plan, cell, this.wiping ? EMPTY : this.tool) }
  private keep(was: string, now = ''): string { if (was !== now && this.undone.at(-1) !== was) this.undone = [...this.undone.slice(-60), was]; return now }
}

// --- Drawing --------------------------------------------------------------------

type G = CanvasRenderingContext2D
const COLORS = { ground: '#2c8f7c', wall: '#7c5cc4', holding: '#c08a2b' }
const INK = '#dfe9e6', FAINT = '#7f958e'
const type = (g: G, size: number, weight = 600) => { g.font = `${weight} ${size}px "Inter", "Helvetica Neue", Arial, sans-serif` }

/** A gate: ground is a bar below, a wall a bar to the right, holding a thing in the claw; crossed out, the lack of it. */
function gateIcon(g: G, letter: string, x: number, y: number, s: number): void {
  const { feels, when } = GATES[letter]
  g.fillStyle = COLORS[feels]
  g.fillRect(x, y, s, s)
  g.fillStyle = '#f4f8f6'
  if (feels === 'ground') g.fillRect(x + 0.18 * s, y + 0.62 * s, 0.64 * s, 0.18 * s)
  else if (feels === 'wall') g.fillRect(x + 0.62 * s, y + 0.18 * s, 0.18 * s, 0.64 * s)
  else { g.beginPath(); g.arc(x + s / 2, y + s / 2, 0.2 * s, 0, 2 * Math.PI); g.fill() }
  if (when) return
  g.strokeStyle = '#12100e'
  g.lineWidth = 0.15 * s
  g.beginPath(); g.moveTo(x + 0.14 * s, y + 0.86 * s); g.lineTo(x + 0.86 * s, y + 0.14 * s); g.stroke()
}

/** The cells, from (0, 0), `c` a side: copper, gates, and the pulses on them. */
export function drawCells(g: G, { plan, live }: Pick<Tiles, 'plan' | 'live'>, c: number): void {
  const gap = 0.05 * c, s = c - 2 * gap
  for (let i = 0; i < plan.length; i++) {
    const k = plan[i], x = (i % TILE_COLS) * c + gap, y = Math.floor(i / TILE_COLS) * c + gap
    if (k === EMPTY) continue
    if (GATES[k]) gateIcon(g, k, x, y, s)
    else { g.fillStyle = '#74431f'; g.fillRect(x, y, s, s) }
    if (live[i] === '0') continue
    g.fillStyle = live[i] === '1' ? '#fff6d8' : '#ff9a2e'
    if (GATES[k]) { g.lineWidth = 0.16 * c; g.strokeStyle = g.fillStyle; g.strokeRect(x + 0.08 * c, y + 0.08 * c, s - 0.16 * c, s - 0.16 * c) }
    else g.fillRect(x, y, s, s)
  }
}
/** The pads' names, beside the sheet; bright while a pulse is on them. */
export function drawPadNames(g: G, live: string, c: number, size: number): void {
  type(g, size, 700)
  g.textBaseline = 'middle'
  for (const [names, col] of [[PADS, 0], [ORDERS, TILE_COLS - 1]] as const) for (const [name, r] of Object.entries(names)) {
    g.fillStyle = live[r * TILE_COLS + col] !== '0' ? '#fff1c4' : INK
    g.textAlign = col ? 'left' : 'right'
    g.fillText(name.toUpperCase(), col ? (TILE_COLS + 0.3) * c : -0.3 * c, (r + 0.5) * c)
  }
}

/** The whole side, on a canvas of `px` pixels to the mm. */
export function drawSheet(g: G, px: number, tiles: Pick<Tiles, 'plan' | 'live'>, hands: Hands): void {
  const { width, height } = g.canvas
  g.setTransform(1, 0, 0, 1, 0, 0)
  g.fillStyle = '#0d1a1c'
  g.fillRect(0, 0, width, height)
  g.setTransform(px, 0, 0, px, width / 2 + LEFT * px, height / 2 + TOP * px)
  g.fillStyle = '#132427'
  g.fillRect(0, 0, TILE_COLS * CELL, TILE_ROWS * CELL)
  g.fillStyle = '#0d1a1c'
  for (let col = 0; col < TILE_COLS; col++) for (let r = 0; r < TILE_ROWS; r++) g.fillRect(col * CELL + 0.4, r * CELL + 0.4, CELL - 0.8, CELL - 0.8)
  drawCells(g, tiles, CELL)
  drawPadNames(g, tiles.live, CELL, 8.6)
  const over = hands.over
  g.lineWidth = 0.9
  if (over?.kind === 'cell') { g.strokeStyle = '#d7f4ec'; g.strokeRect(over.cell[0] * CELL + 0.5, over.cell[1] * CELL + 0.5, CELL - 1, CELL - 1) }
  g.setTransform(px, 0, 0, px, width / 2, height / 2)
  g.textBaseline = 'middle'
  for (const b of [...TOOLS, ...BUTTONS]) {
    const chosen = b.id === hands.tool, hot = over?.kind === 'button' && over.button === b, send = b.id === 'send'
    g.fillStyle = send ? (hot ? '#f0a04a' : '#d17f2c') : chosen ? '#31565a' : hot ? '#264348' : '#1a3034'
    g.beginPath(); g.roundRect(b.x, b.y, b.w, b.h, 4); g.fill()
    if (chosen) { g.strokeStyle = '#ffd9a0'; g.stroke() }
    const tool = TOOLS.includes(b)
    if (tool) {
      const s = 13, x = b.x + 6, y = b.y + (b.h - s) / 2
      if (GATES[b.id]) gateIcon(g, b.id, x, y, s)
      else { g.fillStyle = '#a5682f'; if (b.id === COPPER) g.fillRect(x, y, s, s); else for (const [u, v] of [[0, 1], [1, 0], [1, 1], [1, 2], [2, 0], [2, 2], [3, 1]]) g.fillRect(x + u * 3.4, y + 1.6 + v * 3.4, 3, 3) }
    }
    type(g, tool ? 7 : 9, 700)
    g.fillStyle = send ? '#1c1005' : INK
    g.textAlign = tool ? 'left' : 'center'
    g.fillText(b.label, tool ? b.x + 23 : b.x + b.w / 2, b.y + b.h / 2 + 0.5, b.w - (tool ? 26 : 8))
  }
  // The line at the foot: what is under your finger.
  let title = 'TILES', about = 'A pulse lights copper that has one or two lit neighbours. Every pulse that comes to a pad on the right is an order.'
  if (over?.kind === 'pad') { title = over.pad.toUpperCase(); about = PAD_ABOUT[over.pad] }
  else if (over?.kind === 'button') { title = over.button.label; about = over.button.about }
  else if (over?.kind === 'cell') {
    const k = letterAt(tiles.plan, over.cell)
    if (GATES[k]) { title = GATES[k].name; about = GATES[k].about }
  }
  g.textAlign = 'left'
  const y = BELOW + 82
  type(g, 11, 700)
  g.fillStyle = '#ffd9a0'
  g.fillText(title, LEFT + 2, y)
  const w = g.measureText(title).width
  type(g, 10, 500)
  g.fillStyle = FAINT
  g.fillText(about, LEFT + 12 + w, y)
}
