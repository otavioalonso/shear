import * as THREE from 'three'
import { albedoOf, sunlightOn, type Terrain } from '../sim/terrain'
import { PALETTE } from './style'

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
   * it does not flicker at the boundary. `ground` is the radius of the
   * ground below the camera: distances are to the land at that height, so a
   * mountain top is as detailed underfoot as a plain.
   */
  update(cameraPos: THREE.Vector3, radius: number, detail: number, ground = radius): QuadtreeNode[] {
    const c = this.sphereCenter
    const dist = Math.hypot(cameraPos.x - c.x * ground, cameraPos.y - c.y * ground, cameraPos.z - c.z * ground)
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
    for (const child of this.children) leaves.push(...child.update(cameraPos, radius, detail, ground))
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
const WEATHERED = [1.0, 0.89, 0.76]
const FRESH = [0.93, 0.93, 0.94]

/** Which chunk to build: a quadtree node's address. */
export interface ChunkAddress { faceIndex: number, level: number, ia: number, ib: number }

/**
 * A chunk's arrays, plain data that moves between threads without copying;
 * 24 bytes a vertex.
 * - position: m, relative to `center` (body-fixed);
 * - normal: unit vector and, last, how much this is bedrock (0..1), × 32767;
 * - color: √ of the linear albedo, R G B, and how much frost lies there, × 255.
 */
export interface ChunkData {
  position: Float32Array
  normal: Int16Array
  color: Uint8Array
  center: [number, number, number]
  /** Radius of a sphere about `center` that holds it, m. */
  bound: number
  /** Greatest distance of its surface from the body's centre, m. */
  top: number
}

/** The buffers of a chunk, to transfer rather than copy in postMessage. */
export const chunkTransfer = (d: ChunkData): ArrayBuffer[] => [d.position, d.normal, d.color].map(a => a.buffer as ArrayBuffer)

export const chunkVertices = (resolution: number) => (resolution + 1) ** 2 + 4 * resolution

/** Rec. 709 luminance of a linear colour. */
const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b
const smoothstep = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t) }

/**
 * The colour of the surface along a unit direction whose height above the
 * mean radius is `height`: its materials' colours weighted by composition,
 * times the albedo. Steep ground (`rock`) sheds its soil and shows the
 * water-ice bedrock; methane, frozen on from the gas, stays. `sunlight` and
 * `resolution` are compositionAt's. out[3] is how much methane there is to
 * make frost of (0..1): next to none on low ground in the dark belt.
 */
export function surfaceColor(terrain: Terrain, x: number, y: number, z: number, height: number, rock: number, out: number[], sunlight = 1, resolution = 0): void {
  const comp = terrain.compositionAt(x, y, z, height, sunlight, resolution)
  let albedo: number
  out[3] = comp ? Math.min(1, 2 * comp.methane) : 0
  if (comp) {
    comp.water += (comp.tholin + comp.nitrogen) * rock
    comp.tholin *= 1 - rock
    comp.nitrogen *= 1 - rock
    out[0] = out[1] = out[2] = 0
    for (const k of ['tholin', 'nitrogen', 'methane', 'water'] as const) {
      const p = PALETTE[k], w = comp[k] / luma(p[0], p[1], p[2])
      out[0] += w * p[0]; out[1] += w * p[1]; out[2] += w * p[2]
    }
    albedo = albedoOf(comp)
  } else {
    const f = terrain.freshnessAt(x, y, z)
    for (let i = 0; i < 3; i++) out[i] = WEATHERED[i] + (FRESH[i] - WEATHERED[i]) * f
    albedo = terrain.albedoAt(x, y, z)
  }
  const k = albedo / Math.max(1e-6, luma(out[0], out[1], out[2]))
  for (let i = 0; i < 3; i++) out[i] = Math.max(0, out[i] * k)
}

/**
 * How far apart two points must be for the slope between them to say what
 * the ground is made of, m. Loose soil lies some 10 m deep on old ground (4–5
 * on the lunar maria, 10–15 in the highlands: McKay et al. 1991): a pit or a
 * bank smaller than a few times that is soil all through, however steep; a
 * taller cliff is bedrock.
 */
const CLIFF = 24

