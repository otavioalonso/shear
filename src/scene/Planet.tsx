import { useRef, useMemo, useEffect, useState, memo, type ReactNode } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'

import { spinAngle, toBodyFixed, type Body } from '../sim/body'
import { game } from './game'
import { buildChunkData, chunkFromData, createRootNodes, displaySet, type Chunk, type QuadtreeNode } from './PlanetQuadtree'
import { createChunkPool, defaultChunkWorkers, type ChunkPool, type ChunkWorkerLike } from './chunkPool'
import { createRegolithMaterial, setRegolithOrigin } from './regolith'

import './Planet.css'

const CHUNK_RESOLUTION = 32         // vertices per side of each chunk, minus one
const FINEST_SPACING = 1.5          // m between vertices at the deepest level
// A node splits when the camera is nearer than DETAIL times its size, so a
// chunk's vertices are at most 0.8 / (CHUNK_RESOLUTION · DETAIL) rad apart
// as seen from the camera: about 0.7°.
const DETAIL = 2
const LOD_UPDATE_INTERVAL = 0.25    // s between level-of-detail updates
const BUILD_BUDGET = 8              // ms of chunk building per frame, only when workers are not available
const TAKE_PER_FRAME = 24           // finished chunks handed to the GPU per frame (about 2 MB)
const SWAP_INTERVAL = 0.1           // s between changes of what is drawn while the ground refines

/** Levels of detail so the finest chunks have about FINEST_SPACING between vertices. */
function lodLevels(radius: number): number {
  // A cube face spans 2 units at level 0, i.e. about πR/2 m on the sphere.
  return Math.max(3, Math.ceil(Math.log2((Math.PI * radius) / 2 / (CHUNK_RESOLUTION * FINEST_SPACING))))
}

/** Workers that build chunks, or null where there are none (then the main thread builds them). */
function startPool(body: Body): ChunkPool | null {
  if (typeof Worker === 'undefined') return null
  try {
    const spawn = () => new Worker(new URL('./terrain.worker.ts', import.meta.url), { type: 'module' }) as unknown as ChunkWorkerLike
    return createChunkPool(spawn, defaultChunkWorkers(), body.radius, body.params.terrain, CHUNK_RESOLUTION)
  } catch {
    return null
  }
}

// One material shared by every chunk (regolith.ts). Ground contact is
// computed analytically from the terrain function, so chunks need no
// physics colliders.
const terrainMaterial = createRegolithMaterial()

const TerrainChunk = memo(function TerrainChunk({ chunk }: { chunk: Chunk }) {
  return <mesh geometry={chunk.geometry} position={chunk.center} material={terrainMaterial} castShadow receiveShadow />
})

/**
 * A body's surface, from a cube-sphere quadtree whose leaves get finer near
 * the camera. The group turns with the body's spin (the scene is the body's
 * inertial frame), so its children, such as structures, are placed in
 * body-fixed coordinates.
 *
 * Chunks are built in workers (chunkPool.ts), nearest first; each region of the ground switches to its new chunks only when
 * all of them are ready (displaySet), so it never shows holes.
 */
