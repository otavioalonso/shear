import { useRef, useMemo, useEffect, useState, memo, type ReactNode } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'

import { spinAngle, toBodyFixed, type Body } from '../sim/body'
import { game } from './game'
import { createRootNodes, buildChunkGeometry } from './PlanetQuadtree'
import { createRegolithMaterial } from './regolith'

import './Planet.css'

// --- LOD parameters ---
const maxLODLevel = 8       // maximum quadtree depth (higher = more detail up close)
const chunkResolution = 8   // vertices per side of each chunk grid
const LOD_UPDATE_INTERVAL = 0.25 // seconds between LOD recalculations

// One material shared by every chunk (regolith.ts). Ground contact is
// computed analytically from the terrain function, so chunks need no
// physics colliders.
const terrainMaterial = createRegolithMaterial()

const TerrainChunk = memo(function TerrainChunk({ geometry }: { geometry: THREE.BufferGeometry }) {
  return <mesh geometry={geometry} material={terrainMaterial} castShadow receiveShadow />
})

/**
 * The asteroid's surface. The group turns with the body's spin (the scene is
 * the body's inertial frame), so its children, such as structures, are
 * placed in body-fixed coordinates.
 */
export default function ProceduralPlanet({ body, children }: { body: Body, children?: ReactNode }) {
  const { camera } = useThree()
  const { radius, terrain } = body

  const rootNodes = useMemo(() => createRootNodes(maxLODLevel), [])

  // Cache of built geometries keyed by node key
  const geometryCache = useRef(new Map<string, THREE.BufferGeometry>())

  // Current set of visible chunks (list of { key, geometry })
  const [chunks, setChunks] = useState<{ key: string, geometry: THREE.BufferGeometry }[]>([])

  // Track previous key set to avoid unnecessary re-renders
  const prevKeysRef = useRef(new Set<string>())
  const lastUpdateTime = useRef(-Infinity)

  const groupRef = useRef<THREE.Group>(null)
  const cameraFixed = useMemo(() => new THREE.Vector3(), [])

  useFrame((state) => {
    if (groupRef.current) groupRef.current.rotation.set(0, spinAngle(body, game.renderTime), 0)
    const now = state.clock.elapsedTime
    if (now - lastUpdateTime.current < LOD_UPDATE_INTERVAL) return
    lastUpdateTime.current = now

    const leaves: ReturnType<typeof rootNodes[number]['update']> = []
    for (const root of rootNodes) {
      leaves.push(...root.update(toBodyFixed(body, game.renderTime, camera.position, cameraFixed), radius))
    }

    // If the set of leaf keys hasn't changed, skip the update entirely
    const newKeys = new Set(leaves.map(l => l.key))
    const prevKeys = prevKeysRef.current
    if (newKeys.size === prevKeys.size && [...newKeys].every(k => prevKeys.has(k))) return
    prevKeysRef.current = newKeys

    // Build geometry for new leaves, reuse cached ones
    const cache = geometryCache.current
    const newChunks = []
    for (const leaf of leaves) {
      let geo = cache.get(leaf.key)
      if (!geo) {
        geo = buildChunkGeometry(leaf, chunkResolution, terrain)
        cache.set(leaf.key, geo)
      }
      newChunks.push({ key: leaf.key, geometry: geo })
    }

    // Dispose of outgoing geometries one frame later, so React can unmount
    // their meshes first and no holes appear.
    const toDispose = [...cache.keys()].filter(key => !newKeys.has(key))
    if (toDispose.length > 0) {
      requestAnimationFrame(() => {
        for (const key of toDispose) {
          if (prevKeysRef.current.has(key)) continue // re-used by a newer update
          cache.get(key)?.dispose()
          cache.delete(key)
        }
      })
    }

    setChunks(newChunks)
  })

  // Clean up all geometries on unmount
  useEffect(() => {
    const cache = geometryCache.current
    return () => {
      for (const geo of cache.values()) geo.dispose()
      cache.clear()
    }
  }, [])

  return (
    <group ref={groupRef}>
      {chunks.map(({ key, geometry }) => (
        <TerrainChunk key={key} geometry={geometry} />
      ))}
      {children}
    </group>
  )
}
