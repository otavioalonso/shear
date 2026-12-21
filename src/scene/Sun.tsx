import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'

import type { Body } from '../sim/body'
import { sunDirection } from '../sim/astro/sun'
import { DEG } from '../sim/astro/constants'
import { game, toast, ui } from './game'
import { STYLE } from './style'

const DISTANCE = 80000

/**
 * Light units. The Sun's illuminance at distance d is 127,000 lux / d² (d in
 * AU), about 18,000 lux in the main belt; it is drawn with intensity
 * SUN_INTENSITY, and every other light is scaled the same way, so their
 * ratios are real.
 */
const SUN_INTENSITY = 3
const LUX_TO_INTENSITY = SUN_INTENSITY / 18000
/** A 1,000-lumen headlamp in a 30° beam: about 4,700 candela. */
const HEADLAMP_CANDELA = 4700
/** Shadows are drawn in a box this many metres around the player. */
const SHADOW_HALF = 90

/**
 * The Sun: the only light. Its direction comes from the asteroid's orbit
 * at the current world time, so day and night follow the rotation and the
 * season follows the orbit. Seen from 2–3 AU it is a small disk (about 0.2°
 * across). There is no air, so there is no sky glow and no light from the
 * sky into shadows: shadows are black. Starlight (well under a lux) is the
 * faint ambient term.
 *
 * Eye adaptation: when the Sun is down the view brightens about twelvefold
 * over a few seconds, so the headlamp (L) lights the ground as the dark-
 * adapted eye would see it. (A real eye adapts by far more, but more slowly.)
 */
export default function Sun({ body }: { body: Body }) {
  const light = useRef<THREE.DirectionalLight>(null)
  const { gl } = useThree()
  const exposure = useRef(1)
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

  useFrame(({ camera }, delta) => {
    if (!game.runner || !body.params.orbit) return
    const sun = sunDirection(body, game.runner.world.universe.epochJD, game.renderTime)
    game.sunDir.copy(sun.direction)
    if (light.current) {
      // The shadow map covers a box around the player, looking down the Sun's rays.
      light.current.position.copy(game.renderPos).addScaledVector(sun.direction, 600)
      light.current.target.position.copy(game.renderPos)
      light.current.target.updateMatrixWorld()
    }
    // Eye adaptation to the Sun's altitude where the player stands.
    const up = game.renderPos.clone().normalize()
    const sunAlt = Math.asin(Math.max(-1, Math.min(1, sun.direction.dot(up)))) / DEG
    const target = game.view.mode === 'surface' ? THREE.MathUtils.lerp(12, 1, THREE.MathUtils.smoothstep(sunAlt, -4, 2)) : 1
    exposure.current += (target - exposure.current) * Math.min(1, delta * 0.8)
    gl.toneMappingExposure = exposure.current
    const p = camera.position.clone().addScaledVector(sun.direction, DISTANCE)
    if (disk.current) {
      disk.current.position.copy(p)
      disk.current.scale.setScalar(DISTANCE * Math.tan(sun.angularRadius))
    }
    if (glare.current) {
      glare.current.position.copy(p)
      glare.current.scale.setScalar(DISTANCE * Math.tan(sun.angularRadius) * STYLE.sunGlare)
    }
  })

  return (
    <>
      <directionalLight
        ref={light} intensity={SUN_INTENSITY} color="#fff6ea" castShadow
        shadow-mapSize-width={2048} shadow-mapSize-height={2048} shadow-bias={-0.0008} shadow-normalBias={0.25}
        shadow-camera-left={-SHADOW_HALF} shadow-camera-right={SHADOW_HALF}
        shadow-camera-top={SHADOW_HALF} shadow-camera-bottom={-SHADOW_HALF}
        shadow-camera-near={100} shadow-camera-far={1200}
      />
      <ambientLight intensity={0.003} />
      <Headlamp />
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

/** A lamp on the player's head, toggled with L. */
function Headlamp() {
  const lamp = useRef<THREE.SpotLight>(null)
  const on = useRef(false)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'KeyL' || e.repeat || ui.blocking) return
      on.current = !on.current
      toast(on.current ? 'Headlamp on' : 'Headlamp off')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  useFrame(({ camera }) => {
    const l = lamp.current
    if (!l) return
    l.visible = on.current && game.view.mode === 'surface'
    l.position.copy(camera.position)
    l.target.position.copy(camera.position).addScaledVector(game.lookDir, 10)
    l.target.updateMatrixWorld()
  })
  return (
    <spotLight ref={lamp} intensity={HEADLAMP_CANDELA * LUX_TO_INTENSITY} angle={0.3} penumbra={0.6}
      decay={2} distance={0} color="#fff3e0" visible={false} />
  )
}
