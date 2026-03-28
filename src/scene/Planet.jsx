import { useRef, useMemo, useEffect, useCallback, useState, memo } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'

import { createNoise3D } from 'simplex-noise'
import { seedRandom } from '../Random.jsx'

import { RigidBody } from '@react-three/rapier'
import { createRootNodes, buildChunkGeometry } from './PlanetQuadtree.js'

import './Planet.css'

// --- Terrain parameters ---
const planetRoughness = 8
const fbmOctaves = 6
const fbmLacunarity = 2
const fbmGain = 0.5

// --- LOD parameters ---
const maxLODLevel = 8       // maximum quadtree depth (higher = more detail up close)
const chunkResolution = 8  // vertices per side of each chunk grid

/**
 * A single terrain chunk: mesh + physics collider.
 * Memoized so it only re-renders when its key changes.
 */
const TerrainChunk = memo(function TerrainChunk({ geometry, nodeKey }) {
  return (
    <RigidBody type="fixed" colliders="trimesh" friction={50} restitution={0.1}>
      <mesh geometry={geometry} receiveShadow castShadow>
        <meshStandardMaterial
          color="#8B5A2B"
          flatShading
          roughness={0.8}
          vertexColors={false}
        />
      </mesh>
    </RigidBody>
  )
})

export default function ProceduralPlanet({ radius = 1000, setAltitude }) {
  const { camera } = useThree()

  // Memoize noise so it's created only once
  const noise3D = useMemo(() => {
    const random = seedRandom('seed')
    return (createNoise3D && createNoise3D(random)) || (() => 0)
  }, [])

  // --- Fractal Brownian Motion (fBm) for multi-octave noise ---
  const fbm = useCallback((x, y, z) => {
    let value = 0
    let amplitude = 1
    let frequency = 1
    for (let i = 0; i < fbmOctaves; i++) {
      value += amplitude * noise3D(x * frequency, y * frequency, z * frequency)
      amplitude *= fbmGain
      frequency *= fbmLacunarity
    }
    return value
  }, [noise3D])

  // --- getAltitude: returns the surface position vector for a given direction ---
  // This is analytical (not geometry-dependent), so it works at any resolution.
  const getAltitude = useCallback((vx, vy, vz) => {
    const v = new THREE.Vector3(vx, vy, vz).normalize()
    const n = fbm(v.x, v.y, v.z)
    const displacement = n * planetRoughness
    v.multiplyScalar(radius + displacement)
    return v
  }, [radius, fbm])

  // Expose getAltitude to parent (for Player)
  useEffect(() => {
    if (setAltitude) {
      setAltitude(() => getAltitude)
    }
  }, [setAltitude, getAltitude])

  // --- Quadtree LOD ---
  const rootNodes = useMemo(() => createRootNodes(maxLODLevel), [])

  // Cache of built geometries keyed by node key
  const geometryCache = useRef(new Map())

  // Current set of visible chunks (list of { key, geometry })
  const [chunks, setChunks] = useState([])

  // Track previous key set to avoid unnecessary re-renders
  const prevKeysRef = useRef(new Set())

  // Throttle LOD updates
  const lastUpdateTime = useRef(0)
  const LOD_UPDATE_INTERVAL = 0.25 // seconds between LOD recalculations

  useFrame((state) => {
    const now = state.clock.elapsedTime
    if (now - lastUpdateTime.current < LOD_UPDATE_INTERVAL) return
    lastUpdateTime.current = now

    const cameraPos = camera.position.clone()

    // Collect all leaf nodes from the quadtree
    const leaves = []
    for (const root of rootNodes) {
      leaves.push(...root.update(cameraPos, radius))
    }

    // Quick check: if the set of leaf keys hasn't changed, skip the update entirely
    const newKeys = new Set(leaves.map(l => l.key))
    const prevKeys = prevKeysRef.current
    if (newKeys.size === prevKeys.size) {
      let same = true
      for (const k of newKeys) {
        if (!prevKeys.has(k)) { same = false; break }
      }
      if (same) return // nothing changed
    }
    prevKeysRef.current = newKeys

    // Build geometry for new leaves, reuse cached ones
    const newChunks = []
    for (const leaf of leaves) {
      let geo = geometryCache.current.get(leaf.key)
      if (!geo) {
        geo = buildChunkGeometry(leaf, chunkResolution, getAltitude)
        geometryCache.current.set(leaf.key, geo)
      }
      newChunks.push({ key: leaf.key, geometry: geo })
    }

    // Defer disposal of old geometries — keep them for one extra cycle
    // so React has time to unmount cleanly and avoid holes
    const toDispose = []
    for (const [key, geo] of geometryCache.current) {
      if (!newKeys.has(key)) {
        toDispose.push(key)
      }
    }
    // Schedule disposal on next frame so outgoing chunks can still render this frame
    if (toDispose.length > 0) {
      requestAnimationFrame(() => {
        for (const key of toDispose) {
          const geo = geometryCache.current.get(key)
          if (geo) {
            geo.dispose()
            geometryCache.current.delete(key)
          }
        }
      })
    }

    setChunks(newChunks)
  })

  // Clean up all geometries on unmount
  useEffect(() => {
    return () => {
      for (const [, geo] of geometryCache.current) {
        geo.dispose()
      }
      geometryCache.current.clear()
    }
  }, [])

  return (
    <group>
      {chunks.map(({ key, geometry }) => (
        <TerrainChunk key={key} nodeKey={key} geometry={geometry} />
      ))}
    </group>
  )
}