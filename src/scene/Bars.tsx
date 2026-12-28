import { useEffect, useRef } from 'react'
import * as THREE from 'three'

const ROUND = new THREE.CylinderGeometry(1, 1, 1, 10)

/** Many round bars (shapes.ts barMatrix) drawn at once. */
export function Bars({ matrices, material }: { matrices: THREE.Matrix4[], material: THREE.Material }) {
  const ref = useRef<THREE.InstancedMesh>(null)
  useEffect(() => {
    const m = ref.current
    if (!m) return
    matrices.forEach((x, i) => m.setMatrixAt(i, x))
    m.instanceMatrix.needsUpdate = true
    m.computeBoundingSphere()
  }, [matrices])
  return <instancedMesh key={matrices.length} ref={ref} args={[ROUND, material, matrices.length]} castShadow receiveShadow />
}
