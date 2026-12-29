import { useRef, useState, useSyncExternalStore } from 'react'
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
import MilkyWay from './MilkyWay'
import Sun from './Sun'
import Haze from './Haze'
import Structures from './Structures'
import Rocks from './Rocks'
import Pack from './Pack'
import Things from './Things'
import Footprints from './Footprints'
import SeatProjector from './SeatProjector'
import Overlay from '../ui/Overlay'
import Renderer from './render/Renderer'
import { installLighting } from './render/lit'
import { quality, settingsVersion, subscribeSettings } from './settings'

installLighting()

export default function PlanetScene() {
  const hudRef = useRef<HudHandle>(null)
  useSyncExternalStore(subscribeSettings, settingsVersion)
  const [runner] = useState(() => createRunner(loadOrCreateWorld(game.localId)))
  game.runner = runner
  const body = bodyOf(runner.world, runner.world.players[game.localId].bodyId)

  return (
    <div className="planet-canvas">
      <Canvas
        dpr={Math.min(quality().maxDpr, window.devicePixelRatio)}
        gl={{ antialias: false, powerPreference: 'high-performance', stencil: false }}
        camera={{ near: 0.1, far: 200000 }}
        onCreated={(state) => {
          // No air: the sky is black, day or night.
          state.gl.setClearColor(new THREE.Color('#000000'))
          // In development, the renderer and scene for tools and browser tests.
          if (import.meta.env.DEV) (window as unknown as { __three: unknown }).__three = state
        }}>
        {/* Player first: everything after it reads the time, position and camera it sets each frame */}
        <Player runner={runner} hudRef={hudRef} />
        <MilkyWay body={body} />
        <SkyStars body={body} />
        <Sun body={body} />
        <Haze body={body} />
        <ProceduralPlanet body={body}>
          <Structures bodyId={body.id} />
          <Rocks body={body} />
          <Pack body={body} />
          <Things body={body} />
          <Footprints body={body} />
        </ProceduralPlanet>
        <SeatProjector />
        <Trajectory body={body} />
        <MapCamera body={body} />
        <Renderer body={body} />
      </Canvas>
      <HUD ref={hudRef} />
      <Overlay />
    </div>
  )
}
