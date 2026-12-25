import * as THREE from 'three'
import { albedoOf, type Terrain } from '../sim/terrain'
import { PALETTE, STYLE } from './style'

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
  faceIndex: number
  level: number
  /** Integer position of the node among the 2^level × 2^level nodes of its face. */
  ia: number
  ib: number
  offsetA: number
  offsetB: number
  size: number
  maxLevel: number
  children: QuadtreeNode[] | null
  key: string
  sphereCenter: THREE.Vector3

  constructor(faceIndex: number, level: number, ia: number, ib: number, maxLevel: number) {
    this.faceIndex = faceIndex
    this.face = CUBE_FACES[faceIndex]
    this.level = level
    this.ia = ia
    this.ib = ib
    this.size = 2 / 2 ** level           // size on the face, which spans [-1, 1]
    this.offsetA = -1 + ia * this.size
    this.offsetB = -1 + ib * this.size
    this.maxLevel = maxLevel
    this.children = null                 // null = leaf node
    this.key = nodeKey(faceIndex, level, ia, ib)

    // Centre on the unit sphere, for distance checks
    const cubePos = this.face.center.clone()
      .addScaledVector(this.face.axisA, this.offsetA + this.size / 2)
      .addScaledVector(this.face.axisB, this.offsetB + this.size / 2)
    this.sphereCenter = cubeToSphere(cubePos.x, cubePos.y, cubePos.z)
  }

  /** The key of this node's ancestor at `level` (itself at its own level). */
  ancestorKey(level: number): string {
    const shift = this.level - level
    return nodeKey(this.faceIndex, level, this.ia >> shift, this.ib >> shift)
  }

  /**
   * Update the quadtree: subdivide or merge based on camera distance, and
   * return the leaves. A node splits when the camera is nearer than
   * `detail` times its size (in metres) and merges beyond 4/3 of that, so
   * it does not flicker at the boundary.
   */
  update(cameraPos: THREE.Vector3, radius: number, detail: number): QuadtreeNode[] {
    const worldCenter = this.sphereCenter.clone().multiplyScalar(radius)
    const dist = cameraPos.distanceTo(worldCenter)
    const splitDistance = radius * this.size * detail
    const mergeDistance = splitDistance * 4 / 3

    const shouldSplit = this.level < this.maxLevel && dist < splitDistance
    if (shouldSplit && !this.children) {
      const { faceIndex: f, level: l, ia, ib, maxLevel: m } = this
      this.children = [
        new QuadtreeNode(f, l + 1, 2 * ia, 2 * ib, m),
        new QuadtreeNode(f, l + 1, 2 * ia + 1, 2 * ib, m),
        new QuadtreeNode(f, l + 1, 2 * ia, 2 * ib + 1, m),
        new QuadtreeNode(f, l + 1, 2 * ia + 1, 2 * ib + 1, m),
      ]
    } else if (!shouldSplit && (dist > mergeDistance || this.level >= this.maxLevel)) {
      this.children = null
    }
    if (!this.children) return [this]
    const leaves: QuadtreeNode[] = []
    for (const child of this.children) leaves.push(...child.update(cameraPos, radius, detail))
    return leaves
  }
}

const nodeKey = (face: number, level: number, ia: number, ib: number) => `${face}/${level}/${ia}/${ib}`

/**
 * What to draw while the ground refines from the set `shown` towards the
 * set `target` (both cover the sphere once). The two sets overlap in
 * disjoint groups, each one node of one set over some of the other's below
 * it; a group switches to the target's nodes once all of them are built,
 * and keeps the old ones until then. So nothing is ever drawn twice or left
 * out, however far the camera has jumped.
 */
