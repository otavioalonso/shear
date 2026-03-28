import * as THREE from 'three';
import { World } from "miniplex";
import Planet from './scene/Planet';


export const world = new World();

export type Entity = {
  position: { x: number; y: number; z: number }
  velocity?: { x: number; y: number; z: number }
  massive?: boolean
};

export const player = world.add({
  type: 'player',
  position: {x: 0, y: 1, z: 0},
  velocity: {x: 0, y: 0, z: 0},
  massive: true,
})

// const movingEntities = world.with("position", "velocity")

// export function move() {
//   for (const { position, velocity, massive } of movingEntities) {
//     if (!velocity) continue;

//     const delta = 1 / 60

//     if(massive) {
//       const pos = new THREE.Vector3(position.x, position.y, position.z)
//       const normal = pos.clone().normalize()

//       const g = 9.82
//       const gravity = normal.clone().multiplyScalar(-g)

//       velocity.x += gravity.x * delta
//       velocity.y += gravity.y * delta
//       velocity.z += gravity.z * delta
//     }
    
//     position.x += velocity.x
//     position.y += velocity.y
//     position.z += velocity.z
//     console.log(`Entity moved to (${position.x.toFixed(2)}, ${position.y.toFixed(2)}, ${position.z.toFixed(2)})`)
//   }
// }