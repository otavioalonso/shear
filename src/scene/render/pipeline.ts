import * as THREE from 'three'
import { aoBlurPass, aoPass, createQuad, downPass, outputPass, resolvePass, upPass } from './passes'

/**
 * From the scene to the screen: the scene in linear light (half floats, so
 * lamps and the Sun keep their real ratios) at a resolution that may be less
 * than the screen's; ambient occlusion from its depth; the temporal filter,
 * which smooths edges and brings it to full size; glare; exposure and film
 * curve (passes.ts says how each works).
 */
export interface FrameOptions {
  /** Fraction of the output's width and height to draw. */
  scale: number
  temporal: boolean
  occlusion: boolean
  /** Share of light scattered into the glow. */
  bloom: number
  filmic: number
  saturation: number
  contrast: number
  exposure: number
  /** Turn of the ground since the last frame, body-fixed ← scene for this frame. */
  toFixed: THREE.Matrix4
  /** Over 0: a still, the average of this many frames so far with nothing moving. */
  average: number
  /** The still's lens: f-number (0: a pinhole) and distance in focus, m. */
  lens: { stop: number, focus: number }
  /** Everything before is to be forgotten (a jump, a new view). */
  cut: boolean
}

const LEVELS = 6
const halton = (i: number, b: number) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b) } return r }

