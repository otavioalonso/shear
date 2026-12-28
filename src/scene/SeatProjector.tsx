import { useFrame, useThree } from '@react-three/fiber'
import { ui } from './game'
import { projectPanels, seatDom } from './seat'

/**
 * Each frame, after the camera has moved, put the seated console's DOM
 * panels exactly over its monitors (scene/seat.ts). The panel layer covers
 * the window; the canvas may not start at its corner, so add its offset.
 */
export default function SeatProjector() {
  const { camera, gl, size } = useThree()
  useFrame(() => {
    if (!ui.seat) return
    const rect = gl.domElement.getBoundingClientRect()
    projectPanels(camera, size.width, size.height)
    if (rect.left || rect.top) {
      for (const p of seatDom.panels) {
        if (p) p.style.transform = `translate(${rect.left}px, ${rect.top}px) ${p.style.transform}`
      }
    }
  })
  return null
}
