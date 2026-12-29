import { describe, expect, it } from 'vitest'
import { BLANK, COPPER, SHEETS, letterAt } from '../sim/tiles'
import { BUTTONS, Hands, TOOLS, cellAt, spotAt } from './tileSheet'
import { PLATE } from './boardLayout'

const at = (id: string): [number, number] => { const b = [...TOOLS, ...BUTTONS].find(q => q.id === id)!; return [b.x + b.w / 2, b.y + b.h / 2] }

describe('the sheet of tiles under your hands', () => {
  it('has all its buttons on the plate, none over another', () => {
    const all = [...TOOLS, ...BUTTONS]
    for (const b of all) {
      expect(b.x).toBeGreaterThan(-500 * PLATE.width)
      expect(b.x + b.w, b.id).toBeLessThan(500 * PLATE.width)
      expect(b.y + b.h).toBeLessThan(500 * PLATE.height)
      expect(spotAt(...at(b.id))).toEqual({ kind: 'button', button: b })
      for (const c of all) if (c !== b) expect(b.x + b.w <= c.x || c.x + c.w <= b.x || b.y + b.h <= c.y || c.y + c.h <= b.y).toBe(true)
    }
  })
  it('draws a wire without gaps however fast the hand goes, and wipes from where there is one', () => {
    const h = new Hands()
    let plan = h.press(BLANK, ...cellAt([5, 8])).plan!
    plan = h.drag(plan, ...cellAt([20, 8]))
    h.release()
    for (let x = 5; x <= 20; x++) expect(letterAt(plan, [x, 8])).toBe(COPPER)
    let less = h.press(plan, ...cellAt([10, 8])).plan!
    less = h.drag(less, ...cellAt([12, 8]))
    h.release()
    expect([9, 10, 11, 12, 13].map(x => letterAt(less, [x, 8])).join('')).toBe('#...#')
    // And takes back a whole stroke at a time.
    expect(h.press(less, ...at('undo')).plan).toBe(plan)
    expect(h.press(plan, ...at('undo')).plan).toBe(BLANK)
    expect(h.press(BLANK, ...at('undo')).plan).toBe(BLANK)
  })
  it('sets gates, turns one-way pieces round, touches pads, and sends it off', () => {
    const h = new Hands()
    h.press(BLANK, ...at('g'))
    expect(letterAt(h.press(BLANK, ...cellAt([7, 7])).plan!, [7, 7])).toBe('g')
    h.release()
    h.press(BLANK, ...at('one-way'))
    const right = h.press(BLANK, ...cellAt([7, 7])).plan!, left = h.press(right, ...cellAt([7, 7])).plan!
    expect(letterAt(right, [6, 6]) + letterAt(right, [8, 6])).toBe('#.')
    expect(letterAt(left, [8, 6])).toBe('#')
    expect(h.press(BLANK, ...cellAt([0, 3]))).toEqual({ touch: 'start' })
    expect(h.press(BLANK, ...cellAt([35, 0]))).toEqual({})
    expect(h.press(BLANK, ...at('send'))).toEqual({ act: 'send' })
    expect(h.press(BLANK, ...at('sheet-round')).plan).toBe(SHEETS.round.plan)
  })
})
