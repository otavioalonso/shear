import * as THREE from 'three'
import { CASCADES, LAMP_TILES, LIT } from './lit'

/**
 * Shadows: one large depth texture, cut into tiles. Six tiles hold the
 * Sun's shadows in boxes of growing size around you (cascades), so a texel
 * is about as large on the screen at your feet as on mountains 40 km away.
 * A row of smaller ones is for the work lights under the domes.
 *
 * A tile is drawn again only when what it shows has changed: you have moved
 * far enough within its box, the Sun has moved enough to shift a shadow in
 * it by half a texel (two seconds for the finest, ten or more for the rest),
 * the telescope turns, or the ground has been refined. Until then it stays
 * fixed to the ground, which turns with the body. Most frames draw none.
 *
 * Objects cast shadows if castShadow is set, as three.js has it; they are
 * marked with a layer so the shadow camera sees them alone.
 */
const HALF = [13, 52, 210, 1000, 6000, 40000] // m, half width of each box
const MOVED = 0.25                            // of the half width: how far you go before a box follows
/** What casts the shadows that matter in each box, m tall: buildings, then hills, then mountains. */
const CASTER = [15, 15, 40, 200, 1500, 3800]
const UPSTREAM = 30000, DOWNSTREAM = 30000    // m along the rays: how far off a mountain can be and still shade you; how deep the box is
export const SHADOW_LAYER = 1
/** The great mirror alone: it does not see itself (mirror.ts). */
export const MIRROR_LAYER = 2

export interface SpotShadow {
  /** Body-fixed position and direction. */
  position: THREE.Vector3
  direction: THREE.Vector3
  angle: number
  reach: number
}

interface Tile {
  dirty: boolean
  drawn: boolean
  time: number
  at: THREE.Vector3     // body-fixed centre when drawn
  sun: THREE.Vector3    // body-fixed direction when drawn
  /** Body-fixed → tile coordinates, 0..1. */
  matrix: THREE.Matrix4
}
const newTile = (): Tile => ({ dirty: true, drawn: false, time: -Infinity, at: new THREE.Vector3(), sun: new THREE.Vector3(), matrix: new THREE.Matrix4() })

const TO_UNIT = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)

