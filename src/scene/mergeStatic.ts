import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

/**
 * Draw what never moves as one: every mesh below `root` that shares a
 * material is joined into a single one, so a building of six hundred parts
 * takes a few dozen draw calls. The parts themselves stay in the scene,
 * unseen, as React made them.
 *
 * Groups marked userData.moving turn on their own (the dome, the telescope's
 * axes): each is joined within itself. Left alone: whatever glows or is seen
 * through (screens, lamps, glass), and anything marked userData.live.
 * Returns a function that undoes it.
 */
export function mergeStatic(root: THREE.Object3D): () => void {
  const undo: (() => void)[] = []
  const nothing = () => {}

  function join(island: THREE.Object3D) {
    const parts = new Map<string, { material: THREE.Material, cast: boolean, geometries: THREE.BufferGeometry[] }>()
    island.updateWorldMatrix(true, true)
    const toIsland = island.matrixWorld.clone().invert(), m = new THREE.Matrix4(), one = new THREE.Matrix4()

    const visit = (o: THREE.Object3D) => {
      if (o !== island && o.userData.moving) { join(o); return }
      const mesh = o as THREE.Mesh
      if (mesh.isMesh && !o.userData.live && !o.userData.merged) {
        const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
        if (materials.every(x => (x as THREE.MeshStandardMaterial).isMeshStandardMaterial && !x.transparent)) {
          m.multiplyMatrices(toIsland, o.matrixWorld)
          const inst = o as THREE.InstancedMesh
          const places = inst.isInstancedMesh ? Array.from({ length: inst.count }, (_, i) => { inst.getMatrixAt(i, one); return one.clone().premultiply(m) }) : [m.clone()]
          const flat = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone()
          const groups = Array.isArray(mesh.material) && mesh.geometry.groups.length ? mesh.geometry.groups : [{ start: 0, count: Infinity, materialIndex: 0 }]
          for (const g of groups) {
            const material = materials[Array.isArray(mesh.material) ? g.materialIndex ?? 0 : 0]
            if (!material) continue
            const piece = slice(flat, g.start, g.count)
            const key = `${material.uuid}${o.castShadow}`
            let p = parts.get(key)
            if (!p) parts.set(key, (p = { material, cast: o.castShadow, geometries: [] }))
            for (const place of places) p.geometries.push(piece.clone().applyMatrix4(place))
            piece.dispose()
          }
          flat.dispose()
          const seen = o.visible
          o.visible = false
          o.updateMatrixWorld = nothing
          undo.push(() => { o.visible = seen; delete (o as Partial<THREE.Object3D>).updateMatrixWorld })
        }
      }
      for (const c of [...o.children]) visit(c)
    }
    visit(island)

    for (const { material, cast, geometries } of parts.values()) {
      const g = mergeGeometries(geometries)
      for (const x of geometries) x.dispose()
      if (!g) continue
      const mesh = new THREE.Mesh(g, material)
      mesh.castShadow = cast
      if (cast) mesh.layers.enable(1)
      mesh.userData.merged = true
      island.add(mesh)
      undo.push(() => { island.remove(mesh); g.dispose() })
    }
  }
  join(root)
  return () => { for (const u of undo) u() }
}

/** Some of a geometry's triangles, with only the attributes every part has. */
function slice(g: THREE.BufferGeometry, start: number, count: number): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry(), n = g.getAttribute('position').count
  const from = Math.min(start, n), to = Math.min(n, start + count)
  for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2]] as const) {
    const a = g.getAttribute(name) as THREE.BufferAttribute | undefined
    const data = new Float32Array((to - from) * size)
    if (a) for (let i = from; i < to; i++) for (let k = 0; k < size; k++) data[(i - from) * size + k] = a.getComponent(i, k)
    out.setAttribute(name, new THREE.BufferAttribute(data, size))
  }
  return out
}