export function displaySet(shown: QuadtreeNode[], target: QuadtreeNode[], built: (key: string) => boolean): QuadtreeNode[] {
  const shownKeys = new Map(shown.map(n => [n.key, n]))
  const targetKeys = new Map(target.map(n => [n.key, n]))
  // The coarsest node of the other set at or above `n`, if any.
  const above = (n: QuadtreeNode, other: Map<string, QuadtreeNode>) => {
    for (let l = 0; l <= n.level; l++) {
      const k = n.ancestorKey(l)
      if (other.has(k)) return k
    }
    return null
  }
  const groups = new Map<string, { t: QuadtreeNode[], d: QuadtreeNode[] }>()
  const group = (k: string) => {
    let g = groups.get(k)
    if (!g) groups.set(k, (g = { t: [], d: [] }))
    return g
  }
  for (const t of target) {
    const d = above(t, shownKeys)
    group(d ? 'd' + d : 't' + t.key).t.push(t)
  }
  for (const d of shown) {
    const t = above(d, targetKeys)
    // Same node in both: its group is keyed as the shown node's.
    group(t && t !== d.key ? 't' + t : 'd' + d.key).d.push(d)
  }
  const out: QuadtreeNode[] = []
  for (const { t, d } of groups.values()) {
    if (t.every(n => built(n.key))) out.push(...t)
    else if (d.length) out.push(...d)
    else out.push(...t.filter(n => built(n.key)))
  }
  return out
}

/** Weathered S-type regolith is slightly red; fresh material is greyer (space weathering). */
const WEATHERED = new THREE.Color(1.0, 0.89, 0.76)
const FRESH = new THREE.Color(0.93, 0.93, 0.94)

/** A built terrain chunk: geometry in coordinates relative to `center` (body-fixed). */
export interface Chunk {
  geometry: THREE.BufferGeometry
  center: THREE.Vector3
}

/** Which chunk to build: a quadtree node's address. */
export interface ChunkAddress { faceIndex: number, level: number, ia: number, ib: number }

/** A chunk's arrays, plain data that moves between threads without copying. */
export interface ChunkData {
  position: Float32Array
  normal: Float32Array
  color: Float32Array
  centerHi: Float32Array
  centerLo: Float32Array
  index: Uint16Array
  center: [number, number, number]
}

/** Wrap a chunk's arrays as a three.js geometry (cheap: no copying). */
export function chunkFromData(d: ChunkData): Chunk {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(d.position, 3))
  geometry.setAttribute('normal', new THREE.BufferAttribute(d.normal, 3))
  geometry.setAttribute('color', new THREE.BufferAttribute(d.color, 3))
  geometry.setAttribute('aCenterHi', new THREE.BufferAttribute(d.centerHi, 3))
  geometry.setAttribute('aCenterLo', new THREE.BufferAttribute(d.centerLo, 3))
  geometry.setIndex(new THREE.BufferAttribute(d.index, 1))
  geometry.computeBoundingSphere()
  return { geometry, center: new THREE.Vector3(...d.center) }
}

/** The buffers of a chunk, to transfer rather than copy in postMessage. */
export const chunkTransfer = (d: ChunkData): ArrayBuffer[] =>
  [d.position, d.normal, d.color, d.centerHi, d.centerLo, d.index].map(a => a.buffer as ArrayBuffer)

/** Rec. 709 luminance of a linear colour. */
const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b

/**
 * The colour of the surface along a unit direction whose height above the
 * mean radius is `height`: its materials' colours weighted by composition,
 * times the albedo, then saturated by STYLE (art direction: the view only,
 * never the data).
 */
