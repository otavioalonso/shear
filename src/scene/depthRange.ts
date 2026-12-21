import type { Camera, PerspectiveCamera } from 'three'

/**
 * Set the camera's near and far planes (on the surface: centimetres to the
 * far horizon; in the map: a whole planet from far away), updating the
 * projection only when they change.
 */
export function setDepthRange(camera: Camera, near: number, far: number): void {
  const c = camera as PerspectiveCamera
  if (!c.isPerspectiveCamera || (c.near === near && c.far === far)) return
  c.near = near
  c.far = far
  c.updateProjectionMatrix()
}
