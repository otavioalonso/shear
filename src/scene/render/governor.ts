/**
 * Chooses the resolution that keeps the motion smooth. It watches how long
 * frames take to come, and draws fewer pixels when they fall behind 60 a
 * second, more when there may be room. The temporal filter fills in the
 * rest (pipeline.ts).
 */
const TARGET = 1000 / 60      // ms: a frame at 60 per second
const STEPS = [0.5, 0.58, 0.67, 0.77, 0.88, 1]
const WINDOW = 24             // frames looked at before a change

export function createGovernor() {
  let step = STEPS.length - 1, times: number[] = [], wait = 60, smoothed = 1000 / 60
  /** How many windows in a row had room to spare, and how many are asked for: more after each step up that had to be taken back. */
  let spare = 0, patience = 3, raised = false
  return {
    get fps() { return 1000 / smoothed },
    scale(delta: number): number {
      const ms = delta * 1000
      // A hidden tab or a long hitch says nothing about the card.
      if (ms > 1000) { times = []; return STEPS[step] }
      smoothed += (ms - smoothed) * 0.05
      if (wait > 0) { wait--; return STEPS[step] }
      times.push(ms)
      if (times.length < WINDOW) return STEPS[step]
      const median = times.sort((a, b) => a - b)[WINDOW >> 1]
      times = []
      if (median > TARGET * 1.15 && step > 0) {
        // Cost goes about as the number of pixels: take as many steps as that says are needed, at most two.
        step = Math.max(0, step - (median > TARGET * 1.6 ? 2 : 1))
        if (raised) patience = Math.min(40, patience * 2)
        raised = false
        spare = 0
        wait = 12
      } else if (median < TARGET * 1.08 && step < STEPS.length - 1) {
        // Frames cannot come faster than the screen shows them, so room to spare only shows by trying.
        if (++spare >= patience) { step++; spare = 0; raised = true; wait = 12 }
      } else spare = 0
      return STEPS[step]
    },
  }
}
