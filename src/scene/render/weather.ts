import * as THREE from 'three'
import { groundUniforms } from '../regolith'
import { patchLit } from './lit'

/**
 * What decades have done to a building. New paint is even; these surfaces
 * are not: they are a little uneven, stained in patches, streaked down the
 * walls below every edge, scuffed smoother where people pass, and red dust
 * lies on what faces up outdoors. The patterns are taken from the ground's
 * textures (groundTextures.ts), laid on each part along its own axes, so
 * they turn with it. WEAR says how much, BUMP how uneven. TILE is the side
 * of the slabs or panels a floor or ceiling is laid in, m (0: none).
 */
export function patchBuilding(shader: THREE.WebGLProgramParametersWithUniforms): void {
  patchLit(shader)
  shader.uniforms.uGroundMap = groundUniforms.uGroundMap
  shader.uniforms.uDust = { value: DUST }
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vPart;\nvarying vec3 vPartNormal;')
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      vPart = position; vPartNormal = normal;
      #ifdef USE_INSTANCING
        vPart = ( instanceMatrix * vec4( position, 1.0 ) ).xyz; vPartNormal = mat3( instanceMatrix ) * normal;
      #endif`)
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vPart;\nvarying vec3 vPartNormal;\nuniform highp sampler2DArray uGroundMap;\nuniform vec3 uDust;')
    .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      {
        vec3 q = abs( vPartNormal );
        // Laid flat on whichever way the face looks most.
        vec2 at = q.x > q.y && q.x > q.z ? vPart.zy : q.y > q.z ? vPart.xz : vPart.xy;
        vec4 fine = texture( uGroundMap, vec3( at / 2.3, 0.0 ) ), patches = texture( uGroundMap, vec3( at / 11.0 + 0.37, 1.0 ) );
        float stain = ( patches.w - 0.5 ) * 2.6;
        float wall = 1.0 - smoothstep( 0.3, 0.8, q.y / max( length( vPartNormal ), 1e-3 ) );
        // Streaks: the same texture drawn out downwards twenty times.
        float streak = texture( uGroundMap, vec3( at.x / 5.0, at.y / 95.0, 1.0 ) ).w * 2.0 - 1.0;
        float dirt = clamp( 0.35 * stain + 0.9 * wall * max( streak, 0.0 ) * 2.0 + 0.06, 0.0, 1.0 ) * WEAR;
        diffuseColor.rgb *= 1.0 - 0.5 * dirt;
        diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * vec3( 1.0, 0.9, 0.78 ), min( 1.0, 1.5 * dirt ) );
        // Joints between slabs, 6 mm wide, no thinner than a pixel; and each slab a little lighter or darker.
        if ( TILE > 0.0 && q.y > 0.7 ) {
          vec2 slab = at / TILE, edge = abs( fract( slab ) - 0.5 ) * TILE, w = max( fwidth( at ), vec2( 1e-4 ) );
          vec2 in_ = smoothstep( 0.5 * TILE - 0.003 - w, vec2( 0.5 * TILE - 0.003 ) + 0.2 * w, edge ) * min( vec2( 1.0 ), 0.006 / w + 0.15 );
          float fade = 1.0 - smoothstep( 0.1, 0.5, max( w.x, w.y ) / TILE );
          diffuseColor.rgb *= 1.0 + fade * 0.07 * ( fract( sin( dot( floor( slab ), vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ) - 0.5 );
          diffuseColor.rgb *= 1.0 - 0.75 * fade * max( in_.x, in_.y );
        }
        roughnessFactor = clamp( roughnessFactor * ( 1.0 + WEAR * ( 0.7 * stain + 0.5 * ( fine.w - 0.5 ) ) ), 0.05, 1.0 );
        // Dust, on what faces up (view space, so as it stands now).
        float flat_ = smoothstep( 0.55, 0.95, dot( nonPerturbedNormal, uUp ) );
        vec3 r = ( uRoomMat * vec4( 0.06 * nonPerturbedNormal - vViewPosition, 1.0 ) ).xyz;
        float dust = flat_ * ( zoneOf( r ) == 0 ? 0.75 : 0.12 ) * smoothstep( 0.2, 0.75, patches.w + 0.35 * fine.z );
        diffuseColor.rgb = mix( diffuseColor.rgb, uDust, dust );
        roughnessFactor = mix( roughnessFactor, 0.95, dust );
        metalnessFactor *= 1.0 - dust;
        float far = 1.0 - smoothstep( 6.0, 30.0, length( vViewPosition ) );
        if ( far > 0.0 ) {
          // Unevenness, from the texture's slopes along the face.
          vec2 s = ( fine.xy * 2.0 - 1.0 ) * BUMP * far;
          vec3 dx = dFdx( vViewPosition ), dy = dFdy( vViewPosition );
          vec2 ux = dFdx( at ), uy = dFdy( at );
          float det = ux.x * uy.y - ux.y * uy.x;
          if ( abs( det ) > 1e-12 ) {
            vec3 t = -( uy.y * dx - ux.y * dy ) / det, b = -( ux.x * dy - uy.x * dx ) / det;
            normal = normalize( normal - ( s.x * t + s.y * b ) );
          }
        }
      }`)
    // The haze and lights are declared later than the surface needs them.
}
/** Colour of the dust that settles: the ground's own. */
export const DUST = new THREE.Color(0.3, 0.19, 0.12)
