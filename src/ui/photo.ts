import { ui, uiChanged } from '../scene/game'
import { renderer } from '../scene/render/state'

/** Entering, leaving and saving from photo mode (PhotoMode.tsx). */
export function openPhoto(): void {
  ui.photo = true
  renderer.still = 1
  if (document.pointerLockElement) document.exitPointerLock()
  uiChanged()
}
export function closePhoto(): void {
  ui.photo = false
  renderer.still = 0
  renderer.lens = { stop: 0, focus: Infinity }
  uiChanged()
}

/** Save the picture as it stands: taken right after the next frame, while it is still in the canvas. */
export function savePhoto(): void {
  renderer.onFrame = canvas => canvas.toBlob(b => {
    if (!b) return
    const a = document.createElement('a')
    a.href = URL.createObjectURL(b)
    a.download = `shear-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(a.href), 10000)
  })
}
