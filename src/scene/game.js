import { Vector3 } from 'three'

/**
 * Per-frame state shared between scene components. Player writes it, the
 * trajectory display, map camera and HUD read it. Components that read it
 * must be mounted after Player so its frame callback runs first.
 */
export const game = {
  stepper: null,              // fixed-step simulation (see sim/player.js)
  renderPos: new Vector3(),   // interpolated player position for this frame
  prediction: null,           // findImpact result while airborne, else null
  view: {
    mode: 'surface',          // 'surface' (first person) or 'map'
  },
}
