import * as THREE from 'three'
import type { Terrain } from '../sim/terrain'
import { buildChunkData, chunkIndex, chunkVertices, type ChunkAddress, type ChunkData } from './PlanetQuadtree'

/** A piece of ground on the graphics card. */
export interface GroundChunk {
  mesh: THREE.Mesh
  shown: boolean
  bound: number
  top: number
}

/**
 * The meshes of the ground. All chunks have the same number of vertices and
 * the same triangles, so one index serves them all, and a mesh that is no
 * longer wanted takes the next chunk's vertices in place of its own.
 */
export function createGroundMeshes(resolution: number, material: THREE.Material) {
  const group = new THREE.Group()
  const index = new THREE.BufferAttribute(chunkIndex(resolution), 1)
  const vertices = chunkVertices(resolution)
  const free: GroundChunk[] = [], all: GroundChunk[] = []

  function create(): GroundChunk {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3 * vertices), 3))
    g.setAttribute('aNormal', new THREE.BufferAttribute(new Int16Array(4 * vertices), 4, true))
    g.setAttribute('aColor', new THREE.BufferAttribute(new Uint8Array(4 * vertices), 4, true))
    g.setIndex(index)
    g.boundingSphere = new THREE.Sphere()
    const mesh = new THREE.Mesh(g, material)
    mesh.castShadow = true
    mesh.layers.enable(1)
    const c = { mesh, shown: false, bound: 0, top: 0 }
    all.push(c)
    group.add(mesh)
    return c
  }

  function take(d: ChunkData): GroundChunk {
    const c = free.pop() ?? create()
    const g = c.mesh.geometry
    for (const [name, data] of [['position', d.position], ['aNormal', d.normal], ['aColor', d.color]] as const) {
      const a = g.getAttribute(name) as THREE.BufferAttribute
      a.array = data
      a.needsUpdate = true
    }
    g.boundingSphere!.radius = d.bound
    c.mesh.position.set(...d.center)
    c.bound = d.bound
    c.top = d.top
    c.shown = false
    c.mesh.visible = false
    return c
  }

  return {
    group,
    take,
    build: (address: ChunkAddress, terrain: Terrain) => take(buildChunkData(address, resolution, terrain)),
    release(c: GroundChunk) { c.shown = false; c.mesh.visible = false; free.push(c) },
    dispose() { for (const c of all) c.mesh.geometry.dispose(); all.length = free.length = 0; group.clear() },
  }
}
