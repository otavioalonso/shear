/**
 * Small sounds of things you touch. No air to speak of carries sound here:
 * what you hear comes through your hands and boots, short and dull.
 */
let ctx: AudioContext | null = null

/** A struck thing: a tone that dies away in `decay` s, with a little noise at its start. */
function strike(hz: number, decay: number, volume: number): void {
  if (typeof AudioContext === 'undefined') return
  ctx ??= new AudioContext()
  if (ctx.state === 'suspended') void ctx.resume()
  const t = ctx.currentTime, tone = ctx.createOscillator(), level = ctx.createGain(), dull = ctx.createBiquadFilter()
  tone.type = 'triangle'
  tone.frequency.setValueAtTime(hz * 1.5, t)
  tone.frequency.exponentialRampToValueAtTime(hz, t + 0.01)
  level.gain.setValueAtTime(volume, t)
  level.gain.exponentialRampToValueAtTime(1e-4, t + decay)
  dull.type = 'lowpass'
  dull.frequency.value = 2500
  tone.connect(dull).connect(level).connect(ctx.destination)
  tone.start(t)
  tone.stop(t + decay)
}

/** A knob's stop, a switch. */
export const click = (hz = 1300) => strike(hz, 0.03, 0.12)
/** A plug going in, and coming out. */
export const plugIn = () => { strike(520, 0.06, 0.25); strike(1900, 0.02, 0.1) }
export const plugOut = () => strike(760, 0.045, 0.18)
/** Something heavy set down, or shouldered. */
export const clunk = () => { strike(95, 0.22, 0.5); strike(340, 0.05, 0.15) }
