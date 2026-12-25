import { useMemo, useRef, type RefObject } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'

import type { Pointing } from '../sim/mount'
import { MOUNT, type Building } from '../sim/observatory'
import { Bars } from './Bars'
import { MAT } from './buildingMaterials'
import { barMatrix } from './shapes'

/**
 * A 4-metre telescope of the kind built around 1970 (the Mayall and the
 * Blanco): an f/2.7 primary mirror in its cell at the bottom of an open
 * tube, a cage at the prime focus 10.7 m above it, large enough to have
 * held an observer, and a horseshoe equatorial mount.
 *
 * It moves as the real ones do. The yoke turns about the polar axis, the
 * great horseshoe riding on its bearing and open at the top so the tube
 * can swing through it to the pole; the tube turns in the yoke in
 * declination. Following a star takes only the first, at one turn a day.
 *
 * The moving parts are not solid to players: the tube's lowest point, the
 * mirror cell, passes 2.3 m above the floor, over the heads of anyone
 * standing there. Flying into the tube with the jetpack goes through it.
 */
const FOCAL = 10.7             // m: 4 m × f/2.7
const MIRROR_Z = -3.65         // m along the tube from the declination axis
const HALF = 2.55              // half width of the tube's centre section, m

export default function BigTelescope({ mount, pointing, dusty }: {
  mount: NonNullable<Building['mount']>, pointing: RefObject<Pointing | null>, dusty: boolean,
}) {
  // The polar frame: z to the pole, y as near up as can be, x = y × z.
  const frame = useMemo(() => {
    const z = new THREE.Vector3(...mount.pole)
    const y = new THREE.Vector3(0, 1, 0).addScaledVector(z, -z.y)
    if (y.lengthSq() < 1e-6) y.set(0, 0, 1)
    y.normalize()
    return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(y.clone().cross(z), y, z))
  }, [mount])

  const yoke = useRef<THREE.Group>(null)
  const tube = useRef<THREE.Group>(null)
  const angles = useRef<{ hour: number, dec: number } | null>(null)
  useFrame((_, delta) => {
    if (!pointing.current || !yoke.current || !tube.current) return
    const d = new THREE.Vector3(...pointing.current.dir).applyQuaternion(frame.clone().invert())
    // The yoke's turn that puts the tube's plane through d, and the tube's angle from the pole. Past six
    // hours from the meridian, the tube reaches it the other way, beyond the pole, and the yoke stays upright.
    let hour = Math.atan2(-d.x, d.y), dec = Math.acos(Math.max(-1, Math.min(1, d.z)))
    if (Math.abs(hour) > Math.PI / 2) { hour -= Math.sign(hour) * Math.PI; dec = -dec }
    const a = (angles.current ??= { hour, dec })
    // Follow exactly, but ease through that change of sides rather than jump (about a second).
    const k = Math.min(1, delta * 3)
    a.hour += Math.abs(hour - a.hour) < 0.02 ? hour - a.hour : (hour - a.hour) * k
    a.dec += Math.abs(dec - a.dec) < 0.02 ? dec - a.dec : (dec - a.dec) * k
    yoke.current.rotation.z = a.hour
    tube.current.rotation.x = -a.dec
  })

  const horseshoe = useMemo(() => {
    const R = MOUNT.bearing, r = 2.95, gap = 0.72, top = Math.PI / 2
    const s = new THREE.Shape()
    s.absarc(0, 0, R, top + gap, top - gap + 2 * Math.PI, false)
    s.absarc(0, 0, r, top - gap + 2 * Math.PI, top + gap, true)
    s.closePath()
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.9, bevelEnabled: true, bevelSize: 0.08, bevelThickness: 0.08, bevelSegments: 2, curveSegments: 72 })
    return g.translate(0, 0, MOUNT.horseshoe - 0.45)
  }, [])

  const mirror = useMemo(() => {
    // A paraboloid, z = r² / 4f, with its central hole.
    const pts = Array.from({ length: 13 }, (_, i) => 0.35 + (1.65 * i) / 12).map(r => new THREE.Vector2(r, (r * r) / (4 * FOCAL)))
    return new THREE.LatheGeometry(pts, 72).rotateX(Math.PI / 2)
  }, [])

  const { truss, vanes } = useMemo(() => {
    const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
    const corners = [[1, 1], [1, -1], [-1, -1], [-1, 1]]
    const truss: THREE.Matrix4[] = []
    // Serrurier trusses: triangles from the centre section to each end, stiff enough that both
    // ends sag alike and the mirror stays looking straight at the focus.
    for (const [z0, z1, r] of [[1.1, 7.5, 2.45], [-1.1, -3.6, 2.3]]) {
      for (let i = 0; i < 4; i++) {
        const [a, b] = [corners[i], corners[(i + 1) % 4]]
        const apex = V(((a[0] + b[0]) / 2) * r, ((a[1] + b[1]) / 2) * r, z1)
        for (const c of [a, b]) truss.push(barMatrix(V(c[0] * (HALF - 0.2), c[1] * (HALF - 0.2), z0), apex, z1 > 0 ? 0.12 : 0.16))
      }
    }
    const vanes = [0, 1, 2, 3].flatMap(i => {
      const a = (i * Math.PI) / 2 + Math.PI / 4
      return [6.6, 7.9].map(z => barMatrix(V(0.8 * Math.cos(a), 0.8 * Math.sin(a), z), V(2.5 * Math.cos(a), 2.5 * Math.sin(a), 7.7), 0.035))
    })
    return { truss, vanes }
  }, [])

  const mirrorMaterial = useMemo(() => new THREE.MeshStandardMaterial({ color: '#c2c6c9', metalness: 0.55, roughness: 0.38 }), [])
  // Boxes: [size, centre].
  const beam = (key: string, size: [number, number, number], at: [number, number, number], material: THREE.Material) => (
    <mesh key={key} position={at} material={material} castShadow receiveShadow><boxGeometry args={size} /></mesh>
  )
  const south = MOUNT.south
  return (
    <group position={mount.pivot} quaternion={frame}>
      {/* The pads the horseshoe rides on, on the pedestal: they do not turn. */}
      {[-0.42, 0.42].map(a => (
        <mesh key={a} position={[(MOUNT.bearing + 0.38) * Math.sin(a), -(MOUNT.bearing + 0.38) * Math.cos(a), MOUNT.horseshoe]}
          rotation={[0, 0, a]} material={MAT.dark} castShadow>
          <boxGeometry args={[1.1, 0.6, 1.2]} />
        </mesh>
      ))}
      <group ref={yoke}>
        <mesh geometry={horseshoe} material={MAT.mount} castShadow receiveShadow />
        {[-1, 1].map(s => beam(`arm${s}`, [0.85, 1.4, 8.5], [s * 3.65, 0, -1.1], MAT.mount))}
        {beam('cross', [8.15, 1.5, 0.8], [0, 0, -south + 0.62], MAT.mount)}
        <mesh position={[0, 0, -south - 0.1]} rotation={[Math.PI / 2, 0, 0]} material={MAT.steel} castShadow>
          <cylinderGeometry args={[0.55, 0.7, 0.9, 28]} />
        </mesh>
        {/* Declination bearings. */}
        {[-1, 1].map(s => (
          <mesh key={s} position={[s * 3.65, 0, 0]} rotation={[0, 0, Math.PI / 2]} material={MAT.steel} castShadow>
            <cylinderGeometry args={[1, 1, 1.15, 32]} />
          </mesh>
        ))}
        <group ref={tube}>
          {beam('ct', [2 * HALF, 0.35, 2.2], [0, HALF - 0.17, 0], MAT.tube)}
          {beam('cb', [2 * HALF, 0.35, 2.2], [0, -HALF + 0.17, 0], MAT.tube)}
          {beam('cl', [0.35, 2 * HALF, 2.2], [-HALF + 0.17, 0, 0], MAT.tube)}
          {beam('cr', [0.35, 2 * HALF, 2.2], [HALF - 0.17, 0, 0], MAT.tube)}
          <mesh rotation={[0, 0, Math.PI / 2]} material={MAT.steel}><cylinderGeometry args={[0.5, 0.5, 2 * HALF + 1.2, 24, 1, true]} /></mesh>
          <Bars matrices={truss} material={MAT.tube} />
          {/* The mirror in its cell. */}
          <mesh position={[0, 0, MIRROR_Z - 0.55]} rotation={[Math.PI / 2, 0, 0]} material={MAT.mount} castShadow receiveShadow>
            <cylinderGeometry args={[2.42, 2.25, 0.95, 48]} />
          </mesh>
          <mesh position={[0, 0, MIRROR_Z]} rotation={[Math.PI / 2, 0, 0]} material={MAT.dark}>
            <cylinderGeometry args={[2.42, 2.42, 0.3, 48, 1, true]} />
          </mesh>
          <mesh geometry={mirror} position={[0, 0, MIRROR_Z - 0.05]} material={mirrorMaterial} receiveShadow />
          {/* The top ring, the prime-focus cage on its vanes. */}
          <mesh position={[0, 0, 7.75]} rotation={[Math.PI / 2, 0, 0]} material={MAT.tube} castShadow>
            <cylinderGeometry args={[2.6, 2.6, 0.6, 48, 1, true]} />
          </mesh>
          <mesh position={[0, 0, 7.75]}><torusGeometry args={[2.55, 0.12, 10, 60]} /><primitive object={MAT.tube} attach="material" /></mesh>
          <Bars matrices={vanes} material={MAT.dark} />
          <mesh position={[0, 0, MIRROR_Z + FOCAL + 0.15]} rotation={[Math.PI / 2, 0, 0]} material={MAT.cage} castShadow>
            <cylinderGeometry args={[0.82, 0.82, 2.1, 36]} />
          </mesh>
          <mesh position={[0, 0, MIRROR_Z + FOCAL - 0.92]}><circleGeometry args={[0.6, 32]} /><primitive object={MAT.dark} attach="material" /></mesh>
          {/* The finder camera on the side of the tube: the one that still works. */}
          <group position={[1.2, HALF + 0.42, 0.4]}>
            {beam('foot', [0.3, 0.5, 0.5], [0, -0.22, 0], MAT.steel)}
            <mesh rotation={[Math.PI / 2, 0, 0]} castShadow>
              <cylinderGeometry args={[0.17, 0.17, 0.9, 20]} />
              <meshStandardMaterial color={dusty ? '#a8907c' : '#2a2d33'} roughness={dusty ? 0.95 : 0.45} />
            </mesh>
            <mesh position={[0, 0, 0.456]}>
              <circleGeometry args={[0.14, 24]} />
              <meshStandardMaterial color={dusty ? '#9c8574' : '#0c1a2a'} metalness={dusty ? 0 : 0.8} roughness={dusty ? 1 : 0.08} />
            </mesh>
          </group>
        </group>
      </group>
    </group>
  )
}