/** Cosine of the slope over ±CLIFF at the corners of n × n squares of a node, row by row. */
function broadSlopes(terrain: Terrain, node: QuadtreeNode, n: number): Float32Array {
  const { face: { center: C, axisA: A, axisB: B }, offsetA, offsetB, size } = node, out = new Float32Array((n + 1) ** 2)
  const e = new THREE.Vector3(), f = new THREE.Vector3(), q = new THREE.Vector3(), up = new THREE.Vector3(), step = CLIFF / terrain.radius
  const at = (s: THREE.Vector3, k: number) => {
    q.copy(up).addScaledVector(s, k * step).normalize()
    return terrain.radiusAt(q.x, q.y, q.z, CLIFF / 2)
  }
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      const a = offsetA + (i / n) * size, b = offsetB + (j / n) * size
      up.copy(cubeToSphere(C.x + A.x * a + B.x * b, C.y + A.y * a + B.y * b, C.z + A.z * a + B.z * b)).normalize()
      e.copy(A).addScaledVector(up, -up.dot(A)).normalize()
      f.crossVectors(up, e)
      const gx = (at(e, 1) - at(e, -1)) / (2 * CLIFF), gy = (at(f, 1) - at(f, -1)) / (2 * CLIFF)
      out[j * (n + 1) + i] = 1 / Math.sqrt(1 + gx * gx + gy * gy)
    }
  }
  return out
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
 */
export function buildChunkData(address: ChunkAddress, resolution: number, terrain: Terrain): ChunkData {
  const { faceIndex, level, ia, ib } = address
  const node = new QuadtreeNode(faceIndex, level, ia, ib, level)
  const { face, offsetA, offsetB, size } = node
  const step = size / resolution, stride = resolution + 1, R = terrain.radius
  // The cube-sphere stretches cells by up to about 1.25; take the smaller spacing.
  const spacingM = step * R * 0.8
  const centre = terrain.surfacePoint(node.sphereCenter.x, node.sphereCenter.y, node.sphereCenter.z, new THREE.Vector3(), spacingM)
  const skirt = Math.max(2 * spacingM, 0.5)

  // Bordered grid of surface points, (resolution + 3)² of them, relative to the centre, with their directions.
  const g = resolution + 3
  const p = new Float64Array(3 * g * g), dir = new Float64Array(3 * g * g), height = new Float64Array(g * g)
  const { center: C, axisA: A, axisB: B } = face
  for (let j = 0; j < g; j++) {
    const b = offsetB + (j - 1) * step
    for (let i = 0; i < g; i++) {
      const a = offsetA + (i - 1) * step
      const x = C.x + A.x * a + B.x * b, y = C.y + A.y * a + B.y * b, z = C.z + A.z * a + B.z * b
      const x2 = x * x, y2 = y * y, z2 = z * z
      const sx = x * Math.sqrt(1 - y2 / 2 - z2 / 2 + (y2 * z2) / 3)
      const sy = y * Math.sqrt(1 - z2 / 2 - x2 / 2 + (z2 * x2) / 3)
      const sz = z * Math.sqrt(1 - x2 / 2 - y2 / 2 + (x2 * y2) / 3)
      const r = terrain.radiusAt(sx, sy, sz, spacingM), k = j * g + i
      dir[3 * k] = sx; dir[3 * k + 1] = sy; dir[3 * k + 2] = sz
      p[3 * k] = sx * r - centre.x; p[3 * k + 1] = sy * r - centre.y; p[3 * k + 2] = sz * r - centre.z
      height[k] = r - R
    }
  }

  const count = chunkVertices(resolution)
  const position = new Float32Array(3 * count), normal = new Int16Array(4 * count), color = new Uint8Array(4 * count)
  const c = [0, 0, 0, 0], ices = !!terrain.compositionAt(1, 0, 0)
  let bound = 0, top = 0
  // Where the mesh is finer than a cliff is tall, the slope over the length of one is worked out apart, on a coarse grid.
  const n0 = Math.min(8, Math.max(1, Math.ceil((resolution * spacingM) / CLIFF))), broad = spacingM < CLIFF ? broadSlopes(terrain, node, n0) : null
  for (let j = 0; j <= resolution; j++) {
    for (let i = 0; i <= resolution; i++) {
      const v = j * stride + i, k = (j + 1) * g + (i + 1), e = 3 * (k + 1), w = 3 * (k - 1), n = 3 * (k + g), s = 3 * (k - g)
      const ax = p[e] - p[w], ay = p[e + 1] - p[w + 1], az = p[e + 2] - p[w + 2]
      const bx = p[n] - p[s], by = p[n + 1] - p[s + 1], bz = p[n + 2] - p[s + 2]
      let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx
      const dx = dir[3 * k], dy = dir[3 * k + 1], dz = dir[3 * k + 2]
      const len = Math.hypot(nx, ny, nz)
      nx /= len; ny /= len; nz /= len
      const up = nx * dx + ny * dy + nz * dz
      const px = p[3 * k], py = p[3 * k + 1], pz = p[3 * k + 2]
      position[3 * v] = px; position[3 * v + 1] = py; position[3 * v + 2] = pz
      bound = Math.max(bound, Math.hypot(px, py, pz))
      top = Math.max(top, height[k])
      // Loose ground lies at up to about 32°, its angle of repose; a steeper cliff is bedrock, and so are the massifs, but soil
      // stays on their gentle slopes and on ledges.
      let slope = up
      if (broad) {
        const x = (i / resolution) * n0, y = (j / resolution) * n0, a = Math.min(n0 - 1, Math.floor(x)), b = Math.min(n0 - 1, Math.floor(y)), q = b * (n0 + 1) + a
        slope = (1 - (y - b)) * (broad[q] + (x - a) * (broad[q + 1] - broad[q])) + (y - b) * (broad[q + n0 + 1] + (x - a) * (broad[q + n0 + 2] - broad[q + n0 + 1]))
      }
      const massif = terrain.massifAt(dx, dy, dz)
      const rock = Math.max(smoothstep(0.88, 0.8, slope), massif * smoothstep(0.985, 0.93, slope)) * (broad ? smoothstep(0.995, 0.95, up) : 1)
      // Frost keeps where the Sun is weakest, on slopes turned to the pole, where there is methane for it.
      const sunlight = ices ? sunlightOn(nx, nz, dy) : 1, shade = ices ? smoothstep(0.06, 0.35, 1 - sunlight) : 0
      normal[4 * v] = Math.round(nx * 32767); normal[4 * v + 1] = Math.round(ny * 32767); normal[4 * v + 2] = Math.round(nz * 32767)
      normal[4 * v + 3] = Math.round(rock * 32767)
      surfaceColor(terrain, dx, dy, dz, height[k], rock, c, sunlight, spacingM)
      for (let m = 0; m < 3; m++) color[4 * v + m] = Math.min(255, Math.round(255 * Math.sqrt(c[m])))
      color[4 * v + 3] = Math.round(255 * shade * c[3])
    }
  }
  // Skirts: the border vertices again, lowered.
  const base = stride * stride
  border(resolution).forEach((k, m) => {
    const v = base + m, i = k % stride, j = (k - i) / stride, d = 3 * ((j + 1) * g + (i + 1))
    for (let q = 0; q < 3; q++) position[3 * v + q] = position[3 * k + q] - dir[d + q] * skirt
    for (let q = 0; q < 4; q++) { normal[4 * v + q] = normal[4 * k + q]; color[4 * v + q] = color[4 * k + q] }
  })
  return { position, normal, color, center: [centre.x, centre.y, centre.z], bound: bound + skirt, top: R + top }
}

