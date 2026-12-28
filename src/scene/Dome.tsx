import { useEffect, useMemo, useRef, type RefObject } from 'react'
import { useFrame } from '@react-three/fiber'
import type * as THREE from 'three'

import type { Pointing } from '../sim/mount'
import { OBSERVATORY, type Dome as DomeData } from '../sim/observatory'
import { MAT } from './buildingMaterials'
import { MOVING } from './equatorial'
import { domeGeometry, patchGeometry, ringGeometry, slitEnd } from './shapes'

/** Where the ribs run inside, either side of the slit's middle, in radii of the dome. */
const RIBS = [6, 8.8, 11.4, 13.6, 15.2].map(x => x / OBSERVATORY.inner)

/**
 * The dome: a white hemisphere of plates, two arched girders along the
 * slit, the shutters run back over the top, ribs inside. It turns so the
 * slit faces where the telescope points (sim/mount.ts), as solid to fly
 * into as it looks, and as open.
 */
export default function Dome({ dome, pointing }: { dome: DomeData, pointing: RefObject<Pointing | null> }) {
  const turning = useRef<THREE.Group>(null)
  useFrame(() => {
    if (turning.current && pointing.current) turning.current.rotation.y = pointing.current.slit
  })
  const parts = useMemo(() => {
    const { r0, r1, slit: w } = dome, end = slitEnd(dome)
    // Girders and shutters in proportion to the dome.
    const k = r1 / OBSERVATORY.outer
    return {
      shell: domeGeometry(dome),
      arches: [-1, 1].map(s => patchGeometry(r1 - 0.02 * k, r1 + 0.55 * k, s > 0 ? [w + 0.05 * k, w + 0.8 * k] : [-w - 0.8 * k, -w - 0.05 * k], [0, Math.PI])),
      // Two shutters, one above the other, that would run forward to close the slit.
      shutters: [0.6, 0.95].map((h, i) => patchGeometry(r1 + h * k, r1 + (h + 0.25) * k, [-w - 0.6 * k, w + 0.6 * k], [end + 0.02 * i, end + 0.85])),
      ribs: RIBS.map(x => x * r0).flatMap(x => [x, -x]).map(x => patchGeometry(r0 - 0.3 * k, r0 + 0.02 * k, [x - 0.07 * k, x + 0.07 * k], [0, Math.PI])),
      skirt: ringGeometry({ part: 'wall', r0: r0 - 0.1 * k, r1: r1 + 0.22 * k, y0: 0.02 * k, y1: 0.55 * k }),
    }
  }, [dome])
  useEffect(() => () => {
    for (const g of [parts.shell, parts.skirt, ...parts.arches, ...parts.shutters, ...parts.ribs]) g.dispose()
  }, [parts])
  const plate = [MAT.arch, MAT.domeInside, MAT.arch]
  return (
    <group ref={turning} userData={MOVING} position={[0, dome.y, 0]}>
      <mesh geometry={parts.shell} material={[MAT.dome, MAT.domeInside, MAT.domeEdge]} castShadow receiveShadow />
      {parts.arches.map((g, i) => <mesh key={i} geometry={g} material={plate} castShadow receiveShadow />)}
      {parts.shutters.map((g, i) => <mesh key={i} geometry={g} material={[MAT.dome, MAT.domeInside, MAT.domeEdge]} castShadow receiveShadow />)}
      {parts.ribs.map((g, i) => <mesh key={i} geometry={g} material={[MAT.domeInside, MAT.domeInside, MAT.domeInside]} receiveShadow />)}
      <mesh geometry={parts.skirt} material={[MAT.steel, MAT.domeInside, MAT.steel, MAT.steel]} castShadow receiveShadow />
    </group>
  )
}