export function createPipeline() {
  const quad = createQuad()
  const ao = aoPass(), blur = aoBlurPass(), resolve = resolvePass(), down = downPass(), up = upPass(), output = outputPass()
  let scene: THREE.WebGLRenderTarget | null = null
  let half: THREE.WebGLRenderTarget[] = []
  let history: THREE.WebGLRenderTarget[] = []
  let chain: THREE.WebGLRenderTarget[] = []
  let size = ''
  let frame = 0, fresh = true
  const out = new THREE.Vector2()
  const previous = { view: new THREE.Matrix4(), viewFixed: new THREE.Matrix4(), projection: new THREE.Matrix4() }
  const _m = new THREE.Matrix4(), _view = new THREE.Matrix4(), _eye = new THREE.Matrix4()

  const target = (w: number, h: number, type: THREE.TextureDataType, format: THREE.PixelFormat, filter: THREE.MagnificationTextureFilter = THREE.LinearFilter) =>
    new THREE.WebGLRenderTarget(Math.max(1, Math.ceil(w)), Math.max(1, Math.ceil(h)), { type, format, minFilter: filter, magFilter: filter, depthBuffer: false, generateMipmaps: false })

  function free() {
    scene?.depthTexture?.dispose()
    for (const t of [scene, ...half, ...history, ...chain]) t?.dispose()
    scene = null; half = []; history = []; chain = []
  }
  function allocate(gl: THREE.WebGLRenderer) {
    gl.getDrawingBufferSize(out)
    const key = `${out.x}x${out.y}`
    if (key === size && scene) return
    free()
    size = key
    fresh = true
    scene = new THREE.WebGLRenderTarget(out.x, out.y, {
      type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false,
      depthTexture: new THREE.DepthTexture(out.x, out.y, THREE.FloatType),
    })
    scene.scissorTest = true
    half = [0, 1].map(() => target(out.x / 2, out.y / 2, THREE.HalfFloatType, THREE.RGFormat, THREE.NearestFilter))
    history = [0, 1].map(() => target(out.x, out.y, THREE.HalfFloatType, THREE.RGBAFormat))
    chain = Array.from({ length: LEVELS }, (_, i) => target(out.x / 2 ** (i + 1), out.y / 2 ** (i + 1), THREE.HalfFloatType, THREE.RGBAFormat))
  }

  return {
    render(gl: THREE.WebGLRenderer, world: THREE.Scene, camera: THREE.PerspectiveCamera, o: FrameOptions) {
      allocate(gl)
      frame++
      const w = Math.max(16, Math.round(out.x * o.scale)), h = Math.max(16, Math.round(out.y * o.scale))
      const P = camera.projectionMatrix.elements
      const [p8, p9] = [P[8], P[9]]
      // Shift the picture by less than a pixel, a new way each frame.
      const n = o.average > 0 ? 1024 : Math.max(8, Math.ceil(8 / (o.scale * o.scale)))
      const jx = o.temporal ? halton((frame % n) + 1, 2) - 0.5 : 0, jy = o.temporal ? halton((frame % n) + 1, 3) - 0.5 : 0
      P[8] = p8 - (2 * jx) / w
      P[9] = p9 - (2 * jy) / h
      // A real lens gathers light over its whole width: each frame of a still looks from another place on it, sheared
      // so that what is in focus stays put. 35 mm wide open at f/1.4 is 25 mm across.
      const lens = o.average > 0 && o.lens.stop > 0
      _view.copy(camera.matrixWorldInverse); _eye.copy(camera.matrixWorld)
      if (lens) {
        const r = (0.0175 / o.lens.stop) * Math.sqrt(halton((frame % 1024) + 1, 5)), a = 2 * Math.PI * halton((frame % 1024) + 1, 7)
        const x = r * Math.cos(a), y = r * Math.sin(a), f = o.lens.focus
        camera.matrixWorld.multiply(_m.makeTranslation(x, y, 0))
        camera.matrixWorldInverse.copy(camera.matrixWorld).invert()
        if (Number.isFinite(f)) { P[8] -= (P[0] * x) / f; P[9] -= (P[5] * y) / f }
      }
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
      const s = scene!
      s.viewport.set(0, 0, w, h)
      s.scissor.set(0, 0, w, h)
      gl.setRenderTarget(s)
      gl.clear(true, true, false)
      camera.matrixWorldAutoUpdate = false
      gl.render(world, camera)
      camera.matrixWorldAutoUpdate = true
      P[8] = p8; P[9] = p9
      camera.matrixWorldInverse.copy(_view); camera.matrixWorld.copy(_eye)
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()

      const proj = new THREE.Vector4(P[0], P[5], P[10], P[14])
      const frameSize = new THREE.Vector2(w, h)
      if (o.occlusion) {
        for (const t of half) { t.viewport.set(0, 0, Math.ceil(w / 2), Math.ceil(h / 2)) }
        Object.assign(ao.uniforms.tDepth, { value: s.depthTexture })
        ao.uniforms.uProj.value.copy(proj); ao.uniforms.uSize.value.copy(frameSize); ao.uniforms.uFrame.value = o.temporal ? frame : 0
        quad(gl, ao, half[0])
        blur.uniforms.tAo.value = half[0].texture; blur.uniforms.uSize.value.copy(frameSize)
        quad(gl, blur, half[1])
      }

      // Where things were: this view → scene → body-fixed → then's view → then's clip.
      const u = resolve.uniforms
      const viewFixed = _m.multiplyMatrices(o.toFixed, camera.matrixWorld).clone()
      u.uPrevious.value.copy(previous.viewFixed).invert().premultiply(previous.projection).multiply(viewFixed)
      u.uPreviousSky.value.copy(previous.view).invert().premultiply(previous.projection).multiply(camera.matrixWorld)
      previous.view.copy(camera.matrixWorld); previous.viewFixed.copy(viewFixed); previous.projection.copy(camera.projectionMatrix)
      u.tColor.value = s.texture; u.tDepth.value = s.depthTexture; u.tAo.value = half[1].texture; u.tHistory.value = history[0].texture
      u.uProj.value.copy(proj); u.uSize.value.copy(frameSize); u.uOut.value.copy(out)
      u.uJitter.value.set(jx, jy)
      u.uExposure.value = o.exposure; u.uAoOn.value = o.occlusion ? 1 : 0
      u.uBlend.value = !o.temporal || fresh || o.cut ? 1 : 0.1
      u.uAverage.value = o.average
      quad(gl, resolve, history[1])
      history.reverse()
      fresh = false
      const image = history[0].texture

      if (o.bloom > 0) {
        let from = image, from2 = out
        chain.forEach((t, i) => {
          down.uniforms.tMap.value = from; down.uniforms.uTexel.value.set(1 / from2.x, 1 / from2.y)
          down.uniforms.uCap.value = i ? 1e6 : 2e4 / Math.max(o.exposure, 1e-3)
          quad(gl, down, t)
          from = t.texture; from2 = new THREE.Vector2(t.width, t.height)
        })
        const auto = gl.autoClear
        gl.autoClear = false
        for (let i = LEVELS - 1; i > 0; i--) {
          up.uniforms.tMap.value = chain[i].texture; up.uniforms.uTexel.value.set(1 / chain[i].width, 1 / chain[i].height)
          up.uniforms.uWeight.value = 1
          quad(gl, up, chain[i - 1])
        }
        gl.autoClear = auto
      }
      const f = output.uniforms
      f.tMap.value = image; f.tBloom.value = chain[0].texture; f.uOut.value.copy(out); f.uExposure.value = o.exposure
      f.uBloom.value = o.bloom; f.uSharpen.value = o.temporal ? (o.average ? 0 : 0.6) : 0
      f.uFilmic.value = o.filmic; f.uSaturation.value = o.saturation; f.uContrast.value = o.contrast; f.uFrame.value = frame
      quad(gl, output, null)
    },
    dispose() { free(); for (const m of [ao, blur, resolve, down, up, output]) m.dispose() },
  }
}