export default function ProceduralPlanet({ body, children }: { body: Body, children?: ReactNode }) {
  const { camera } = useThree()
  const { radius, terrain } = body

  const rootNodes = useMemo(() => createRootNodes(lodLevels(radius)), [radius])
  const cache = useRef(new Map<string, Chunk>())
  const [shown, setShown] = useState<{ key: string, chunk: Chunk }[]>([])
  const shownNodes = useRef<QuadtreeNode[]>([])
  const target = useRef<QuadtreeNode[]>([])
  const dirty = useRef(false)
  const lastUpdate = useRef(-Infinity)
  const lastSwap = useRef(-Infinity)
  const pool = useRef<ChunkPool | null>(null)
  useEffect(() => {
    pool.current = startPool(body)
    lastUpdate.current = -Infinity // ask the new pool for what is missing at once
    return () => { pool.current?.dispose(); pool.current = null }
  }, [body])

  const groupRef = useRef<THREE.Group>(null)
  const cameraFixed = useMemo(() => new THREE.Vector3(), [])
  const centre = useMemo(() => new THREE.Vector3(), [])

  useFrame((state) => {
    if (groupRef.current) {
      groupRef.current.rotation.set(0, spinAngle(body, game.renderTime), 0)
      // For anything that must place itself on the body earlier in a frame (scene/seat.ts).
      groupRef.current.userData.spinAt = (t: number) => spinAngle(body, t)
    }
    toBodyFixed(body, game.renderTime, camera.position, cameraFixed)
    setRegolithOrigin(cameraFixed)

    const now = state.clock.elapsedTime
    if (now - lastUpdate.current >= LOD_UPDATE_INTERVAL) {
      lastUpdate.current = now
      const leaves: QuadtreeNode[] = []
      for (const root of rootNodes) leaves.push(...root.update(cameraFixed, radius, DETAIL))
      // Nearest first, so the ground underfoot is ready soonest.
      const dist = (n: QuadtreeNode) => centre.copy(n.sphereCenter).multiplyScalar(radius).distanceToSquared(cameraFixed)
      const d = new Map(leaves.map(n => [n, dist(n)]))
      leaves.sort((a, b) => d.get(a)! - d.get(b)!)
      target.current = leaves
      dirty.current = true
    }

    const workers = pool.current?.ok ? pool.current : null
    if (workers) {
      // Finished chunks in; then, when the target has changed, what is still missing out.
      const wanted = new Set(target.current.map(n => n.key))
      for (const { key, data } of workers.take(TAKE_PER_FRAME)) {
        if (!wanted.has(key) || cache.current.has(key)) continue
        cache.current.set(key, chunkFromData(data))
        dirty.current = true
      }
      if (lastUpdate.current === now) workers.want(target.current.filter(n => !cache.current.has(n.key)))
    } else {
      // No workers: build here, within a frame budget.
      const start = performance.now()
      for (const leaf of target.current) {
        if (performance.now() - start > BUILD_BUDGET) break
        if (cache.current.has(leaf.key)) continue
        cache.current.set(leaf.key, chunkFromData(buildChunkData(leaf, CHUNK_RESOLUTION, terrain)))
        dirty.current = true
      }
    }
    if (!dirty.current || now - lastSwap.current < SWAP_INTERVAL) return
    dirty.current = false
    lastSwap.current = now

    const next = displaySet(shownNodes.current, target.current, k => cache.current.has(k))
    const prevKeys = new Set(shownNodes.current.map(n => n.key))
    if (next.length === prevKeys.size && next.every(n => prevKeys.has(n.key))) return
    shownNodes.current = next
    setShown(next.map(n => ({ key: n.key, chunk: cache.current.get(n.key)! })))

    // Drop chunks neither shown nor wanted, a frame later, once React has unmounted their meshes.
    const keep = new Set([...next, ...target.current].map(n => n.key))
    const stale = [...cache.current.keys()].filter(k => !keep.has(k))
    requestAnimationFrame(() => {
      const shownNow = new Set(shownNodes.current.map(n => n.key))
      const wanted = new Set(target.current.map(n => n.key))
      for (const k of stale) {
        if (shownNow.has(k) || wanted.has(k)) continue
        cache.current.get(k)?.geometry.dispose()
        cache.current.delete(k)
      }
    })
  })

  // Clean up all geometries on unmount
  useEffect(() => {
    const c = cache.current
    return () => {
      for (const chunk of c.values()) chunk.geometry.dispose()
      c.clear()
    }
  }, [])

  return (
    <group ref={groupRef}>
      {shown.map(({ key, chunk }) => <TerrainChunk key={key} chunk={chunk} />)}
      {children}
    </group>
  )
}
