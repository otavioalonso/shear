import { useEffect, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'

import { toBodyFixed, type Body } from '../sim/body'
import { sunDirection } from '../sim/astro/sun'
import { roomAt } from '../sim/observatory'
import { domeLit } from './buildingMaterials'
import { buildingsOn } from '../sim/world'
import { DEG } from '../sim/astro/constants'
import { game, toast, ui } from './game'
import { DOME_LUX, INTERIOR_LUX, SUN_INTENSITY, SUN_LUX_1AU, luxToIntensity } from './light'
import { addLamp } from './render/lamps'

const DISTANCE = 80000

/** A 1,000-lumen headlamp in a 30° beam: about 4,700 candela. */
const HEADLAMP_CANDELA = 4700
/** The Sun's colour above the air: 5,772 K is a slightly warm white to eyes adapted to daylight. */
export const SUN_COLOR = new THREE.Color('#fff6ea')

/**
 * The Sun: where it is, from the body's orbit at the current world time, so
 * day and night follow the rotation and the season follows the orbit; how
 * bright; and its disk. Its light and shadows are in render/. Seen from
 * 35 AU the disk is a minute of arc across, less than a pixel: it is drawn
 * a pixel or two wide with the radiance that gives the same light, as much
 * as the image can hold, and the glare round it is what the lens and eye
 * scatter of that (render/pipeline.ts). The air is too thin to light
 * shadows, so shadows are black but for light off the ground.
 *
 * Eye adaptation: when the Sun is down the view brightens about twelvefold
 * over a few seconds, so the headlamp (L) lights the ground as the dark-
 * adapted eye would see it. (A real eye adapts by far more, but more slowly.)
 */
export default function Sun({ body }: { body: Body }) {
  const { gl } = useThree()
  const exposure = useRef(1)
  const disk = useRef<THREE.Mesh>(null)
  const material = useRef<THREE.MeshBasicMaterial>(null)

  useFrame(({ camera, size }, delta) => {
    if (!game.runner || !body.params.orbit) return
    const sun = sunDirection(body, game.runner.world.universe.epochJD, game.renderTime)
    game.sunDir.copy(sun.direction)
    toBodyFixed(body, game.renderTime, game.sunDir, game.sunFixed)
    game.sunLux = SUN_LUX_1AU / sun.distanceAU ** 2
    // Indoors? (The player's centre inside a building's room.)
    const here = toBodyFixed(body, game.renderTime, game.renderPos)
    const world = game.runner.world
    game.indoors = null
    for (const s of Object.values(world.structures)) {
      const room = s.building && s.bodyId === body.id ? roomAt(s.building, here) : null
      if (room) game.indoors = { room, lux: room === 'control' ? (s.building!.powered ? INTERIOR_LUX : 0) : domeLit(world, s.id) ? DOME_LUX : 0 }
    }
    // Eye adaptation to the Sun's altitude where the player stands.
    const up = game.renderPos.clone().normalize()
    const sunAlt = Math.asin(Math.max(-1, Math.min(1, sun.direction.dot(up)))) / DEG
    game.sunAltitude = sunAlt
    // By day as a photographer meters the light ("duplex"): so that a grey card of albedo 0.18, half facing the
    // Sun and half lying level, comes out middle grey, π / E. Indoors with the lights on, the eye adapts to the
    // room, whose walls get about half the light its floor does; in a dark room lit only through its windows, it
    // opens up a few times.
    const day = Math.PI / (SUN_INTENSITY * (0.5 + 0.5 * Math.sin(Math.max(0, sunAlt) * DEG)))
    const outdoors = THREE.MathUtils.lerp(12, day, THREE.MathUtils.smoothstep(sunAlt, -4, 2))
    // Near a lit building at night the eye adapts partly to its windows (they fill much of the view).
    const nearLit = game.runner ? buildingsOn(game.runner.world, body.id).some(b => b.powered
      && toBodyFixed(body, game.renderTime, game.renderPos).distanceTo(new THREE.Vector3(...b.origin)) < 120) : false
    const target = game.view.mode !== 'surface' ? 1
      : game.indoors ? (game.indoors.lux ? Math.PI / (0.75 * game.indoors.lux * luxToIntensity()) : Math.max(4, outdoors))
        : nearLit ? Math.min(outdoors, 4) : outdoors
    exposure.current += (target - exposure.current) * Math.min(1, delta * 0.8)
    gl.toneMappingExposure = exposure.current
    if (disk.current && material.current) {
      disk.current.position.copy(camera.position).addScaledVector(sun.direction, DISTANCE)
      disk.current.quaternion.copy(camera.quaternion)
      // At least 1.4 pixels in radius; the radiance E / Ω that this disk must have to give the Sun's light.
      const pixel = (2 * Math.tan(((camera as THREE.PerspectiveCamera).fov * DEG) / 2)) / size.height
      const r = Math.max(Math.tan(sun.angularRadius), 1.4 * pixel)
      disk.current.scale.setScalar(DISTANCE * r)
      material.current.color.copy(SUN_COLOR).multiplyScalar(Math.min(30000, SUN_INTENSITY / (Math.PI * r * r)))
    }
  })

  return (
    <>
      <Headlamp />
      <mesh ref={disk} renderOrder={-900}>
        <circleGeometry args={[1, 24]} />
        <meshBasicMaterial ref={material} depthWrite={false} />
      </mesh>
    </>
  )
}

/** A lamp on the player's head, toggled with L. */
function Headlamp() {
  const lamp = useRef<THREE.Group>(null)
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
  useEffect(() => addLamp({
    at: lamp.current!, candela: () => (on.current && game.view.mode === 'surface' ? HEADLAMP_CANDELA : 0),
    color: new THREE.Color('#fff3e0'), angle: 0.3, penumbra: 0.6, zone: 'anywhere',
  }), [])
  useFrame(({ camera }) => {
    // Its beam goes where the head turns, from a hand's breadth above the eyes.
    lamp.current?.position.copy(camera.position).addScaledVector(camera.up, 0.12)
    lamp.current?.quaternion.copy(camera.quaternion)
  })
  return <group ref={lamp} />
}
