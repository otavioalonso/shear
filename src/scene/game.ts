import { Vector3 } from 'three'
import type { Impact } from '../sim/predict'
import type { Runner } from '../sim/runner'

export type ViewMode = 'surface' | 'map'

/**
 * Per-frame client state shared between scene components. The simulation
 * itself lives in `runner.world` (plain data); this holds only what the view
 * derives from it. Player.tsx advances the world and fills the derived
 * fields; components mounted after it read them in the same frame.
 */
export const game = {
  runner: null as Runner | null,
  localId: 'local',
  renderPos: new Vector3(),         // interpolated local player position
  prediction: null as Impact | null, // where the local player's coast ends, while airborne
  view: { mode: 'surface' as ViewMode },
}

export function localPlayer() {
  return game.runner?.world.players[game.localId] ?? null
}
