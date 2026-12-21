import * as THREE from 'three'
import type { Terrain } from '../sim/terrain'

/**
 * Cube-sphere quadtree LOD for procedural planet terrain.
 *
 * The planet is built from 6 root faces (a cube projected onto a sphere).
 * Each face is a quadtree node that can subdivide into 4 children when the
 * camera is close enough, and merge back when far away.
 *
 * Each leaf node produces a mesh chunk.
 */

interface CubeFace {
  center: THREE.Vector3
  axisA: THREE.Vector3
  axisB: THREE.Vector3
}


// The 6 cube faces: center direction + two tangent axes
const CUBE_FACES: CubeFace[] = [
  { center: new THREE.Vector3( 0,  0,  1), axisA: new THREE.Vector3(1, 0, 0), axisB: new THREE.Vector3(0, 1, 0) }, // +Z
  { center: new THREE.Vector3( 0,  0, -1), axisA: new THREE.Vector3(-1, 0, 0), axisB: new THREE.Vector3(0, 1, 0) }, // -Z
  { center: new THREE.Vector3( 1,  0,  0), axisA: new THREE.Vector3(0, 0, -1), axisB: new THREE.Vector3(0, 1, 0) }, // +X
  { center: new THREE.Vector3(-1,  0,  0), axisA: new THREE.Vector3(0, 0, 1), axisB: new THREE.Vector3(0, 1, 0) }, // -X
  { center: new THREE.Vector3( 0,  1,  0), axisA: new THREE.Vector3(1, 0, 0), axisB: new THREE.Vector3(0, 0, -1) }, // +Y
  { center: new THREE.Vector3( 0, -1,  0), axisA: new THREE.Vector3(1, 0, 0), axisB: new THREE.Vector3(0, 0, 1) }, // -Y
]

/**
 * Project a point on a cube face onto a unit sphere (cube-sphere mapping).
 */
function cubeToSphere(x: number, y: number, z: number): THREE.Vector3 {
  // Normalized cube coordinates → sphere via equal-area-ish projection
  const x2 = x * x, y2 = y * y, z2 = z * z
  return new THREE.Vector3(
    x * Math.sqrt(1 - y2 / 2 - z2 / 2 + (y2 * z2) / 3),
    y * Math.sqrt(1 - z2 / 2 - x2 / 2 + (z2 * x2) / 3),
    z * Math.sqrt(1 - x2 / 2 - y2 / 2 + (x2 * y2) / 3)
  )
}

/**
 * A single quadtree node representing a patch of terrain.
 */
export class QuadtreeNode {
  face: CubeFace
  level: number
  offsetA: number
  offsetB: number
  size: number
  maxLevel: number
  children: QuadtreeNode[] | null
  key: string
  sphereCenter: THREE.Vector3

  constructor(face: CubeFace, level: number, offsetA: number, offsetB: number, size: number, maxLevel: number) {
    this.face = face       // { center, axisA, axisB }
    this.level = level     // depth in the tree
    this.offsetA = offsetA // position on face in axisA direction [-1, 1]
    this.offsetB = offsetB // position on face in axisB direction [-1, 1]
    this.size = size       // size of this node on the face [0, 2]
    this.maxLevel = maxLevel
    this.children = null   // null = leaf node
    this.key = `${face.center.toArray()}_${level}_${offsetA.toFixed(6)}_${offsetB.toFixed(6)}`

    // Compute center point on sphere for distance checks
    const cubePos = face.center.clone()
      .addScaledVector(face.axisA, offsetA + size / 2)
      .addScaledVector(face.axisB, offsetB + size / 2)
    this.sphereCenter = cubeToSphere(cubePos.x, cubePos.y, cubePos.z)
  }

  /**
   * Update the quadtree: subdivide or merge based on camera distance.
   * Uses hysteresis to prevent rapid toggling at split boundaries.
   * @param {THREE.Vector3} cameraPos - camera position in world space
   * @param {number} radius - planet radius (used for distance thresholds)
   * @returns {QuadtreeNode[]} - list of leaf nodes to render
   */
  update(cameraPos: THREE.Vector3, radius: number): QuadtreeNode[] {
    const worldCenter = this.sphereCenter.clone().multiplyScalar(radius)
    const dist = cameraPos.distanceTo(worldCenter)

    // Split threshold: closer → more detail (higher multiplier = detail renders further away)
    const splitDistance = radius * this.size * 3.0
    // Merge threshold: slightly further out to prevent rapid toggling
    const mergeDistance = radius * this.size * 4.0

    const shouldSplit = this.level < this.maxLevel && dist < splitDistance
    const shouldMerge = dist > mergeDistance

    if (shouldSplit) {
      // Subdivide
      if (!this.children) {
        const half = this.size / 2
        this.children = [
          new QuadtreeNode(this.face, this.level + 1, this.offsetA,        this.offsetB,        half, this.maxLevel),
          new QuadtreeNode(this.face, this.level + 1, this.offsetA + half,  this.offsetB,        half, this.maxLevel),
          new QuadtreeNode(this.face, this.level + 1, this.offsetA,        this.offsetB + half,  half, this.maxLevel),
          new QuadtreeNode(this.face, this.level + 1, this.offsetA + half,  this.offsetB + half,  half, this.maxLevel),
        ]
      }
      const leaves: QuadtreeNode[] = []
      for (const child of this.children) {
        leaves.push(...child.update(cameraPos, radius))
      }
      return leaves
    } else if (shouldMerge || !this.children) {
      // Merge (become a leaf) — only collapse children if beyond merge distance
      this.children = null
      return [this]
    } else {
      // In the hysteresis band: keep current state (children still exist, recurse)
      const leaves: QuadtreeNode[] = []
      for (const child of this.children) {
        leaves.push(...child.update(cameraPos, radius))
      }
      return leaves
    }
  }
}

