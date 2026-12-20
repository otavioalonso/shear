import { useRef, useEffect, useMemo, type RefObject } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'

import { PLAYER_PARAMS, defaultHeading, type PlayerInput } from '../sim/player'
import { findImpact } from '../sim/predict'
import { latLon, orbitalElements } from '../sim/orbit'
import { advance, displayPos, type Runner } from '../sim/runner'
import { bodyOf } from '../sim/world'
import { load, store, type Vec3 } from '../sim/vec'
import { game } from './game'
import { saveWorld } from './save'
import type { HudHandle, HudStats } from './HUD'

const mouseSensitivity = 0.002
const keyLookSpeed = 1.5
const PREDICT_HORIZON = 3600 // s; impacts further ahead are not searched for
const AUTOSAVE_INTERVAL = 10_000 // ms

const KEY_MAP: Record<string, string> = {
  KeyW: 'forward', KeyS: 'backward', KeyA: 'left', KeyD: 'right', Space: 'up',
  ArrowUp: 'lookUp', ArrowDown: 'lookDown', ArrowLeft: 'lookLeft', ArrowRight: 'lookRight',
}

function useJetpackAudio() {
  const audio = useRef<{ ctx: AudioContext, gainNode: GainNode, playing: boolean } | null>(null)
  useEffect(() => {
    const ctx = new AudioContext()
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

  return (on: boolean) => {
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

/**
 * The local player's client: reads keyboard and mouse into a PlayerInput,
 * advances the world at its fixed tick, drives the first-person camera,
 * predicts the end of the current coast and updates the HUD.
 *
 * The look direction (heading and pitch) belongs to the client; the heading
 * is sent with every input, the pitch never leaves the client.
 */
export default function Player({ runner, hudRef }: { runner: Runner, hudRef: RefObject<HudHandle | null> }) {
  const { camera, gl } = useThree()
  const params = PLAYER_PARAMS
  const localId = game.localId

  const keys = useRef<Record<string, boolean>>({})
  const yawDelta = useRef(0)
  const pitchDelta = useRef(0)
  const pitch = useRef(0)
  const heading = useRef<THREE.Vector3 | null>(null)
  if (heading.current === null) {
    heading.current = load(runner.world.players[localId].heading)
  }

  const setJetpackSound = useJetpackAudio()

  // Input
  useEffect(() => {
    const dom = gl.domElement
    const onKey = (e: KeyboardEvent) => {
      const action = KEY_MAP[e.code]
      if (action) keys.current[action] = e.type === 'keydown'
    }
    const onBlur = () => { keys.current = {} }
    const onMouseMove = (e: MouseEvent) => {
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

  // Autosave, and save when the page is hidden or closed.
  useEffect(() => {
    const save = () => saveWorld(runner.world)
    const timer = window.setInterval(save, AUTOSAVE_INTERVAL)
    const onHide = () => { if (document.visibilityState === 'hidden') save() }
    window.addEventListener('pagehide', save)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('pagehide', save)
      document.removeEventListener('visibilitychange', onHide)
    }
  }, [runner])

  const tmp = useMemo(() => ({
    up: new THREE.Vector3(),
    lookDir: new THREE.Vector3(),
    target: new THREE.Vector3(),
    quat: new THREE.Quaternion(),
    pos: new THREE.Vector3(),
    vel: new THREE.Vector3(),
    display: [0, 0, 0] as Vec3,
  }), [])

  const input = useMemo<PlayerInput>(() => ({ forward: 0, right: 0, jet: false, heading: [0, 0, 0] }), [])

  useFrame((_, delta) => {
    const k = keys.current
    const t = tmp
    const surfaceView = game.view.mode === 'surface'
    const me = runner.world.players[localId]
    const body = bodyOf(runner.world, me.bodyId)

    // --- Look: yaw turns the heading about local up, pitch tilts the camera ---
    load(me.pos, t.up).normalize()
    const h = heading.current!
    h.addScaledVector(t.up, -h.dot(t.up))
    if (h.lengthSq() < 1e-6) defaultHeading(t.up, h)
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

    // --- Advance the world at its fixed tick ---
    input.forward = (k.forward ? 1 : 0) - (k.backward ? 1 : 0)
    input.right = (k.right ? 1 : 0) - (k.left ? 1 : 0)
    input.jet = !!k.up
    store(h, input.heading)
    const alpha = advance(runner, delta, () => ({ [localId]: input }))
    setJetpackSound(input.jet)

    const renderPos = load(displayPos(runner, localId, alpha, t.display), game.renderPos)
    t.up.copy(renderPos).normalize()

    // --- First-person camera ---
    if (surfaceView) {
      camera.position.copy(renderPos).addScaledVector(t.up, params.eyeOffset)
      t.lookDir.copy(h).multiplyScalar(Math.cos(pitch.current)).addScaledVector(t.up, Math.sin(pitch.current))
      camera.up.copy(t.up)
      camera.lookAt(t.target.copy(camera.position).add(t.lookDir))
    }

    // --- Where does the current coast end? ---
    load(me.pos, t.pos)
    load(me.vel, t.vel)
    game.prediction = me.grounded ? null : findImpact(t.pos, t.vel, body, {
      contactRadius: params.radius,
      maxTime: PREDICT_HORIZON,
    })

    // --- HUD ---
    if (hudRef.current) {
      const { lat, lon } = latLon(renderPos)
      const stats: HudStats = { lat, lon, speed: t.vel.length(), isGrounded: me.grounded }
      if (!me.grounded) {
        const impact = game.prediction?.reason === 'impact' ? game.prediction.time : null
        Object.assign(stats, orbitalElements(t.pos, t.vel, body), {
          alt: t.pos.length() - body.terrain.radiusAt(t.pos.x, t.pos.y, t.pos.z) - params.radius,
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
