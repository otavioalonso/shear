import { useEffect, useState } from 'react'
import { renderer } from '../scene/render/state'
import { closePhoto, savePhoto } from './photo'
import { useTick } from './useUi'

/** Focus settings the wheel steps through, m; the last is infinity. */
const DISTANCES = [0.7, 1, 1.5, 2, 3, 4, 6, 9, 14, 22, 35, 60, Infinity]
/** f-numbers of the 35 mm lens; 0: a pinhole, everything sharp. */
const STOPS = [0, 1.4, 2.8, 5.6]

/**
 * Photo mode (P): the world stands still, everything over the picture goes,
 * and the frame is taken over and over, each a little apart, until it is as
 * clean as a long exposure. The lens is a 35 mm one: opened up, it is
 * sharp only at the distance the wheel sets.
 */
export default function PhotoMode() {
  const [focus, setFocus] = useState(DISTANCES.length - 1)
  const [stop, setStop] = useState(0)
  useTick(500)
  useEffect(() => {
    renderer.lens = { stop: STOPS[stop], focus: DISTANCES[focus] }
    renderer.still = 1 // begin again
  }, [focus, stop])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat) return
      if (e.code === 'Escape' || e.code === 'KeyP') { e.stopPropagation(); closePhoto() }
      else if (e.code === 'KeyF') setStop(s => (s + 1) % STOPS.length)
      else if (e.code === 'Enter' || e.code === 'KeyS') savePhoto()
    }
    const onWheel = (e: WheelEvent) => setFocus(f => Math.max(0, Math.min(DISTANCES.length - 1, f - Math.sign(e.deltaY))))
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('wheel', onWheel)
    return () => { window.removeEventListener('keydown', onKey, true); window.removeEventListener('wheel', onWheel) }
  }, [])
  const d = DISTANCES[focus]
  return (
    <div className="photo-bar">
      <span><kbd>S</kbd> Save</span>
      <span><kbd>F</kbd> {STOPS[stop] ? `f/${STOPS[stop]}` : 'All in focus'}</span>
      {STOPS[stop] > 0 && <span>Wheel: focus {d === Infinity ? '∞' : `${d} m`}</span>}
      <span><kbd>P</kbd> Close</span>
      <progress max={STILL} value={Math.min(renderer.still, STILL)} />
    </div>
  )
}
/** Frames after which nothing more is gained that an eye could see. */
const STILL = 128
