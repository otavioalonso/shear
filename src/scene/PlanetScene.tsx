import { useRef, useState } from 'react'
import { Canvas } from '@react-three/fiber'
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
import SkyStars from './SkyStars'
import Sun from './Sun'
import Haze from './Haze'
import Structures from './Structures'
import SeatProjector from './SeatProjector'
import Overlay from '../ui/Overlay'

export default function PlanetScene() {
  const hudRef = useRef<HudHandle>(null)
  const [runner] = useState(() => createRunner(loadOrCreateWorld(game.localId)))
  game.runner = runner
  const body = bodyOf(runner.world, runner.world.players[game.localId].bodyId)

  return (
    <div className="planet-canvas">
      <Canvas
        shadows
        camera={{ near: 0.1, far: 200000 }}
        onCreated={(state) => {
          // No air: the sky is black, day or night.
          state.gl.setClearColor(new THREE.Color('#000000'))
        }}>
        {/* Player first: everything after it reads the time, position and camera it sets each frame */}
        <Player runner={runner} hudRef={hudRef} />
        <SkyStars body={body} />
        <Sun body={body} />
        <Haze body={body} />
        <ProceduralPlanet body={body}>
          <Structures bodyId={body.id} />
        </ProceduralPlanet>
        <SeatProjector />
        <Trajectory body={body} />
        <MapCamera body={body} />
      </Canvas>
      <HUD ref={hudRef} />
      <Overlay />
    </div>
  )
}
