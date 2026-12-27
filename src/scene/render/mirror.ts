import * as THREE from 'three'
import { patchLit } from './lit'
import { MIRROR_LAYER } from './shadows'

/**
 * What the great mirror shows: the view from its middle, all round, drawn
 * into a cube of images a face at a time whenever what is over it changes.
 * A reflected ray is followed to the dome it is under, so the image sits
 * where it should as you walk past.
 */
const SIZE = 640
const uniforms = {
  uMirrorCube: { value: null as THREE.CubeTexture | null },
  /** View → the cube's frame, metres from where it was drawn. */
  uMirrorMat: { value: new THREE.Matrix4() },
  /** Centre of the dome in that frame, and its radius. */
  uMirrorDome: { value: new THREE.Vector4(0, 0, 0, 16) },
}

let mesh: THREE.Mesh | null = null
/** Ref for the mirror's mesh. */
export const mirrorAt = (m: THREE.Mesh | null): void => { mesh = m; if (m) m.layers.set(MIRROR_LAYER) }

export function createMirrorMaterial(dusty: boolean): THREE.MeshStandardMaterial {
  // Dust and frost cover most of it; between them the metal still shows.
  const m = new THREE.MeshStandardMaterial(dusty ? { color: '#8f7a68', metalness: 0.25, roughness: 0.55 } : { color: '#eef2f4', metalness: 1, roughness: 0.03 })
  Object.assign(m, { defines: { STANDARD: '', MIRROR: '' } })
  m.onBeforeCompile = shader => {
    patchLit(shader)
    Object.assign(shader.uniforms, uniforms)
    shader.fragmentShader = shader.fragmentShader.replace('void main() {', `
      uniform samplerCube uMirrorCube;
      uniform mat4 uMirrorMat;
      uniform vec4 uMirrorDome;
      vec3 mirrorRadiance( vec3 p, vec3 r, vec3 else_ ) {
        if ( uMirrorDome.w <= 0.0 ) return else_;
        vec3 o = ( uMirrorMat * vec4( p, 1.0 ) ).xyz - uMirrorDome.xyz, d = mat3( uMirrorMat ) * r;
        float b = dot( o, d ), c = dot( o, o ) - uMirrorDome.w * uMirrorDome.w;
        vec3 at = o + d * ( -b + sqrt( max( b * b - c, 0.0 ) ) ) + uMirrorDome.xyz;
        return textureLod( uMirrorCube, vec3( -at.x, at.yz ), roughnessFactor * 7.0 ).rgb;
      }
      void main() {`).replace('textureLod( uMirrorCube, vec3( -at.x, at.yz ), roughnessFactor * 7.0 )', 'textureLod( uMirrorCube, vec3( -at.x, at.yz ), mirrorBlur )')
      .replace('vec3 mirrorRadiance( vec3 p, vec3 r, vec3 else_ )', 'float mirrorBlur;\nvec3 mirrorRadiance( vec3 p, vec3 r, vec3 else_ )')
      .replace('radiance = mirrorRadiance(', 'mirrorBlur = roughnessFactor * 7.0;\nradiance = mirrorRadiance(')
  }
  m.customProgramCacheKey = () => 'mirror-v1'
  return m
}

export function createMirror() {
  let target: THREE.WebGLCubeRenderTarget | null = null
  let cube: THREE.CubeCamera | null = null
  let face = 6, key = '', drawn = false
  /** Body-fixed frame of the last whole picture and of the one being drawn. */
  const frame = new THREE.Matrix4(), _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3()
  return {
    /**
     * Draw one more face if the picture is out of date. `signature` says what it shows; `bind` sets the light
     * for a camera. `toScene` is body-fixed → scene; the dome's centre is body-fixed.
     */
    update(gl: THREE.WebGLRenderer, scene: THREE.Scene, eye: THREE.Vector3, signature: string, dome: THREE.Vector3 | null, radius: number,
      toFixed: THREE.Matrix4, toScene: THREE.Matrix4, bind: (camera: THREE.PerspectiveCamera) => void): boolean {
      if (!mesh || !dome || mesh.getWorldPosition(_p).distanceTo(eye) > 45) return false
      if (!target) {
        target = new THREE.WebGLCubeRenderTarget(SIZE, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter })
        cube = new THREE.CubeCamera(0.12, 60, target)
        cube.coordinateSystem = gl.coordinateSystem
        cube.updateCoordinateSystem()
        uniforms.uMirrorCube.value = target.texture
        uniforms.uMirrorDome.value.w = 0
      }
      if (face >= 6 && signature !== key) {
        key = signature
        face = 0
        // Half a metre up the tube from the mirror's middle; the frame turns with the ground.
        mesh.matrixWorld.decompose(_p, _q, _s)
        _p.addScaledVector(_s.set(0, 0, 1).applyQuaternion(_q), 0.5)
        frame.makeTranslation(_p.applyMatrix4(toFixed))
      }
      if (face >= 6) return false
      const cam = cube!.children[face] as THREE.PerspectiveCamera
      cam.updateMatrix()
      cam.matrixWorld.multiplyMatrices(_m.multiplyMatrices(toScene, frame), cam.matrix)
      cam.matrixWorldInverse.copy(cam.matrixWorld).invert()
      cam.matrixWorldAutoUpdate = false
      bind(cam)
      const mips = target.texture.generateMipmaps
      target.texture.generateMipmaps = mips && face === 5
      gl.setRenderTarget(target, face)
      gl.clear(true, true, false)
      gl.render(scene, cam)
      target.texture.generateMipmaps = mips
      face++
      if (face === 6) {
        drawn = true
        _p.setFromMatrixPosition(frame)
        uniforms.uMirrorDome.value.set(dome.x - _p.x, dome.y - _p.y, dome.z - _p.z, radius)
      }
      return true
    },
    /** `viewToFixed`: view → body-fixed, for the camera about to draw. */
    bind(viewToFixed: THREE.Matrix4) {
      if (drawn) uniforms.uMirrorMat.value.copy(frame).invert().multiply(viewToFixed)
    },
    dispose() { target?.dispose(); target = null },
  }
}
