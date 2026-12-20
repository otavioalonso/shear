import { useRef, useEffect, useMemo } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'

import { player } from '../World'
import { ASTEROID } from '../sim/asteroid.js'
import {
  PLAYER_PARAMS, createPlayerState, createStepper, advancePlayer, stepPlayer,
} from '../sim/player.js'
import { predictTrajectory } from '../sim/predict.js'
import { latLon, orbitalElements } from '../sim/orbit.js'

const mouseSensitivity = 0.002
const keyLookSpeed = 1.5

// Trajectory prediction: coast up to PREDICT_TIME seconds ahead; a ground hit
// within LANDING_HORIZON shows the landing ring, otherwise the orbit is drawn.
const PREDICT_TIME = 600
const PREDICT_DT = 0.05
const PREDICT_STRIDE = 3
const MAX_PATH_POINTS = Math.ceil(PREDICT_TIME / PREDICT_DT / PREDICT_STRIDE) + 2
const LANDING_HORIZON = 167
const MODE_SWITCH_DELAY = 0.5 // seconds the prediction must agree before the display switches

const KEY_MAP = {
  KeyW: 'forward', KeyS: 'backward', KeyA: 'left', KeyD: 'right', Space: 'up',
  ArrowUp: 'lookUp', ArrowDown: 'lookDown', ArrowLeft: 'lookLeft', ArrowRight: 'lookRight',
}

// Marker sizes were tuned for a planet of radius 200.
const markerScale = ASTEROID.radius / 200

function initialHeading(up) {
  const heading = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), up)
  if (heading.lengthSq() < 1e-6) heading.crossVectors(new THREE.Vector3(1, 0, 0), up)
  return heading.normalize()
}

function useJetpackAudio() {
  const audio = useRef(null)
  useEffect(() => {
    const ctx = new (window.AudioContext || window.webkitAudioContext)()
    const bufferSize = 4096
    const brownNode = ctx.createScriptProcessor(bufferSize, 1, 1)
    let lastOut = 0
    brownNode.onaudioprocess = (e) => {
      const output = e.outputBuffer.getChannelData(0)
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1
        lastOut = (lastOut + 0.02 * white) / 1.02
        output[i] = lastOut * 3.5
      }
    }
    const gainNode = ctx.createGain()
    gainNode.gain.value = 0
    brownNode.connect(gainNode)
    gainNode.connect(ctx.destination)
    audio.current = { ctx, gainNode, playing: false }
    return () => {
      brownNode.disconnect()
      gainNode.disconnect()
      ctx.close()
    }
  }, [])

  return (on) => {
    const a = audio.current
    if (!a || a.playing === on) return
    const { ctx, gainNode } = a
    gainNode.gain.cancelScheduledValues(ctx.currentTime)
    if (on) {
      if (ctx.state === 'suspended') ctx.resume()
      gainNode.gain.setValueAtTime(0.6, ctx.currentTime)
    } else {
      gainNode.gain.setTargetAtTime(0, ctx.currentTime, 0.15)
    }
    a.playing = on
  }
}

