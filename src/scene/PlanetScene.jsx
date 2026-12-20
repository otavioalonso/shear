import { useRef } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import { Stars } from '@react-three/drei'
import * as THREE from 'three'

import Player from './Player.jsx'
import ProceduralPlanet from './Planet.jsx'
import HUD from './HUD.jsx'

/**
 * Background stars. They are centred on the camera so they never show
 * parallax, and depth-tested so terrain hides them.
 */
function BackgroundStars() {
  const ref = useRef()
  useFrame(({ camera }) => {
    if (ref.current) ref.current.position.copy(camera.position)
  })
  return <Stars ref={ref} radius={5000} depth={500} count={5000} factor={7} fade />
}

export default function PlanetScene() {
  const hudRef = useRef()

  return (
    <div className="planet-canvas">
      <Canvas
        camera={{ near: 0.1, far: 50000 }}
        onCreated={(state) => {
          state.gl.setClearColor(new THREE.Color('rgba(7, 29, 100, 1)'))
        }}>
        {/* player camera is driven by Player component */}
        <ambientLight intensity={0.3} />
        <hemisphereLight groundColor={'#6B4A2A'} intensity={0.4} />
        <directionalLight position={[60, 120, 40]} intensity={2.2} />
        <directionalLight position={[-80, -100, -60]} intensity={0.7} />
        <BackgroundStars />
        <ProceduralPlanet />
        <Player hudRef={hudRef} />
      </Canvas>
      <HUD ref={hudRef} />
    </div>
  )
}
