import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'

import { toBodyFixed, type Body } from '../sim/body'
import { outerRadius, toLocal } from '../sim/observatory'
import { buildingsOn } from '../sim/world'
import { game, localPlayer } from './game'
import { LIT } from './render/lit'

/**
 * The prints of your boots. There is no wind to speak of here (10 Pa of
 * nitrogen), so they would last for ages; the last few hundred are kept for
 * this visit, scenery only.
 *
 * Each is a flat patch laid over the ground that multiplies what is under
 * it by how much more or less light the print's shape catches than level
 * ground does: its floor pressed 2 cm down with the tread's bars across it,
 * its walls, and the rim pushed up round it. Lit by the Sun alone; by lamp
 * light it is only a little darker, as packed soil is.
 */
const MAX = 400
const LENGTH = 0.36, WIDTH = 0.16, MARGIN = 1.5 // m; the patch is larger than the sole by MARGIN
const STRIDE = 0.8, APART = 0.13                // m between prints, and of each from the middle line

export default function Footprints({ body }: { body: Body }) {
  const mesh = useMemo(() => {
    const g = new THREE.PlaneGeometry(WIDTH * MARGIN, LENGTH * MARGIN).rotateX(-Math.PI / 2)
    const material = new THREE.ShaderMaterial({
      uniforms: { uSunDir: LIT.uSunDir, uSunColor: LIT.uSunColor },
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8,
      // What is drawn times what is there.
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.DstColorFactor, blendDst: THREE.ZeroFactor,
      blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      vertexShader: `
        varying vec2 vAt; varying vec3 vX; varying vec3 vY; varying vec3 vN; varying float vFar;
        void main() {
          vAt = position.xz;
          mat4 m = modelViewMatrix * instanceMatrix;
          vX = normalize( m[ 0 ].xyz ); vY = normalize( m[ 2 ].xyz ); vN = normalize( m[ 1 ].xyz );
          vec4 p = m * vec4( position, 1.0 );
          vFar = -p.z;
          gl_Position = projectionMatrix * p;
        }`,
      fragmentShader: `
        uniform vec3 uSunDir; uniform vec3 uSunColor;
        varying vec2 vAt; varying vec3 vX; varying vec3 vY; varying vec3 vN; varying float vFar;
        // Distance to the sole's outline, m: a capsule, narrower at the arch.
        float sole( vec2 p ) {
          float w = ${(WIDTH / 2).toFixed(3)} * ( 1.0 - 0.16 * exp( -pow( ( p.y - 0.03 ) / 0.05, 2.0 ) ) );
          p.y -= clamp( p.y, -${(LENGTH / 2 - WIDTH / 2).toFixed(3)}, ${(LENGTH / 2 - WIDTH / 2).toFixed(3)} );
          return length( p ) - w;
        }
        float height( vec2 p ) {
          float d = sole( p );
          float floor_ = -0.02 * ( 1.0 - smoothstep( -0.012, 0.004, d ) );
          float rim = 0.007 * exp( -pow( ( d - 0.012 ) / 0.012, 2.0 ) );
          float tread = 0.005 * ( 1.0 - smoothstep( -0.022, -0.014, d ) ) * smoothstep( -0.4, 0.4, sin( p.y * 230.0 ) );
          return floor_ + rim + tread;
        }
        void main() {
          float e = max( 0.0015, fwidth( vAt.y ) * 0.7 );
          float h = height( vAt ), dx = height( vAt + vec2( e, 0.0 ) ) - h, dy = height( vAt + vec2( 0.0, e ) ) - h;
          vec3 n = normalize( vN - ( vX * dx + vY * dy ) / e );
          float flat_ = max( dot( vN, uSunDir ), 0.05 );
          float sun = clamp( max( dot( n, uSunDir ), 0.0 ) / flat_, 0.08, 1.9 );
          float packed_ = 1.0 - 0.18 * ( 1.0 - smoothstep( -0.01, 0.006, sole( vAt ) ) );
          float k = mix( 1.0, sun, step( 0.01, uSunColor.r ) * smoothstep( 0.0, 0.06, dot( vN, uSunDir ) ) ) * packed_;
          // A print is a few pixels by 15 m and gone by 40.
          float fade = 1.0 - smoothstep( 15.0, 40.0, vFar );
          gl_FragColor = vec4( vec3( mix( 1.0, k, fade ) ), 1.0 );
        }`,
    })
    const m = new THREE.InstancedMesh(g, material, MAX)
    m.count = 0
    m.frustumCulled = false
    m.renderOrder = 1
    return m
  }, [])
  useEffect(() => () => { mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); mesh.dispose() }, [mesh])

  const s = useRef({ n: 0, side: 1, last: new THREE.Vector3(), origin: new THREE.Vector3(), prints: [] as THREE.Matrix4[] })
  useFrame(() => {
    const me = localPlayer(), st = s.current
    mesh.visible = game.view.mode === 'surface'
    if (!me?.grounded || !mesh.visible || game.indoors) return
    toBodyFixed(body, game.renderTime, game.renderPos, _p)
    const gone = _p.distanceTo(st.last)
    if (gone < STRIDE) return
    // A step at a time, however many this frame covered; further than a run could carry you, it was a jump.
    if (gone > 12 * STRIDE) { st.last.copy(_p); return }
    _way.copy(_p).sub(st.last).normalize()
    for (let left = gone; left >= STRIDE; left -= STRIDE) print(st.last.addScaledVector(_way, STRIDE))
  })

  function print(at: THREE.Vector3) {
    const st = s.current
    _p.copy(at)
    _n.copy(_p).normalize()
    const r = body.terrain.radiusAt(_n.x, _n.y, _n.z)
    if (Math.abs(_p.length() - r - 1) > 0.25) return // on a step, a boulder
    if (game.runner && buildingsOn(game.runner.world, body.id).some(b => { toLocal(b, _p, _l); return Math.hypot(_l.x, _l.z) < outerRadius(b) + 1 })) return
    _along.copy(_way).addScaledVector(_n, -_way.dot(_n)).normalize()
    _x.crossVectors(_n, _along)
    st.side = -st.side
    _p.addScaledVector(_x, APART * st.side)
    _n.copy(_p).normalize()
    body.terrain.surfacePoint(_n.x, _n.y, _n.z, _p)
    body.terrain.normalAt(_n, _n, 0.3)
    _along.addScaledVector(_n, -_along.dot(_n)).normalize()
    _x.crossVectors(_n, _along)
    // Placed relative to a point near you, so that the numbers stay small.
    if (st.prints.length === 0 || _p.distanceTo(st.origin) > 2000) { st.origin.copy(_p); mesh.position.copy(_p); st.prints = []; st.n = 0 }
    _p.sub(st.origin).addScaledVector(_n, 0.012)
    const m = new THREE.Matrix4().makeBasis(_x, _n, _along).setPosition(_p)
    st.prints[st.n % MAX] = m
    mesh.setMatrixAt(st.n % MAX, m)
    st.n++
    mesh.count = Math.min(st.n, MAX)
    mesh.instanceMatrix.needsUpdate = true
  }
  return <primitive object={mesh} />
}
const _way = new THREE.Vector3(), _p = new THREE.Vector3(), _along = new THREE.Vector3(), _n = new THREE.Vector3(), _x = new THREE.Vector3(), _l = new THREE.Vector3()
