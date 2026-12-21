import { useEffect, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'

import type { Body } from '../sim/body'
import { load } from '../sim/vec'
import { setDepthRange } from './depthRange'
import { game, localPlayer } from './game'

/**
 * Map view: M toggles it. Drag to orbit the camera around the asteroid,
 * scroll to zoom. The player keeps flying while the map is open.
 */
export default function MapCamera({ body }: { body: Body }) {
  const { camera, gl } = useThree()
  const R = body.radius
  const MIN_DISTANCE = 1.5 * R
  const MAX_DISTANCE = 60 * R
  const orbit = useRef({ yaw: 0, pitch: 0, distance: 4 * R, dragging: false })

  useEffect(() => {
    const dom = gl.domElement
    const o = orbit.current
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'KeyM' || e.type !== 'keydown' || e.repeat) return
      if (game.view.mode === 'surface') {
        // Open above the player, tilted to look down on the orbit plane so
        // the path is not seen edge-on.
        const p = game.renderPos
        const dir = p.clone().normalize()
        const me = localPlayer()
        if (me && !me.grounded) {
          const pos = load(me.pos)
          const vel = load(me.vel)
          const h = new THREE.Vector3().crossVectors(pos, vel)
          if (h.lengthSq() > 1e-6 * pos.lengthSq() * vel.lengthSq()) {
            dir.multiplyScalar(0.6).addScaledVector(h.normalize(), 0.8).normalize()
          }
        }
        o.distance = THREE.MathUtils.clamp(Math.max(4 * R, 2.5 * p.length()), MIN_DISTANCE, MAX_DISTANCE)
        o.yaw = Math.atan2(dir.x, dir.z)
        o.pitch = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1))
        game.view.mode = 'map'
        if (document.pointerLockElement === dom) document.exitPointerLock()
      } else {
        game.view.mode = 'surface'
      }
    }
    const onDown = (e: PointerEvent) => {
      if (game.view.mode !== 'map') return
      o.dragging = true
      dom.setPointerCapture?.(e.pointerId)
    }
    const onUp = () => { o.dragging = false }
    const onMove = (e: PointerEvent) => {
      if (!o.dragging || game.view.mode !== 'map') return
      o.yaw -= e.movementX * 0.005
      o.pitch = THREE.MathUtils.clamp(o.pitch + e.movementY * 0.005, -1.55, 1.55)
    }
    const onWheel = (e: WheelEvent) => {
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
  }, [gl.domElement, R, MIN_DISTANCE, MAX_DISTANCE])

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
    setDepthRange(camera, Math.max(1, o.distance * 1e-4), o.distance + 3 * R)
  })

  return null
}