function surfaceColor(terrain: Terrain, x: number, y: number, z: number, height: number, out: THREE.Color): THREE.Color {
  const comp = terrain.compositionAt(x, y, z, height)
  let albedo: number
  if (comp) {
    let r = 0, g = 0, b = 0
    for (const k of ['tholin', 'nitrogen', 'methane', 'water'] as const) {
      const [pr, pg, pb] = PALETTE[k]
      const L = luma(pr, pg, pb)
      r += (comp[k] * pr) / L; g += (comp[k] * pg) / L; b += (comp[k] * pb) / L
    }
    out.setRGB(r, g, b)
    albedo = albedoOf(comp)
  } else {
    out.copy(WEATHERED).lerp(FRESH, terrain.freshnessAt(x, y, z))
    albedo = terrain.albedoAt(x, y, z)
  }
  const L = luma(out.r, out.g, out.b)
  const sat = STYLE.saturation
  out.setRGB(L + (out.r - L) * sat, L + (out.g - L) * sat, L + (out.b - L) * sat)
  const L2 = luma(out.r, out.g, out.b)
  return out.multiplyScalar(albedo / Math.max(1e-6, L2)).setRGB(Math.max(0, out.r), Math.max(0, out.g), Math.max(0, out.b))
}

/**
 * Build a terrain chunk for a quadtree leaf.
 *
 * - Vertices are stored relative to the chunk's centre: GPU floats (32-bit)
 *   resolve only about 12 cm at a million metres from the body's centre, but
 *   are exact near zero; three.js composes the large offset in 64-bit.
 * - The terrain is sampled once per vertex, on a grid with a one-vertex
 *   border so normals come from central differences that agree across chunk
 *   edges. Noise finer than the vertex spacing is left out (it would alias).
 * - A skirt hangs from every edge to hide cracks where neighbours have a
 *   different level of detail.
 * - Each vertex carries the chunk centre split into high and low 32-bit
 *   parts (aCenterHi + aCenterLo), so the shader can rebuild the body-fixed
 *   position near the viewer to the millimetre (regolith.ts).
 */