export default function Player({ hudRef }) {
  const { camera, gl } = useThree()
  const params = PLAYER_PARAMS

  const keys = useRef({})
  const yawDelta = useRef(0)
  const pitchDelta = useRef(0)
  const pitch = useRef(0)

  const stepper = useRef(null)
  const heading = useRef(null)
  if (stepper.current === null) {
    const spawnDir = new THREE.Vector3(player.position.x, player.position.y, player.position.z)
    stepper.current = createStepper(createPlayerState(ASTEROID, spawnDir, params))
    heading.current = initialHeading(stepper.current.state.pos.clone().normalize())
  }

  const setJetpackSound = useJetpackAudio()

  // Prediction display state
  const landingMarkerRef = useRef()
  const orbitTriangleRef = useRef()
  const smoothedLandingPos = useRef(new THREE.Vector3())
  const hasSmoothedPos = useRef(false)
  const inOrbitMode = useRef(false)
  const pendingMode = useRef(false)
  const modeStableTime = useRef(0)
  const pathBuffer = useMemo(() => new Float32Array(MAX_PATH_POINTS * 3), [])

  const orbitTriangleGeo = useMemo(() => {
    const s = markerScale
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
      0, 0, 4 * s,
      -2 * s, 0, -2 * s,
      2 * s, 0, -2 * s,
    ]), 3))
    return geo
  }, [])

  const orbitLineObject = useMemo(() => {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_PATH_POINTS * 3), 3))
    geo.setDrawRange(0, 0)
    const mat = new THREE.LineBasicMaterial({ color: 0x00ffff, transparent: true, opacity: 0.5, depthTest: false })
    const line = new THREE.Line(geo, mat)
    line.frustumCulled = false
    line.visible = false
    return line
  }, [])

  useEffect(() => () => {
    orbitLineObject.geometry.dispose()
    orbitLineObject.material.dispose()
    orbitTriangleGeo.dispose()
  }, [orbitLineObject, orbitTriangleGeo])

  // Input
  useEffect(() => {
    const dom = gl.domElement
    const onKey = (e) => {
      const action = KEY_MAP[e.code]
      if (action) keys.current[action] = e.type === 'keydown'
    }
    const onBlur = () => { keys.current = {} }
    const onMouseMove = (e) => {
      if (document.pointerLockElement !== dom) return
      yawDelta.current -= (e.movementX || 0) * mouseSensitivity
      pitchDelta.current -= (e.movementY || 0) * mouseSensitivity
    }
    const onPointerDown = () => dom.requestPointerLock()
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKey)
    window.addEventListener('blur', onBlur)
    window.addEventListener('mousemove', onMouseMove)
    dom.addEventListener('pointerdown', onPointerDown)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKey)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('mousemove', onMouseMove)
      dom.removeEventListener('pointerdown', onPointerDown)
    }
  }, [gl.domElement])

  // Scratch vectors reused every frame
  const tmp = useMemo(() => ({
    renderPos: new THREE.Vector3(),
    up: new THREE.Vector3(),
    lookDir: new THREE.Vector3(),
    target: new THREE.Vector3(),
    quat: new THREE.Quaternion(),
    tangentialVel: new THREE.Vector3(),
    v: new THREE.Vector3(),
    zAxis: new THREE.Vector3(0, 0, 1),
    basis: new THREE.Matrix4(),
    right: new THREE.Vector3(),
    surfNormal: new THREE.Vector3(),
    ahead: new THREE.Vector3(),
    triForward: new THREE.Vector3(),
  }), [])

  const input = useMemo(() => ({ forward: 0, right: 0, jet: false, heading: null }), [])

  useFrame((_, delta) => {
    const k = keys.current
    const s = stepper.current
    const t = tmp

    // --- Look: yaw turns the heading about local up, pitch tilts the camera ---
    t.up.copy(s.state.pos).normalize()
    const h = heading.current
    h.addScaledVector(t.up, -h.dot(t.up))
    if (h.lengthSq() < 1e-6) h.copy(initialHeading(t.up))
    h.normalize()

    let yaw = yawDelta.current
    yawDelta.current = 0
    if (k.lookLeft) yaw += keyLookSpeed * delta
    if (k.lookRight) yaw -= keyLookSpeed * delta
    if (yaw !== 0) h.applyQuaternion(t.quat.setFromAxisAngle(t.up, yaw)).normalize()

    let pitchAmount = pitchDelta.current
    pitchDelta.current = 0
    if (k.lookUp) pitchAmount += keyLookSpeed * delta
    if (k.lookDown) pitchAmount -= keyLookSpeed * delta
    pitch.current = THREE.MathUtils.clamp(pitch.current + pitchAmount, -Math.PI / 2 + 0.01, Math.PI / 2 - 0.01)

    // --- Physics at a fixed step, independent of frame rate ---
    input.forward = (k.forward ? 1 : 0) - (k.backward ? 1 : 0)
    input.right = (k.right ? 1 : 0) - (k.left ? 1 : 0)
    input.jet = !!k.up
    input.heading = h
    const alpha = advancePlayer(s, delta, (state) => stepPlayer(state, input, ASTEROID, undefined, params))
    setJetpackSound(input.jet)

    const state = s.state
    t.renderPos.lerpVectors(s.prev.pos, state.pos, alpha)
    t.up.copy(t.renderPos).normalize()
    player.position.x = t.renderPos.x
    player.position.y = t.renderPos.y
    player.position.z = t.renderPos.z

    // --- Camera ---
    camera.position.copy(t.renderPos).addScaledVector(t.up, params.eyeOffset)
    t.lookDir.copy(h).multiplyScalar(Math.cos(pitch.current)).addScaledVector(t.up, Math.sin(pitch.current))
    camera.up.copy(t.up)
    camera.lookAt(t.target.copy(camera.position).add(t.lookDir))

    // --- Trajectory prediction ---
    if (!state.grounded) {
      const pred = predictTrajectory(state.pos, state.vel, ASTEROID, {
        contactRadius: params.radius,
        dt: PREDICT_DT,
        maxTime: PREDICT_TIME,
        out: pathBuffer,
        stride: PREDICT_STRIDE,
        detectClosure: true,
      })
      const landingPoint = pred.landing && pred.landingTime <= LANDING_HORIZON ? pred.landing : null

      const wantsOrbit = !landingPoint
      if (wantsOrbit !== pendingMode.current) {
        pendingMode.current = wantsOrbit
        modeStableTime.current = 0
      } else {
        modeStableTime.current += delta
      }
      if (modeStableTime.current >= MODE_SWITCH_DELAY) inOrbitMode.current = pendingMode.current

      if (!inOrbitMode.current) {
        if (landingPoint && landingMarkerRef.current) {
          t.surfNormal.copy(landingPoint).normalize()
          const targetPos = landingPoint.addScaledVector(t.surfNormal, 0.3 * markerScale)
          if (!hasSmoothedPos.current) {
            smoothedLandingPos.current.copy(targetPos)
            hasSmoothedPos.current = true
          } else {
            smoothedLandingPos.current.lerp(targetPos, 1 - Math.pow(0.05, delta))
          }
          landingMarkerRef.current.position.copy(smoothedLandingPos.current)
          landingMarkerRef.current.quaternion.setFromUnitVectors(
            t.zAxis, t.surfNormal.copy(smoothedLandingPos.current).normalize())
          landingMarkerRef.current.visible = true
        }
        if (orbitTriangleRef.current) orbitTriangleRef.current.visible = false
        orbitLineObject.visible = false
      } else {
        if (landingMarkerRef.current) landingMarkerRef.current.visible = false
        hasSmoothedPos.current = false

        t.v.copy(state.vel)
        t.tangentialVel.copy(t.v).addScaledVector(t.up, -t.v.dot(t.up))
        const tangentialSpeed = t.tangentialVel.length()
        const tri = orbitTriangleRef.current

        if (tangentialSpeed > 0.1 && tri) {
          // Arrow on the ground 30° ahead along the orbit
          const dir = t.tangentialVel.clone().normalize()
          const angle = Math.PI / 6
          t.ahead.copy(t.up).multiplyScalar(Math.cos(angle)).addScaledVector(dir, Math.sin(angle))
          const surfacePoint = ASTEROID.terrain.surfacePoint(t.ahead.x, t.ahead.y, t.ahead.z)
          t.surfNormal.copy(surfacePoint).normalize()
          t.triForward.copy(dir).addScaledVector(t.surfNormal, -dir.dot(t.surfNormal)).normalize()
          t.right.crossVectors(t.surfNormal, t.triForward).normalize()
          t.basis.makeBasis(t.right, t.surfNormal, t.triForward)
          tri.position.copy(surfacePoint).addScaledVector(t.surfNormal, markerScale)
          tri.quaternion.setFromRotationMatrix(t.basis)
          tri.visible = true

          // Orbit path, rotated 90° about the tangential velocity so it is seen from the side
          t.quat.setFromAxisAngle(dir, Math.PI / 2)
          const dst = orbitLineObject.geometry.attributes.position
          for (let i = 0; i < pred.count; i++) {
            t.v.fromArray(pathBuffer, i * 3).applyQuaternion(t.quat).toArray(dst.array, i * 3)
          }
          dst.needsUpdate = true
          orbitLineObject.geometry.setDrawRange(0, pred.count)
          orbitLineObject.visible = true
        } else {
          if (tri) tri.visible = false
          orbitLineObject.visible = false
        }
      }
    } else {
      if (landingMarkerRef.current) landingMarkerRef.current.visible = false
      if (orbitTriangleRef.current) orbitTriangleRef.current.visible = false
      orbitLineObject.visible = false
      hasSmoothedPos.current = false
      inOrbitMode.current = false
      pendingMode.current = false
      modeStableTime.current = 0
    }

    // --- HUD ---
    if (hudRef?.current) {
      const { lat, lon } = latLon(t.renderPos)
      const stats = { lat, lon, isGrounded: state.grounded, speed: state.vel.length() }
      if (!state.grounded) {
        const surfaceR = ASTEROID.terrain.radiusAt(state.pos.x, state.pos.y, state.pos.z)
        Object.assign(stats, orbitalElements(state.pos, state.vel, ASTEROID), {
          alt: state.pos.length() - surfaceR - params.radius,
        })
      }
      hudRef.current.update(stats)
    }
  })

  return (
    <>
      <mesh ref={landingMarkerRef} visible={false} frustumCulled={false}>
        <ringGeometry args={[1.5 * markerScale, 2.5 * markerScale, 32]} />
        <meshBasicMaterial color={0xff4444} transparent opacity={0.45} depthTest={false} side={THREE.DoubleSide} />
      </mesh>
      <mesh ref={orbitTriangleRef} geometry={orbitTriangleGeo} visible={false} frustumCulled={false}>
        <meshBasicMaterial color={0xff4444} transparent opacity={0.85} depthTest={false} side={THREE.DoubleSide} />
      </mesh>
      <primitive object={orbitLineObject} />
    </>
  )
}
