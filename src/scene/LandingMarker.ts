import * as THREE from 'three'
import { ground, toBodyFixed, toInertial, type Body } from '../sim/body'

/** s: the arc round the mark is whole this long before touchdown and gone at it. */
const COUNTDOWN = 10
/** A hop shorter than this shows no mark, s. */
const HOP = 1
/** Radius of the mark: m near by, and never smaller than this share of its distance, so that it can be seen from up high. */
const RADIUS = 1.1, LEAST = 0.05
/** How fast the mark follows the prediction, 1/s. */
const FOLLOW = 12

/**
 * Where you will come down: a thin ring that lies on the slope there, with
 * an arc inside it that runs out as you fall.
 *
 * The place is kept and smoothed in the body-fixed frame. In the inertial
 * one the ground turns by at some 200 m/s, and a mark closing on it by a
 * share of the distance each frame would trail it by tens of metres.
 */
export class LandingMarker {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  private at = new THREE.Vector3()
  private shown = 0
  private live = false
  private n = new THREE.Vector3()

  constructor() {
    const material = new THREE.ShaderMaterial({
      transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uGain: { value: 1 }, uLeft: { value: 1 } },
      vertexShader: 'varying vec2 vAt;\nvoid main() { vAt = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
      fragmentShader: /* glsl */ `
        uniform float uGain, uLeft;
        varying vec2 vAt;
        void main() {
          float r = length( vAt ), px = max( fwidth( r ), 1e-4 );
          // A line of half width w about r0, no thinner than a pixel.
          #define LINE( x, w ) ( 1.0 - smoothstep( max( w, 0.5 * px ), max( w, 0.5 * px ) + px, abs( x ) ) )
          float ring = LINE( r - 0.8, 0.012 );
          vec2 a = abs( vAt );
          float ticks = LINE( min( a.x, a.y ), 0.012 ) * smoothstep( 0.84 - px, 0.84, r ) * ( 1.0 - smoothstep( 0.98, 0.98 + px, r ) );
          float dot_ = 1.0 - smoothstep( 0.04, 0.04 + px, r );
          // The arc, clockwise from the top.
          float turn = fract( atan( vAt.x, vAt.y ) / 6.2831853 );
          float arc = LINE( r - 0.66, 0.03 ) * step( turn, uLeft );
          // From far off only the ring: the rest would run together.
          float near = 1.0 - smoothstep( 0.03, 0.07, px );
          float glow = 0.12 * exp( -pow( ( r - 0.8 ) / 0.1, 2.0 ) );
          float alpha = clamp( max( ring, near * max( ticks, max( dot_, 0.75 * arc ) ) ) + glow, 0.0, 1.0 );
          gl_FragColor = vec4( vec3( 1.0, 0.45, 0.11 ) * uGain, 0.85 * alpha );
        }`,
    })
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material)
    this.mesh.frustumCulled = false
    this.mesh.visible = false
    this.mesh.renderOrder = 10
  }

  hide() { this.mesh.visible = false; this.live = false; this.shown = 0 }

  /** Show the place `landing` (body-fixed), `time` s from touchdown, at world time t. `least`: size as a share of distance. */
  update(body: Body, t: number, delta: number, landing: THREE.Vector3, time: number, eye: THREE.Vector3, exposure: number, least = LEAST) {
    const { mesh, n } = this
    if (!this.live) {
      if (time < HOP) return
      this.live = true
      this.at.copy(landing)
    }
    this.at.lerp(landing, 1 - Math.exp(-FOLLOW * delta))
    this.shown = Math.min(1, this.shown + 3 * delta)
    toInertial(body, t, this.at, mesh.position)
    ground.normalAt(body, t, mesh.position, n)
    mesh.quaternion.setFromUnitVectors(Z, n)
    mesh.position.addScaledVector(n, 0.05)
    mesh.scale.setScalar(Math.max(RADIUS, least * mesh.position.distanceTo(eye)))
    // Its brightness is the screen's, not the scene's: take the eye's exposure back out.
    mesh.material.uniforms.uGain.value = (1.2 * this.shown) / Math.max(exposure, 1e-3)
    mesh.material.uniforms.uLeft.value = Math.min(1, time / COUNTDOWN)
    mesh.visible = true
  }

  /** Where it is, body-fixed. */
  place(body: Body, t: number, target = new THREE.Vector3()): THREE.Vector3 { return toBodyFixed(body, t, this.mesh.position, target) }

  dispose() { this.mesh.geometry.dispose(); this.mesh.material.dispose() }
}
const Z = new THREE.Vector3(0, 0, 1)