/** Weathered S-type regolith is slightly red; fresh material is greyer (space weathering). */
const WEATHERED = new THREE.Color(1.0, 0.89, 0.76)
const FRESH = new THREE.Color(0.93, 0.93, 0.94)

/**
 * Build the geometry for a single quadtree leaf node: positions on the
 * terrain, normals from the analytic terrain (so chunks join without seams),
 * and vertex colours from the surface albedo (weathered or fresh).
 */
export function buildChunkGeometry(node: QuadtreeNode, resolution: number, terrain: Terrain): THREE.BufferGeometry {
  const { face, offsetA, offsetB, size } = node
  const step = size / resolution

  const vertices: number[] = []
  const normals: number[] = []
  const colors: number[] = []
  const indices: number[] = []
  // Normals are measured over about one vertex spacing, so far chunks show
  // the shape they can resolve rather than aliasing on small craters.
  const spacing = Math.max(0.5, step * terrain.radius * 0.8)
  const n = new THREE.Vector3()
  const p = new THREE.Vector3()
  const c = new THREE.Color()

  // Generate grid of vertices on the cube face, project to sphere, displace
  for (let j = 0; j <= resolution; j++) {
    for (let i = 0; i <= resolution; i++) {
      const a = offsetA + i * step
      const b = offsetB + j * step
      const cubePos = face.center.clone()
        .addScaledVector(face.axisA, a)
        .addScaledVector(face.axisB, b)
      const s = cubeToSphere(cubePos.x, cubePos.y, cubePos.z)
      terrain.surfacePoint(s.x, s.y, s.z, p)
      vertices.push(p.x, p.y, p.z)
      terrain.normalAt(p, n, spacing)
      normals.push(n.x, n.y, n.z)
      const albedo = terrain.albedoAt(s.x, s.y, s.z)
      c.copy(WEATHERED).lerp(FRESH, terrain.freshnessAt(s.x, s.y, s.z)).multiplyScalar(albedo)
      colors.push(c.r, c.g, c.b)
    }
  }

  // Generate triangle indices
  // We need to ensure consistent outward-facing winding across all cube faces.
  // Check the first triangle's normal against the sphere surface normal to decide winding.
  const stride = resolution + 1

  // Sample the first triangle to determine winding
  const p0 = new THREE.Vector3(vertices[0], vertices[1], vertices[2])
  const p1 = new THREE.Vector3(vertices[stride * 3], vertices[stride * 3 + 1], vertices[stride * 3 + 2])
  const p2 = new THREE.Vector3(vertices[3], vertices[4], vertices[5])

  const edge1 = new THREE.Vector3().subVectors(p1, p0)
  const edge2 = new THREE.Vector3().subVectors(p2, p0)
  const triNormal = new THREE.Vector3().crossVectors(edge1, edge2)

  // Surface normal at this point should point outward (away from origin)
  const outward = p0.clone().normalize()
  const flip = triNormal.dot(outward) < 0

  for (let j = 0; j < resolution; j++) {
    for (let i = 0; i < resolution; i++) {
      const a = j * stride + i
      const b = a + 1
      const c = a + stride
      const d = c + 1

      if (flip) {
        indices.push(a, b, c)
        indices.push(b, d, c)
      } else {
        indices.push(a, c, b)
        indices.push(b, c, d)
      }
    }
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.setIndex(indices)
  geometry.computeBoundingSphere()

  return geometry
}

/**
 * Create the 6 root quadtree nodes (one per cube face).
 * @param {number} maxLevel - maximum subdivision depth
 * @returns {QuadtreeNode[]}
 */
export function createRootNodes(maxLevel: number): QuadtreeNode[] {
  return CUBE_FACES.map(face =>
    new QuadtreeNode(face, 0, -1, -1, 2, maxLevel)
  )
}
