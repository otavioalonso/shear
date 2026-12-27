import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'

import { spinAngle, toBodyFixed, type Body } from '../../sim/body'
import { DEG } from '../../sim/astro/constants'
import { game } from '../game'
import { SUN_COLOR, SUN_INTENSITY } from '../light'
import { settings, quality } from '../settings'
import { style } from '../style'
import { collectLamps } from './lamps'
import { LIT } from './lit'
import { createMirror } from './mirror'
import { createPipeline } from './pipeline'
import { dome } from '../rooms'
import { renderer } from './state'
import { MIRROR_LAYER, createShadows, type SpotShadow } from './shadows'
import { createGovernor } from './governor'

/**
 * Draws each frame, after everything else in the scene has had its turn to
 * move: light and shadows for this view, then the image (pipeline.ts).
 */
export default function Renderer({ body }: { body: Body }) {
  const { gl, scene } = useThree()
  const pipeline = useMemo(() => createPipeline(), [])
  const shadows = useMemo(() => createShadows(), [])
  const mirror = useMemo(() => createMirror(), [])
  const governor = useMemo(() => createGovernor(), [])
  useEffect(() => {
    renderer.shadowsChanged = near => shadows.touch(near)
    scene.matrixWorldAutoUpdate = false // done once a frame, here, not for every shadow tile
    gl.info.autoReset = false
    return () => { pipeline.dispose(); shadows.dispose(); mirror.dispose() }
  }, [gl, scene, pipeline, shadows, mirror])

  const spots = useRef<(SpotShadow | null)[]>([null, null, null, null])
  const last = useRef({ marked: -Infinity, mode: '', at: new THREE.Vector3() })
  const t = useMemo(() => ({ fixed: new THREE.Matrix4(), toScene: new THREE.Matrix4(), view: new THREE.Matrix4(), eye: new THREE.Vector3(), sun: new THREE.Vector3(), up: new THREE.Vector3() }), [])

  /** Set the directions and matrices of the light for a camera. */
  const aim = (camera: THREE.Camera) => {
    t.view.multiplyMatrices(t.fixed, camera.matrixWorld)
    shadows.bind(t.view)
    mirror.bind(t.view)
    if (dome.radius > 0) LIT.uRoomMat.value.multiplyMatrices(dome.toLocal, t.view)
    LIT.uSunDir.value.copy(game.sunDir).transformDirection(camera.matrixWorldInverse)
    LIT.uUp.value.copy(t.up).transformDirection(camera.matrixWorldInverse)
  }

  useFrame((state, delta) => {
    const camera = state.camera as THREE.PerspectiveCamera
    camera.layers.enable(MIRROR_LAYER)
    gl.info.reset()
    const now = state.clock.elapsedTime
    scene.updateMatrixWorld()
    camera.updateMatrixWorld()
    const spin = spinAngle(body, game.renderTime)
    t.fixed.makeRotationY(-spin)

    // What casts shadows is on the shadow layer too: looked through now and then, as things come and go.
    if (now - last.current.marked > 1) {
      last.current.marked = now
      scene.traverse(o => { if ((o as THREE.Mesh).isMesh && o.castShadow) o.layers.enable(1) })
    }

    // The Sun. Its light goes out over the last half degree above the horizon, as the hills around come between.
    const alt = game.sunAltitude, day = THREE.MathUtils.smoothstep(alt, -0.6, 0.3)
    toBodyFixed(body, game.renderTime, camera.position, t.eye)
    toBodyFixed(body, game.renderTime, game.sunDir, t.sun)
    const surface = game.view.mode === 'surface'
    collectLamps(camera.matrixWorldInverse, camera.position, t.fixed, spots.current)
    if (surface) renderer.tiles += shadows.update(gl, scene, t.eye, t.sun, spin, now, spots.current, day > 0, quality().shadowTile, 2)
    // From far off, the ground's own shape says where it is day.
    LIT.uSunColor.value.copy(SUN_COLOR).multiplyScalar(SUN_INTENSITY * (surface ? day : 1))
    t.up.copy(camera.position).normalize()
    LIT.uFrame.value = settings.antialiasing ? (LIT.uFrame.value + 1) % 64 : -1
    // Light off the plain around: radiance A E sin(altitude) / π. From the sky: starlight (style.ts), and what the haze scatters down,
    // about half of the E ω τ it takes from the beam.
    const e = SUN_INTENSITY * Math.max(0, Math.sin(alt * DEG)) * day
    LIT.uGroundLight.value.copy(game.groundColor).multiplyScalar(e / Math.PI)
    const beta = LIT.uHazeBeta.value, H = 1 / Math.max(LIT.uHazeInvH.value, 1e-9), aerial = style().aerialPerspective
    LIT.uSkyLight.value.setRGB(beta.x, beta.y, beta.z).multiplyScalar((0.5 * H * LIT.uHazeSun.value.r) / aerial / Math.PI).addScalar((style().nightLight * (1 - 0.8 * day)) / Math.PI)

    // What the mirror shows, a face at a time.
    if (surface && dome.radius > 0) {
      const at = LIT.uFrame.value
      mirror.update(gl, scene, camera.position, dome.state, dome.centre, dome.radius, t.fixed, t.toScene.makeRotationY(spin), cam => {
        collectLamps(cam.matrixWorldInverse, camera.position, t.fixed, spots.current)
        aim(cam)
        LIT.uFrame.value = -1 // one look, with nothing to average it over
      })
      LIT.uFrame.value = at
      collectLamps(camera.matrixWorldInverse, camera.position, t.fixed, spots.current)
    }
    aim(camera)

    // A jump of the eye makes a new picture: do not blend it with the last.
    const jumped = t.eye.distanceTo(last.current.at) > 20 + 400 * delta || last.current.mode !== game.view.mode
    last.current.at.copy(t.eye)
    last.current.mode = game.view.mode

    const s = style()
    renderer.scale = renderer.still ? 1 : settings.resolution === 'auto' ? governor.scale(delta) : settings.resolution
    renderer.fps = governor.fps
    pipeline.render(gl, scene, camera, {
      scale: renderer.scale, temporal: settings.antialiasing || renderer.still > 0, occlusion: quality().occlusion || renderer.still > 0,
      bloom: settings.bloom ? s.bloom : 0, filmic: settings.filmic ? 1 : 0, saturation: s.gradeSaturation, contrast: s.gradeContrast,
      lens: renderer.lens, exposure: Math.max(gl.toneMappingExposure, 1e-3), toFixed: t.fixed, average: renderer.still, cut: jumped,
    })
    if (renderer.still) renderer.still++
    if (renderer.onFrame) { renderer.onFrame(gl.domElement); renderer.onFrame = null }
  }, 1)
  return null
}
