import { useRef, useEffect, useMemo } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'

import { player } from '../World'
import { ASTEROID } from '../sim/asteroid.js'
import {
  PLAYER_PARAMS, createPlayerState, createStepper, advancePlayer, stepPlayer,
} from '../sim/player.js'
import { findImpact } from '../sim/predict.js'
import { latLon, orbitalElements } from '../sim/orbit.js'
import { game } from './game.js'

const mouseSensitivity = 0.002
const keyLookSpeed = 1.5

const KEY_MAP = {
  KeyW: 'forward', KeyS: 'backward', KeyA: 'left', KeyD: 'right', Space: 'up',
  ArrowUp: 'lookUp', ArrowDown: 'lookDown', ArrowLeft: 'lookLeft', ArrowRight: 'lookRight',
}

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

const PREDICT_HORIZON = 3600 // s; impacts further ahead are not searched for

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
  game.stepper = stepper.current

  const setJetpackSound = useJetpackAudio()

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
    const onPointerDown = () => {
      if (game.view.mode === 'surface') dom.requestPointerLock()
    }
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

  const tmp = useMemo(() => ({
    up: new THREE.Vector3(),
    lookDir: new THREE.Vector3(),
    target: new THREE.Vector3(),
    quat: new THREE.Quaternion(),
  }), [])

  const input = useMemo(() => ({ forward: 0, right: 0, jet: false, heading: null }), [])

  useFrame((_, delta) => {
    const k = keys.current
    const s = stepper.current
    const t = tmp
    const surfaceView = game.view.mode === 'surface'

    // --- Look: yaw turns the heading about local up, pitch tilts the camera ---
    t.up.copy(s.state.pos).normalize()
    const h = heading.current
    h.addScaledVector(t.up, -h.dot(t.up))
    if (h.lengthSq() < 1e-6) h.copy(initialHeading(t.up))
    h.normalize()

    let yaw = yawDelta.current
    yawDelta.current = 0
    let pitchAmount = pitchDelta.current
    pitchDelta.current = 0
    if (surfaceView) {
      if (k.lookLeft) yaw += keyLookSpeed * delta
      if (k.lookRight) yaw -= keyLookSpeed * delta
      if (k.lookUp) pitchAmount += keyLookSpeed * delta
      if (k.lookDown) pitchAmount -= keyLookSpeed * delta
    }
    if (yaw !== 0) h.applyQuaternion(t.quat.setFromAxisAngle(t.up, yaw)).normalize()
    pitch.current = THREE.MathUtils.clamp(pitch.current + pitchAmount, -Math.PI / 2 + 0.01, Math.PI / 2 - 0.01)

    // --- Physics at a fixed step, independent of frame rate ---
    input.forward = (k.forward ? 1 : 0) - (k.backward ? 1 : 0)
    input.right = (k.right ? 1 : 0) - (k.left ? 1 : 0)
    input.jet = !!k.up
    input.heading = h
    const alpha = advancePlayer(s, delta, (state) => stepPlayer(state, input, ASTEROID, undefined, params))
    setJetpackSound(input.jet)

    const state = s.state
    const renderPos = game.renderPos.lerpVectors(s.prev.pos, state.pos, alpha)
    t.up.copy(renderPos).normalize()
    player.position.x = renderPos.x
    player.position.y = renderPos.y
    player.position.z = renderPos.z

    // --- First-person camera ---
    if (surfaceView) {
      camera.position.copy(renderPos).addScaledVector(t.up, params.eyeOffset)
      t.lookDir.copy(h).multiplyScalar(Math.cos(pitch.current)).addScaledVector(t.up, Math.sin(pitch.current))
      camera.up.copy(t.up)
      camera.lookAt(t.target.copy(camera.position).add(t.lookDir))
    }

    // --- Where does the current coast end? ---
    game.prediction = state.grounded ? null : findImpact(state.pos, state.vel, ASTEROID, {
      contactRadius: params.radius,
      maxTime: PREDICT_HORIZON,
    })

    // --- HUD ---
    if (hudRef?.current) {
      const { lat, lon } = latLon(renderPos)
      const stats = {
        lat, lon, speed: state.vel.length(), isGrounded: state.grounded, mode: game.view.mode,
      }
      if (!state.grounded) {
        const surfaceR = ASTEROID.terrain.radiusAt(state.pos.x, state.pos.y, state.pos.z)
        const impact = game.prediction?.reason === 'impact' ? game.prediction.time : null
        Object.assign(stats, orbitalElements(state.pos, state.vel, ASTEROID), {
          alt: state.pos.length() - surfaceR - params.radius,
          impact,
        })
        // A period only means something if the orbit completes.
        if (impact != null) stats.period = null
      }
      hudRef.current.update(stats)
    }
  })

  return null
}
