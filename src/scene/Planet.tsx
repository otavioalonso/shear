import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'

import { spinAngle, toBodyFixed, type Body } from '../sim/body'
import { game } from './game'
import { createRootNodes, displaySet, surfaceColor, type QuadtreeNode } from './PlanetQuadtree'
import { createChunkPool, defaultChunkWorkers, type ChunkPool, type ChunkWorkerLike } from './chunkPool'
import { createGroundMeshes, type GroundChunk } from './groundMeshes'
import { createRegolithMaterial, layGround, loadGroundTextures } from './regolith'
import { renderer } from './render/state'
import { quality, settingsVersion } from './settings'

import './Planet.css'

const CHUNK_RESOLUTION = 64         // squares per side of each chunk
const LOD_UPDATE_INTERVAL = 0.2     // s between level-of-detail updates
const BUILD_BUDGET = 8              // ms of chunk building per frame, only when workers are not available
const TAKE_RATE = 360               // finished chunks handed to the GPU per second (6 a frame at 60 frames a second, about 600 KB)
const SWAP_INTERVAL = 0.1           // s between changes of what is drawn while the ground refines

const _rgb = [0, 0, 0]

/** Levels of detail so the finest chunks have about `spacing` metres between vertices. */
function lodLevels(radius: number, spacing: number): number {
  // A cube face spans 2 units at level 0, i.e. about πR/2 m on the sphere.
  return Math.max(3, Math.round(Math.log2((Math.PI * radius) / 2 / (CHUNK_RESOLUTION * spacing))))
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

/**
 * A body's surface, from a cube-sphere quadtree whose leaves get finer near
 * the camera. The group turns with the body's spin (the scene is the body's
 * inertial frame), so its children, such as structures, are placed in
 * body-fixed coordinates.
 *
 * Chunks are built in workers (chunkPool.ts), nearest first; each region of
 * the ground switches to its new chunks only when all of them are ready
 * (displaySet), so it never shows holes. Their meshes are kept and used
 * again (groundMeshes.ts), outside React: nothing is allocated as you walk.
 *
 * Ground contact is computed analytically from the terrain function, so
 * chunks need no physics colliders.
 */
export default function ProceduralPlanet({ body, children }: { body: Body, children?: ReactNode }) {
  const { camera, gl } = useThree()
  const { radius, terrain } = body
  const group = useRef<THREE.Group>(null)
  const pool = useRef<ChunkPool | null>(null)
  const meshes = useMemo(() => createGroundMeshes(CHUNK_RESOLUTION, createRegolithMaterial()), [])
  const s = useRef({
    roots: [] as QuadtreeNode[], version: -1,
    chunks: new Map<string, GroundChunk>(), shown: [] as QuadtreeNode[], target: [] as QuadtreeNode[], wanted: new Set<string>(),
    dirty: false, updated: -Infinity, swapped: -Infinity, at: new THREE.Vector3(),
  })
  useEffect(() => { loadGroundTextures(gl) }, [gl])
  useEffect(() => {
    const st = s.current
    pool.current = startPool(body)
    st.updated = -Infinity // ask the new pool for what is missing at once
    st.at.set(0, 0, 0)
    return () => {
      pool.current?.dispose()
      pool.current = null
      for (const c of st.chunks.values()) meshes.release(c)
      st.chunks.clear()
      st.shown = []
    }
  }, [body, meshes])
  useEffect(() => {
    const g = group.current!
    g.add(meshes.group)
    return () => { g.remove(meshes.group); meshes.dispose() }
  }, [meshes])

  const eye = useMemo(() => new THREE.Vector3(), [])
  const toView = useMemo(() => new THREE.Matrix4(), [])

  useFrame((state, delta) => {
    const spin = spinAngle(body, game.renderTime), st = s.current
    if (group.current) {
      group.current.rotation.set(0, spin, 0)
      // For anything that must place itself on the body earlier in a frame (scene/seat.ts).
      group.current.userData.spinAt = (t: number) => spinAngle(body, t)
    }
    toBodyFixed(body, game.renderTime, camera.position, eye)
    camera.updateMatrixWorld()
    layGround(eye, radius, toView.makeRotationY(spin).premultiply(camera.matrixWorldInverse))

    const now = state.clock.elapsedTime
    if (st.version !== settingsVersion()) {
      st.version = settingsVersion()
      st.roots = createRootNodes(lodLevels(radius, quality().groundSpacing))
      st.at.set(0, 0, 0)
    }
    // The levels of detail follow you, a few times a second, once you have gone a step.
    const moved = eye.distanceToSquared(st.at) > 1
    if (moved && now - st.updated >= LOD_UPDATE_INTERVAL) {
      st.updated = now
      st.at.copy(eye)
      const ground = terrain.radiusAt(eye.x, eye.y, eye.z)
      const up = eye.clone().normalize()
      surfaceColor(terrain, up.x, up.y, up.z, ground - radius, 0, _rgb)
      game.groundColor.setRGB(_rgb[0], _rgb[1], _rgb[2])
      const detail = game.view.mode === 'map' ? 1.2 : quality().groundDetail
      const leaves: QuadtreeNode[] = []
      for (const root of st.roots) leaves.push(...root.update(eye, radius, detail, ground))
      // Nearest first, so the ground underfoot is ready soonest.
      const d = new Map(leaves.map(n => {
        const c = n.sphereCenter
        return [n, (c.x * ground - eye.x) ** 2 + (c.y * ground - eye.y) ** 2 + (c.z * ground - eye.z) ** 2]
      }))
      leaves.sort((a, b) => d.get(a)! - d.get(b)!)
      st.target = leaves
      st.wanted = new Set(leaves.map(n => n.key))
      st.dirty = true
      pool.current?.want(leaves.filter(n => !st.chunks.has(n.key)))
    }

    const workers = pool.current?.ok ? pool.current : null
    if (workers) {
      for (const { key, data } of workers.take(Math.ceil(TAKE_RATE * Math.min(delta, 0.25)))) {
        if (!st.wanted.has(key) || st.chunks.has(key)) continue
        st.chunks.set(key, meshes.take(data))
        st.dirty = true
      }
    } else {
      // No workers: build here, within a frame budget.
      const start = performance.now()
      for (const leaf of st.target) {
        if (performance.now() - start > BUILD_BUDGET) break
        if (st.chunks.has(leaf.key)) continue
        st.chunks.set(leaf.key, meshes.build(leaf, terrain))
        st.dirty = true
      }
    }
    if (st.dirty && now - st.swapped >= SWAP_INTERVAL) {
      st.dirty = false
      st.swapped = now
      const next = displaySet(st.shown, st.target, k => st.chunks.has(k))
      const before = new Set(st.shown.map(n => n.key))
      if (next.length !== before.size || next.some(n => !before.has(n.key))) {
        st.shown = next
        const show = new Set(next.map(n => n.key))
        for (const [k, c] of st.chunks) {
          c.shown = show.has(k)
          if (!c.shown && !st.wanted.has(k)) { meshes.release(c); st.chunks.delete(k) }
        }
        renderer.shadowsChanged(false)
      }
    }
    // Below the horizon nothing shows. Over a ball of the ground's radius less 1.5 km (lower than that the land
    // is only far from here), a point at radius r is hidden beyond acos(b/eye) + acos(b/r) from you.
    const b = Math.min(radius, eye.length()) - 1500, mine = Math.acos(Math.min(1, b / eye.length()))
    for (const c of st.chunks.values()) {
      const far = c.mesh.position
      const angle = eye.angleTo(far) - Math.asin(Math.min(1, c.bound / far.length()))
      c.mesh.visible = c.shown && angle < mine + Math.acos(Math.min(1, b / Math.max(b, c.top)))
    }
  })

  return <group ref={group}>{children}</group>
}