/** The border vertices of a chunk, in order round it. */
function border(resolution: number): number[] {
  const stride = resolution + 1, out: number[] = []
  for (let i = 0; i < resolution; i++) out.push(i)
  for (let j = 0; j < resolution; j++) out.push(j * stride + resolution)
  for (let i = resolution; i > 0; i--) out.push(resolution * stride + i)
  for (let j = resolution; j > 0; j--) out.push(j * stride)
  return out
}

/** The triangles of any chunk (they are all alike), counter-clockwise from above, and its skirts, seen from outside. */
export function chunkIndex(resolution: number): Uint16Array {
  const stride = resolution + 1, out: number[] = []
  for (let j = 0; j < resolution; j++) {
    for (let i = 0; i < resolution; i++) {
      const a = j * stride + i, b = a + 1, c = a + stride, d = c + 1
      // Diagonals alternate, so ridges do not all run one way.
      if ((i + j) % 2) out.push(a, b, d, a, d, c)
      else out.push(a, b, c, b, d, c)
    }
  }
  const edge = border(resolution), base = stride * stride
  for (let m = 0; m < edge.length; m++) {
    const n = (m + 1) % edge.length
    out.push(edge[m], base + m, base + n, edge[m], base + n, edge[n])
  }
  return new Uint16Array(out)
}

/**
 * Create the 6 root quadtree nodes (one per cube face).
 * @param {number} maxLevel - maximum subdivision depth
 * @returns {QuadtreeNode[]}
 */
export function createRootNodes(maxLevel: number): QuadtreeNode[] {
  return CUBE_FACES.map((_, i) => new QuadtreeNode(i, 0, 0, 0, maxLevel))
}
