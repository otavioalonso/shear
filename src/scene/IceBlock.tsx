import { useMemo } from 'react'
import * as THREE from 'three'
import { ICE_BLOCK, type Building } from '../sim/observatory'
import { SIDE } from '../sim/ice-shaft'
import { seedRandom } from '../sim/random'

type P = [number, number, number]

/**
 * A block of clear ice with a shaft down it (sim/ice-shaft.ts), as its
 * surfaces: outside, on top round the mouth, and down the shaft and its side
 * room. At each of them a little of the light is thrown back (ice has a
 * refractive index of 1.31: 2 % head on, more at a slant). The boxes it is
 * made of for collisions would show their seams inside. Left out: that what
 * lies behind looks shifted by refraction.
 */
export default function IceBlock({ ice }: { ice: Building }) {
  const { outside, inside, position, quaternion } = useMemo(() => {
    const { half: B, height: H, shaft: s } = ICE_BLOCK, side = ice.boxes.length > 4
    const quads = (list: P[][], tops = 0) => {
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.Float32BufferAttribute(list.flatMap(([a, b, c, d]) => [a, b, c, a, c, d]).flat(), 3))
      g.setAttribute('uv', new THREE.Float32BufferAttribute(list.flatMap(([a, b, c, d], i) => (i < list.length - tops ? [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1]
        // The top is one face, of which the frost keeps to the outer edges.
        : [a, b, c, a, c, d].flatMap(([x, , z]) => [(x + B) / (2 * B), (z + B) / (2 * B)]))), 2))
      g.computeVertexNormals()
      return g
    }
    /** An upright wall from (x, z) to (X, Z), between two heights. */
    const wall = (x: number, z: number, X: number, Z: number, y0: number, y1: number): P[] => [[x, y0, z], [X, y0, Z], [X, y1, Z], [x, y1, z]]
    const flat = (x: number, z: number, X: number, Z: number, y: number): P[] => [[x, y, Z], [X, y, Z], [X, y, z], [x, y, z]]
    const low = -2
    const outside = quads([
      wall(-B, B, B, B, low, H), wall(B, B, B, -B, low, H), wall(B, -B, -B, -B, low, H), wall(-B, -B, -B, B, low, H),
      flat(-B, -B, -s, B, H), flat(s, -B, B, B, H), flat(-s, -B, s, -s, H), flat(-s, s, s, B, H),
    ], 4)
    const L = SIDE.length, h = SIDE.height
    const inside = quads([
      wall(-s, -s, s, -s, low, H), wall(s, s, -s, s, side ? h : low, H), wall(-s, s, -s, -s, low, H), wall(s, -s, s, s, low, H),
      ...(side ? [wall(-s, L, -s, s, low, h), wall(s, s, s, L, low, h), wall(s, L, -s, L, low, h), flat(-s, s, s, L, h)] : []),
    ])
    const v = (p: P) => new THREE.Vector3(...p)
    return {
      outside, inside, position: v(ice.origin),
      quaternion: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(v(ice.x), v(ice.y), v(ice.z))),
    }
  }, [ice])
  return (
    <group position={position} quaternion={quaternion}>
      <mesh geometry={inside} material={SHAFT} renderOrder={1} />
      <mesh geometry={outside} material={CLEAR} renderOrder={2} />
    </group>
  )
}

/**
 * How much of the light each part of a face throws back, drawn once: little
 * where it is clear; much at its edges, where the ice has cracked fine and
 * frost has settled; and a few healed cracks across it.
 */
function frost(clear: number, rim: number, cracks: number, seed: string): THREE.CanvasTexture {
  const N = 1024, canvas = document.createElement('canvas'), g = canvas.getContext('2d')!, random = seedRandom(seed)
  canvas.width = canvas.height = N
  const grey = (v: number, a = 1) => `rgba(${[v, v, v].map(x => Math.round(255 * x)).join()},${a})`
  g.fillStyle = grey(clear)
  g.fillRect(0, 0, N, N)
  g.lineCap = 'round'
  // Needles of frost, in from the edges.
  for (let i = 0; i < 16000; i++) {
    const along = random() * N, deep = N * rim * random() ** 3, side = Math.floor(4 * random()), slant = (random() - 0.5) * deep
    const p = ([[along, 0, along + slant, deep], [along, N, along + slant, N - deep], [0, along, deep, along + slant], [N, along, N - deep, along + slant]] as const)[side]
    g.strokeStyle = grey(0.8, 0.1)
    g.lineWidth = 0.8 + 1.4 * random()
    g.beginPath(); g.moveTo(p[0], p[1]); g.lineTo(p[2], p[3]); g.stroke()
  }
  for (let i = 0; i < cracks; i++) {
    let x = random() * N, y = random() * N, way = random() * 2 * Math.PI
    g.strokeStyle = grey(0.7, 0.12 + 0.25 * random())
    g.lineWidth = 0.7 + random()
    g.beginPath(); g.moveTo(x, y)
    for (let k = 0; k < 24; k++) { way += (random() - 0.5) * 0.7; x += 24 * Math.cos(way); y += 24 * Math.sin(way); g.lineTo(x, y) }
    g.stroke()
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.anisotropy = 8
  return texture
}

const clear = (color: string, alphaMap: THREE.Texture) =>
  new THREE.MeshPhysicalMaterial({ color, roughness: 0.12, metalness: 0, ior: 1.31, transparent: true, alphaMap, depthWrite: false, side: THREE.DoubleSide })
const CLEAR = clear('#c4e6ff', frost(0.09, 0.1, 14, 'ice-outside')), SHAFT = clear('#e4f6ff', frost(0.13, 0.22, 6, 'ice-shaft'))
