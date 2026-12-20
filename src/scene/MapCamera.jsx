import { useEffect, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'

import { ASTEROID } from '../sim/asteroid.js'
import { game } from './game.js'

const MIN_DISTANCE = 1.5 * ASTEROID.radius
const MAX_DISTANCE = 60 * ASTEROID.radius

/**
 * Map view: M toggles it. Drag to orbit the camera around the asteroid,
 * scroll to zoom. The player keeps flying while the map is open.
 */
export default function MapCamera() {
  const { camera, gl } = useThree()
  const orbit = useRef({ yaw: 0, pitch: 0, distance: 4 * ASTEROID.radius, dragging: false })

  useEffect(() => {
    const dom = gl.domElement
    const o = orbit.current
    const onKey = (e) => {
      if (e.code !== 'KeyM' || e.type !== 'keydown' || e.repeat) return
      if (game.view.mode === 'surface') {
        // Open above the player, tilted to look down on the orbit plane so
        // the path is not seen edge-on.
        const p = game.renderPos
        const dir = p.clone().normalize()
        const state = game.stepper?.state
        if (state && !state.grounded) {
          const h = new THREE.Vector3().crossVectors(state.pos, state.vel)
          if (h.lengthSq() > 1e-6 * state.pos.lengthSq() * state.vel.lengthSq()) {
            dir.multiplyScalar(0.6).addScaledVector(h.normalize(), 0.8).normalize()
          }
        }
        o.distance = THREE.MathUtils.clamp(Math.max(4 * ASTEROID.radius, 2.5 * p.length()), MIN_DISTANCE, MAX_DISTANCE)
        o.yaw = Math.atan2(dir.x, dir.z)
        o.pitch = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1))
        game.view.mode = 'map'
        if (document.pointerLockElement === dom) document.exitPointerLock()
      } else {
        game.view.mode = 'surface'
      }
    }
    const onDown = (e) => {
      if (game.view.mode !== 'map') return
      o.dragging = true
      dom.setPointerCapture?.(e.pointerId)
    }
    const onUp = () => { o.dragging = false }
    const onMove = (e) => {
      if (!o.dragging || game.view.mode !== 'map') return
      o.yaw -= e.movementX * 0.005
      o.pitch = THREE.MathUtils.clamp(o.pitch + e.movementY * 0.005, -1.55, 1.55)
    }
    const onWheel = (e) => {
      if (game.view.mode !== 'map') return
      e.preventDefault()
      o.distance = THREE.MathUtils.clamp(o.distance * Math.exp(e.deltaY * 0.001), MIN_DISTANCE, MAX_DISTANCE)
    }
    window.addEventListener('keydown', onKey)
    dom.addEventListener('pointerdown', onDown)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointermove', onMove)
    dom.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      window.removeEventListener('keydown', onKey)
      dom.removeEventListener('pointerdown', onDown)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointermove', onMove)
      dom.removeEventListener('wheel', onWheel)
    }
  }, [gl.domElement])

  useFrame(() => {
    if (game.view.mode !== 'map') return
    const o = orbit.current
    camera.position.set(
      o.distance * Math.cos(o.pitch) * Math.sin(o.yaw),
      o.distance * Math.sin(o.pitch),
      o.distance * Math.cos(o.pitch) * Math.cos(o.yaw),
    )
    camera.up.set(0, 1, 0)
    camera.lookAt(0, 0, 0)
  })

  return null
}
