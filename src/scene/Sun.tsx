import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'

import type { Body } from '../sim/body'
import { sunDirection } from '../sim/astro/sun'
import { game } from './game'

const DISTANCE = 80000

/**
 * The Sun: the only light. Its direction comes from the asteroid's orbit
 * at the current world time, so day and night follow the rotation and the
 * season follows the orbit. Seen from 2–3 AU it is a small disk (about 0.2°
 * across). There is no air, so there is no sky glow and no light from the
 * sky into shadows; a faint ambient term stands in for the eye adapting.
 */
export default function Sun({ body }: { body: Body }) {
  const light = useRef<THREE.DirectionalLight>(null)
  const disk = useRef<THREE.Mesh>(null)
  const glare = useRef<THREE.Sprite>(null)
  const glareTexture = useMemo(() => {
    const c = document.createElement('canvas')
    c.width = c.height = 128
    const g = c.getContext('2d')!
    const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64)
    grad.addColorStop(0, 'rgba(255,250,240,0.9)')
    grad.addColorStop(0.15, 'rgba(255,240,220,0.25)')
    grad.addColorStop(1, 'rgba(255,240,220,0)')
    g.fillStyle = grad
    g.fillRect(0, 0, 128, 128)
    return new THREE.CanvasTexture(c)
  }, [])

  useFrame(({ camera }) => {
    if (!game.runner || !body.params.orbit) return
    const sun = sunDirection(body, game.runner.world.universe.epochJD, game.renderTime)
    game.sunDir.copy(sun.direction)
    if (light.current) {
      light.current.position.copy(sun.direction).multiplyScalar(10000)
      light.current.target.position.set(0, 0, 0)
      light.current.target.updateMatrixWorld()
    }
    const p = camera.position.clone().addScaledVector(sun.direction, DISTANCE)
    if (disk.current) {
      disk.current.position.copy(p)
      disk.current.scale.setScalar(DISTANCE * Math.tan(sun.angularRadius))
    }
    if (glare.current) {
      glare.current.position.copy(p)
      glare.current.scale.setScalar(DISTANCE * Math.tan(sun.angularRadius) * 40)
    }
  })

  return (
    <>
      <directionalLight ref={light} intensity={3} color="#fff6ea" />
      <ambientLight intensity={0.025} />
      <mesh ref={disk} renderOrder={-900}>
        <sphereGeometry args={[1, 24, 16]} />
        <meshBasicMaterial color="#fffaf0" toneMapped={false} depthWrite={false} />
      </mesh>
      <sprite ref={glare} renderOrder={-899}>
        <spriteMaterial map={glareTexture} blending={THREE.AdditiveBlending} depthWrite={false} transparent />
      </sprite>
    </>
  )
}