export function createShadows() {
  const depthOnly = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide })
  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, UPSTREAM + DOWNSTREAM)
  const persp = new THREE.PerspectiveCamera(60, 1, 0.6, 40)
  ortho.layers.set(SHADOW_LAYER)
  persp.layers.set(SHADOW_LAYER)
  const suns = Array.from({ length: CASCADES }, newTile)
  const lamps = Array.from({ length: LAMP_TILES }, newTile)
  let target: THREE.WebGLRenderTarget | null = null
  let size = 0
  let turn = 0

  function allocate(tile: number) {
    if (tile === size) return
    target?.dispose()
    size = tile
    const w = 3 * tile, h = 2.5 * tile
    target = new THREE.WebGLRenderTarget(w, h, {
      format: THREE.RedFormat, type: THREE.UnsignedByteType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false,
      depthTexture: new THREE.DepthTexture(w, h, THREE.FloatType),
    })
    const d = target.depthTexture!
    // A lookup compares, and blends the answers of the four nearest texels.
    d.compareFunction = THREE.LessEqualCompare
    d.minFilter = d.magFilter = THREE.LinearFilter
    target.scissorTest = true
    for (const t of [...suns, ...lamps]) { t.dirty = true; t.drawn = false }
    LIT.uShadowAtlas.value = d
    LIT.uAtlasScale.value.set(1 / 3, 1 / 2.5, 1 / 6, 0.5 / 2.5)
    LIT.uTileTexel.value = 1 / tile
    HALF.forEach((half, i) => { LIT.uShadowTexel.value[i] = (2 * half) / tile })
  }

  const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3(), _c = new THREE.Vector3(), _spin = new THREE.Matrix4()

  function draw(gl: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.Camera, x: number, y: number, s: number) {
    target!.viewport.set(x, y, s, s)
    target!.scissor.set(x, y, s, s)
    gl.setRenderTarget(target)
    gl.clear(true, true, false)
    gl.render(scene, cam)
  }

  return {
    /** What casts shadows has changed (a telescope turned, new ground): draw again soon; `near` leaves the far boxes, which would not show it. */
    touch(near = false) {
      suns.forEach((t, i) => { if (!near || i < 3) t.dirty = true })
      if (near) for (const t of lamps) t.dirty = true
    },
    touchLamps() { for (const t of lamps) t.dirty = true },
    /**
     * Draw what needs drawing, at most `budget` tiles (all, the first time).
     * `eye` and `sun` are body-fixed, `spin` the body's turn about its axis now.
     */
    update(gl: THREE.WebGLRenderer, scene: THREE.Scene, eye: THREE.Vector3, sun: THREE.Vector3, spin: number, now: number,
      spots: (SpotShadow | null)[], day: boolean, tile: number, budget: number) {
      allocate(tile)
      _spin.makeRotationY(spin)
      const todo: (() => void)[] = []
      if (day) {
        suns.forEach((t, i) => {
          const half = HALF[i]
          const stale = !t.drawn || t.at.distanceTo(eye) > MOVED * half || t.sun.angleTo(sun) > half / size / CASTER[i]
            || (t.dirty && now - t.time > (i < 3 ? 0.1 : 0.6))
          if (!stale) return
          todo.push(() => {
            t.at.copy(eye); t.sun.copy(sun); t.dirty = false; t.drawn = true; t.time = now
            // Looking down the Sun's rays, the box's up along the body's axis.
            _z.copy(sun)
            _x.set(0, 1, 0).cross(_z)
            if (_x.lengthSq() < 1e-8) _x.set(1, 0, 0)
            _x.normalize()
            _y.crossVectors(_z, _x)
            _c.copy(eye).addScaledVector(sun, UPSTREAM)
            ortho.left = ortho.bottom = -half
            ortho.right = ortho.top = half
            ortho.updateProjectionMatrix()
            ortho.matrix.makeBasis(_x, _y, _z).setPosition(_c)
            t.matrix.copy(ortho.matrix).invert().premultiply(ortho.projectionMatrix).premultiply(TO_UNIT)
            ortho.matrix.premultiply(_spin)
            ortho.matrix.decompose(ortho.position, ortho.quaternion, ortho.scale)
            ortho.updateMatrixWorld(true)
            draw(gl, scene, ortho, (i % 3) * size, Math.floor(i / 3) * size, size)
          })
        })
      }
      lamps.forEach((t, i) => {
        const spot = spots[i]
        if (!spot || (t.drawn && !t.dirty && t.at.equals(spot.position))) return
        todo.push(() => {
          t.at.copy(spot.position); t.dirty = false; t.drawn = true; t.time = now
          persp.fov = Math.min(150, (2.04 * spot.angle * 180) / Math.PI)
          persp.far = spot.reach
          persp.updateProjectionMatrix()
          _z.copy(spot.direction).negate()
          _x.copy(spot.position).normalize().cross(_z).normalize()
          _y.crossVectors(_z, _x)
          persp.matrix.makeBasis(_x, _y, _z).setPosition(spot.position)
          t.matrix.copy(persp.matrix).invert().premultiply(persp.projectionMatrix).premultiply(TO_UNIT)
          persp.matrix.premultiply(_spin)
          persp.matrix.decompose(persp.position, persp.quaternion, persp.scale)
          persp.updateMatrixWorld(true)
          draw(gl, scene, persp, (i * size) / 2, 2 * size, size / 2)
        })
      })
      const first = suns.some(t => day && !t.drawn)
      const n = first ? todo.length : Math.min(todo.length, budget)
      if (n) {
        const old = { target: gl.getRenderTarget(), override: scene.overrideMaterial, background: scene.background }
        scene.overrideMaterial = depthOnly
        scene.background = null
        // Take turns, so that one tile that always wants drawing does not hold up the rest.
        for (let k = 0; k < n; k++) todo[(turn + k) % todo.length]()
        turn += n
        scene.overrideMaterial = old.override
        scene.background = old.background
        gl.setRenderTarget(old.target)
      }
      return n
    },
    /** Set the lookup matrices for this view: view → tile. `toFixed` is view → body-fixed. */
    bind(toFixed: THREE.Matrix4) {
      suns.forEach((t, i) => LIT.uShadowMat.value[i].multiplyMatrices(t.matrix, toFixed))
      lamps.forEach((t, i) => LIT.uLampMat.value[i].multiplyMatrices(t.matrix, toFixed))
    },
    dispose() { target?.dispose(); depthOnly.dispose(); target = null; size = 0 },
  }
}

export type Shadows = ReturnType<typeof createShadows>
