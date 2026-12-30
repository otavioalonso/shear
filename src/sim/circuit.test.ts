import { describe, expect, it } from 'vitest'
import { JET_LAG, RAIL, SENSOR_LAG, cleanBoard, factoryBoard, newRun, stepBoard, type Board, type Senses } from './circuit'
import { SIM_DT } from './player'

const still = (): Senses => ({ stick: { ahead: 0, across: 0, up: 0 }, speed: { ahead: 0, across: 0, up: 0 }, height: 0, wrist: false })
/** Run a board that is held still, for so many seconds; what `watch` puts out, tick by tick. */
function bench(board: Board, seconds: number, watch: string, senses = still()): number[] {
  const run = newRun(), seen: number[] = []
  for (let i = 0; i < seconds / SIM_DT; i++) { stepBoard(board, run, senses, SIM_DT); seen.push(run.out[watch]) }
  return seen
}
/** A body on the ahead jets alone, no gravity: speeds, tick by tick. */
function fly(board: Board, thrust: number, seconds: number, stick: number, start = 0): number[] {
  const run = newRun(), senses = still(), seen: number[] = []
  senses.speed.ahead = start
  senses.stick.ahead = stick
  for (let i = 0; i < seconds / SIM_DT; i++) { senses.speed.ahead += thrust * stepBoard(board, run, senses, SIM_DT).ahead * SIM_DT; seen.push(senses.speed.ahead) }
  return seen
}
const gain = (g: number) => { const b = factoryBoard(); b.parts.find(p => p.id === 'diff-ahead')!.value = g; return b }

describe('circuits', () => {
  it('the factory board brings you to the speed you ask for, and to a stop', () => {
    expect(fly(factoryBoard(), 12, 8, 1).at(-1)).toBeCloseTo(40, 1)
    expect(fly(factoryBoard(), 12, 8, 0, 40).at(-1)).toBeCloseTo(0, 1)
  })
  it('without the speed sensor\'s wire it only knows how to push: speed grows as thrust × time, and stays', () => {
    const b = factoryBoard()
    b.wires = b.wires.filter(w => w.from !== 'speed-ahead')
    // Late by the jets' lag and the two ticks through the parts.
    expect(fly(b, 12, 70, 1).at(-1)).toBeCloseTo(12 * (70 - JET_LAG - 2 * SIM_DT), 0)
    expect(fly(b, 12, 30, 0, 300).at(-1)).toBeCloseTo(300, 6)
  })
  it('wobbles for ever past the gain at which theory says it must', () => {
    // An integrator (the body) behind two lags τ and a delay d: it is on the
    // brink where ω(1 + τ²ω²) = K and 2 atan(τω) + ωd = π/2 (Nyquist). The
    // delay: a tick each into the sensor, the amplifier and the jets, less
    // half a tick for each of the three that answer within the tick they are
    // worked out in (both lags, and the speed itself).
    const tau = SENSOR_LAG, delay = 1.5 * SIM_DT
    expect(JET_LAG).toBe(tau)
    let w = 1
    while (2 * Math.atan(tau * w) + w * delay < Math.PI / 2) w += 0.001
    // K = thrust × gain × (V per m/s) / (V for full thrust).
    const brink = (w * (1 + (tau * w) ** 2)) / (12 * 0.1 / RAIL)
    expect(brink).toBeGreaterThan(100)
    expect(brink).toBeLessThan(500) // so the knob goes past it, and its 100 is safe
    const swing = (g: number) => { const v = fly(gain(g), 12, 20, 0, 0.01), at = (a: number, b: number) => Math.max(...v.slice(a / SIM_DT, b / SIM_DT).map(Math.abs)); return at(18, 20) / at(4, 6) }
    expect(swing(0.93 * brink)).toBeLessThan(0.7)
    expect(swing(1.07 * brink)).toBeGreaterThan(1.4)
  })
  it('makes what nobody built in: a lamp that blinks, from "more than" and "slow" in a ring', () => {
    const b = cleanBoard({
      parts: [{ id: 'k', kind: 'knob', col: 0, row: 0, value: 5 }, { id: 'c', kind: 'compare', col: 1, row: 0 }, { id: 's', kind: 'slow', col: 2, row: 0, value: 0.5 },
        // A little of what it puts out is added to what it compares with: it lets go later than it catches.
        { id: 'a', kind: 'amp', col: 3, row: 0, value: 0.2 }, { id: 'l', kind: 'lamp', col: 4, row: 0 }],
      wires: [{ from: 'k', to: 'c', port: 0 }, { from: 'a', to: 'c', port: 0 }, { from: 's', to: 'c', port: 1 }, { from: 'c', to: 's', port: 0 }, { from: 'c', to: 'a', port: 0 }, { from: 'c', to: 'l', port: 0 }],
    })!
    const lamp = bench(b, 20, 'l'), ons = lamp.filter((v, i) => i > 0 && v > 5 && lamp[i - 1] < 5).length
    // On from 5 V up to 7 V, off back down to 5 V: τ (ln(5/3) + ln(7/5)) = 0.42 s a time, and a few ticks through the ring.
    expect(20 / ons).toBeGreaterThan(0.42)
    expect(20 / ons).toBeLessThan(0.5)
  })
  it('adds what meets in one input, stores, and lets through only when told', () => {
    const b: Board = {
      parts: [{ id: 'a', kind: 'knob', col: 0, row: 0, value: 2 }, { id: 'b', kind: 'knob', col: 0, row: 1, value: -0.5 }, { id: 's', kind: 'store', col: 1, row: 0, value: 0.1 }, { id: 'w', kind: 'wrist', col: 0, row: 2 }, { id: 'r', kind: 'relay', col: 2, row: 0 }],
      wires: [{ from: 'a', to: 's', port: 0 }, { from: 'b', to: 's', port: 0 }, { from: 's', to: 'r', port: 0 }, { from: 'w', to: 'r', port: 1 }],
    }
    expect(bench(b, 10, 's').at(-1)).toBeCloseTo(1.5, 1)
    expect(bench(b, 10, 'r').at(-1)).toBe(0)
    expect(bench(b, 10, 'r', { ...still(), wrist: true }).at(-1)).toBeCloseTo(1.5, 1)
  })
  it('takes only boards that can be', () => {
    const good = factoryBoard()
    expect(cleanBoard(JSON.parse(JSON.stringify(good)))).toEqual(good)
    const broken = (f: (b: Board) => void) => { const b = factoryBoard(); f(b); return cleanBoard(b) }
    expect(broken(b => { b.parts[1].id = b.parts[0].id })).toBeNull()
    expect(broken(b => { b.parts[1].row = 0 })).toBeNull()
    expect(broken(b => { b.parts[0].kind = 'constructor' as never })).toBeNull()
    expect(broken(b => { b.parts[0].value = NaN })).toBeNull()
    expect(broken(b => { b.wires[0].port = 2 })).toBeNull()
    expect(broken(b => { b.wires[0].from = 'jet-up' })).toBeNull()
    expect(broken(b => { b.parts[2].value = 60 })!.parts[2].value).toBe(50)
    expect(cleanBoard(null)).toBeNull()
  })
})
