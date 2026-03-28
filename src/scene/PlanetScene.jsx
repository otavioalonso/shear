import { useRef, useMemo, useState, useEffect, Suspense } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import { Stars } from '@react-three/drei'
import * as THREE from 'three'
import { Physics, RigidBody } from '@react-three/rapier'
// import { move } from '../World'
import {player} from '../World'

import Player from './Player.jsx'
import ProceduralPlanet from './Planet.jsx'

export default function PlanetScene() {
  const [getAltitude, setGetAltitude] = useState(null)

  return (
    <div className="planet-canvas">
      <Canvas
        shadows
        onCreated={(state) => {
          // ensure consistent color output across browsers
          state.gl.setClearColor(new THREE.Color("rgba(7, 29, 100, 1)"))
          // state.gl.outputEncoding = THREE.sRGBEncoding
          // optional: use filmic tone mapping for nicer colors
          // if (THREE.ACESFilmicToneMapping) state.gl.toneMapping = THREE.ACESFilmicToneMapping
        }}>
        {/* player camera is driven by Player component */}
        <ambientLight intensity={0.3} />
        <hemisphereLight groundColor={'#6B4A2A'} intensity={0.4} />
        <directionalLight
          position={[60, 120, 40]}
          intensity={2.2}
          castShadow
          shadow-mapSize-width={2048}
          shadow-mapSize-height={2048}
          shadow-bias={-0.0005}
        />
        <directionalLight
          position={[-80, -100, -60]}
          intensity={0.7}
        />
        <Stars radius={5000} depth={500} count={5000} factor={7} fade />
    <Suspense>
      <Physics>
        <ProceduralPlanet setAltitude={setGetAltitude} />
        <Player getAltitude={getAltitude} planetRadius={1000} />
      </Physics>
    </Suspense>
      </Canvas>
    </div>
  )
}
