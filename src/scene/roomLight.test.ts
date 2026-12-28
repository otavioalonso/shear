import { describe, expect, it } from 'vitest'
import { newHomeWorld } from '../sim/home'
import { DERELICT_ID } from '../sim/derelict'
import { bakeRoom, roomPlan, type RoomPlan } from './roomLight'

const grey = (a: number) => [a, a, a]
const colors = { floor: grey(0.2), wall: grey(0.7), ceiling: grey(0.85), pier: grey(0.35), desk: grey(0.08), rack: grey(0.02), step: grey(0.25) }

describe('light in a room', () => {
  it('in a closed room of one colour, bounced light averages what an integrating sphere gives: Φ ρ / A (1 − ρ)', () => {
    const rho = 0.5, R = 5, H = 6
    const plan: RoomPlan = {
      R, y0: 0, y1: H, pier: 0, boxes: [], gaps: [], well: null, panels: [{ x: 0, z: 0, turn: 0 }], half: [0.6, 0.6],
      rgb: { floor: grey(rho), wall: grey(rho), ceiling: grey(rho), pier: grey(rho) },
    }
    const size: [number, number, number] = [16, 12, 16]
    const { bounce, flow } = bakeRoom(plan, { sees: size, bounce: size, rays: 200, bounces: 12, samples: 4 })
    // Mean over the walls, floor and ceiling, by the cells next to them.
    const [nx, ny, nz] = size
    let sum = 0, area = 0
    const add = (i: number, j: number, k: number, n: number[], a: number) => {
      const c = 4 * ((k * ny + j) * nx + i)
      sum += a * bounce[c] * Math.max(0, 1 + n[0] * flow[c] + n[1] * flow[c + 1] + n[2] * flow[c + 2]); area += a
    }
    const cell = (2 * R) / nx
    for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
      const x = (i + 0.5) * cell - R, z = (k + 0.5) * cell - R
      if (Math.hypot(x, z) < R) { add(i, 0, k, [0, 1, 0], cell * cell); add(i, ny - 1, k, [0, -1, 0], cell * cell) }
    }
    for (let a = 0; a < 64; a++) for (let j = 0; j < ny; j++) {
      const s = Math.sin((a * Math.PI) / 32), c = Math.cos((a * Math.PI) / 32), r = R - 0.4
      add(Math.floor((s * r + R) / cell), j, Math.floor((c * r + R) / cell), [-s, 0, -c], (2 * Math.PI * R * H) / 64 / ny)
    }
    // The panel's flux at radiance 1: π × its area.
    const flux = Math.PI * 1.44, A = 2 * Math.PI * R * R + 2 * Math.PI * R * H
    expect(sum / area / ((flux * rho) / (A * (1 - rho)))).toBeGreaterThan(0.85)
    expect(sum / area / ((flux * rho) / (A * (1 - rho)))).toBeLessThan(1.15)
  })

  it('in the control room, four panels of 3,000 cd/m² give the 300 lux it is designed for, and there is shadow under the desks', () => {
    const b = newHomeWorld('me').structures[DERELICT_ID].building!
    const plan = roomPlan(b, colors)!
    expect(plan.panels.length).toBe(4)
    expect(plan.gaps.length).toBe(5) // four windows and the door
    const t = performance.now()
    const { sees, seesSize, bounce } = bakeRoom(plan)
    expect(performance.now() - t).toBeLessThan(15000)
    // Under each lamp: L A / d² straight down, and what comes back.
    const L = 3000, d = plan.y1 - plan.y0 - 0.02, direct = (L * 4 * 1.8 * 0.6) / (d * d + 1.08)
    const at = (x: number, y: number, z: number) => {
      const [nx, ny, nz] = seesSize
      return 4 * ((Math.floor((0.5 + z / (2 * plan.R)) * nz) * ny + Math.floor(((y - plan.y0) / (plan.y1 - plan.y0)) * ny)) * nx + Math.floor((0.5 + x / (2 * plan.R)) * nx))
    }
    let mean = 0
    for (let i = 0; i < bounce.length; i += 4) mean += (bounce[i] * L) / (bounce.length / 4)
    expect(direct + mean).toBeGreaterThan(250)
    expect(direct + mean).toBeLessThan(500)
    const p = plan.panels[0], under = at(p.x, plan.y0 + 0.3, p.z)
    expect(sees[under]).toBe(255)
    // On the floor behind the big screen's wall, the lamps on the room's far side are hidden.
    const hidden = at(-14.2, plan.y0 + 0.5, 0)
    expect(Math.min(...sees.slice(hidden, hidden + 4))).toBe(0)
  }, 30000)
})