export function buildChunkData(address: ChunkAddress, resolution: number, terrain: Terrain): ChunkData {
  const { faceIndex, level, ia, ib } = address
  const node = new QuadtreeNode(faceIndex, level, ia, ib, level)
  const { face, offsetA, offsetB, size } = node
  const step = size / resolution
  const stride = resolution + 1
  const R = terrain.radius

  // The cube-sphere stretches cells by up to about 1.25; take the smaller spacing.
  const spacingM = step * R * 0.8
  const centre = terrain.surfacePoint(node.sphereCenter.x, node.sphereCenter.y, node.sphereCenter.z, new THREE.Vector3(), spacingM)
  const skirt = Math.max(2, 4 * spacingM)

  // Bordered grid of surface points, (resolution + 3)² of them.
  const g = resolution + 3
  const grid = new Float64Array(3 * g * g)
  const gridDir = new Float64Array(3 * g * g)
  const heights = new Float64Array(g * g)
  const cube = new THREE.Vector3()
  for (let j = -1; j <= resolution + 1; j++) {
    for (let i = -1; i <= resolution + 1; i++) {
      cube.copy(face.center).addScaledVector(face.axisA, offsetA + i * step).addScaledVector(face.axisB, offsetB + j * step)
      const s = cubeToSphere(cube.x, cube.y, cube.z)
      const r = terrain.radiusAt(s.x, s.y, s.z, spacingM)
      const k = (j + 1) * g + (i + 1)
      grid[3 * k] = s.x * r; grid[3 * k + 1] = s.y * r; grid[3 * k + 2] = s.z * r
      gridDir[3 * k] = s.x; gridDir[3 * k + 1] = s.y; gridDir[3 * k + 2] = s.z
      heights[k] = r - R
    }
  }

  const positions: number[] = []
  const normals: number[] = []
  const colors: number[] = []
  const dirs: THREE.Vector3[] = []
  const c = new THREE.Color()
  const da = new THREE.Vector3(), db = new THREE.Vector3(), n = new THREE.Vector3()
  const at = (i: number, j: number, out: THREE.Vector3) => {
    const k = 3 * ((j + 1) * g + (i + 1))
    return out.set(grid[k], grid[k + 1], grid[k + 2])
  }
  const tmp = new THREE.Vector3()
  for (let j = 0; j <= resolution; j++) {
    for (let i = 0; i <= resolution; i++) {
      const k = (j + 1) * g + (i + 1)
      const d = new THREE.Vector3(gridDir[3 * k], gridDir[3 * k + 1], gridDir[3 * k + 2])
      dirs.push(d)
      positions.push(grid[3 * k] - centre.x, grid[3 * k + 1] - centre.y, grid[3 * k + 2] - centre.z)
      at(i + 1, j, da).sub(at(i - 1, j, tmp))
      at(i, j + 1, db).sub(at(i, j - 1, tmp))
      n.crossVectors(da, db).normalize()
      if (n.dot(d) < 0) n.negate()
      normals.push(n.x, n.y, n.z)
      surfaceColor(terrain, d.x, d.y, d.z, heights[k], c)
      colors.push(c.r, c.g, c.b)
    }
  }

  // Winding: make the first triangle face outward, and use that for all.
  const v = (k: number) => new THREE.Vector3(positions[3 * k], positions[3 * k + 1], positions[3 * k + 2])
  const triNormal = new THREE.Vector3().crossVectors(v(stride).sub(v(0)), v(1).sub(v(0)))
  const flip = triNormal.dot(dirs[0]) < 0

  const indices: number[] = []
  const tri = (a: number, b: number, d: number) => (flip ? indices.push(a, d, b) : indices.push(a, b, d))
  for (let j = 0; j < resolution; j++) {
    for (let i = 0; i < resolution; i++) {
      const a = j * stride + i, b = a + 1, cc = a + stride, d = cc + 1
      tri(a, cc, b)
      tri(b, cc, d)
    }
  }

  // Skirts: the border vertices again, lowered, joined to the border by
  // quads drawn from both sides.
  const border: number[] = []
  for (let i = 0; i < resolution; i++) border.push(i)
  for (let j = 0; j < resolution; j++) border.push(j * stride + resolution)
  for (let i = resolution; i > 0; i--) border.push(resolution * stride + i)
  for (let j = resolution; j > 0; j--) border.push(j * stride)
  const base = positions.length / 3
  for (const k of border) {
    const d = dirs[k]
    positions.push(positions[3 * k] - d.x * skirt, positions[3 * k + 1] - d.y * skirt, positions[3 * k + 2] - d.z * skirt)
    normals.push(normals[3 * k], normals[3 * k + 1], normals[3 * k + 2])
    colors.push(colors[3 * k], colors[3 * k + 1], colors[3 * k + 2])
  }
  for (let m = 0; m < border.length; m++) {
    const a = border[m], b = border[(m + 1) % border.length]
    const a2 = base + m, b2 = base + ((m + 1) % border.length)
    indices.push(a, a2, b, b, a2, b2, a, b, a2, b, b2, a2)
  }

  // The chunk centre, split into exact high and low 32-bit parts.
  const count = positions.length / 3
  const hi = new Float32Array(3 * count)
  const lo = new Float32Array(3 * count)
  const ch = [Math.fround(centre.x), Math.fround(centre.y), Math.fround(centre.z)]
  const cl = [centre.x - ch[0], centre.y - ch[1], centre.z - ch[2]]
  for (let k = 0; k < count; k++) {
    hi.set(ch, 3 * k)
    lo.set(cl, 3 * k)
  }

  return {
    position: new Float32Array(positions), normal: new Float32Array(normals), color: new Float32Array(colors),
    centerHi: hi, centerLo: lo, index: new Uint16Array(indices), center: [centre.x, centre.y, centre.z],
  }
}

/**
 * Create the 6 root quadtree nodes (one per cube face).
 * @param {number} maxLevel - maximum subdivision depth
 * @returns {QuadtreeNode[]}
 */
export function createRootNodes(maxLevel: number): QuadtreeNode[] {
  return CUBE_FACES.map((_, i) => new QuadtreeNode(i, 0, 0, 0, maxLevel))
}
