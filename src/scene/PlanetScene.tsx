import { useEffect, useRef, useState } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import { Stars } from '@react-three/drei'
import * as THREE from 'three'

import { createRunner } from '../sim/runner'
import { bodyOf } from '../sim/world'
import Player from './Player'
import ProceduralPlanet from './Planet'
import Trajectory from './Trajectory'
import MapCamera from './MapCamera'
import HUD, { type HudHandle } from './HUD'
import { game } from './game'
import { loadOrCreateWorld } from './save'

/**
 * Background stars. They are centred on the camera so they never show
 * parallax, and drawn first without depth so anything in the scene covers
 * them, however far away it is (the map camera can sit beyond the star
 * shell's radius).
 */
function BackgroundStars() {
  const ref = useRef<THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>>(null)
  useEffect(() => {
    const stars = ref.current
    if (!stars) return
    // drei flags the material transparent, which would draw it after the
    // terrain; as the first opaque object it is painted over instead.
    stars.material.transparent = false
    stars.renderOrder = -1000
    stars.material.depthTest = false
    stars.material.depthWrite = false
    stars.frustumCulled = false
  }, [])
  useFrame(({ camera }) => {
    if (ref.current) ref.current.position.copy(camera.position)
  })
  return <Stars ref={ref} radius={5000} depth={500} count={5000} factor={7} fade />
}

export default function PlanetScene() {
  const hudRef = useRef<HudHandle>(null)
  const [runner] = useState(() => createRunner(loadOrCreateWorld(game.localId)))
  game.runner = runner
  const body = bodyOf(runner.world, runner.world.players[game.localId].bodyId)

  return (
    <div className="planet-canvas">
      <Canvas
        camera={{ near: 0.1, far: 200000 }}
        onCreated={(state) => {
          state.gl.setClearColor(new THREE.Color('rgba(7, 29, 100, 1)'))
        }}>
        {/* player camera is driven by Player component */}
        <ambientLight intensity={0.3} />
        <hemisphereLight groundColor={'#6B4A2A'} intensity={0.4} />
        <directionalLight position={[60, 120, 40]} intensity={2.2} />
        <directionalLight position={[-80, -100, -60]} intensity={0.7} />
        <BackgroundStars />
        <ProceduralPlanet body={body} />
        {/* Player first: the components after it read the state it writes each frame */}
        <Player runner={runner} hudRef={hudRef} />
        <Trajectory body={body} />
        <MapCamera body={body} />
      </Canvas>
      <HUD ref={hudRef} />
    </div>
  )
}
