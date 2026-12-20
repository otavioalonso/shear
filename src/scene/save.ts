import { ASTEROID_PARAMS } from '../sim/asteroid'
import { addPlayer, createWorld, deserializeWorld, serializeWorld, type WorldState } from '../sim/world'

const SAVE_KEY = 'shear.world'

/**
 * The saved world from this browser, or a new one. Add `?fresh` to the URL
 * to ignore the save and start over.
 */
export function loadOrCreateWorld(localId: string): WorldState {
  const fresh = new URLSearchParams(window.location.search).has('fresh')
  if (!fresh) {
    try {
      const text = window.localStorage.getItem(SAVE_KEY)
      if (text) {
        const world = deserializeWorld(text)
        if (!world.players[localId]) addPlayer(world, localId, ASTEROID_PARAMS.id, [0, 1, 0])
        return world
      }
    } catch (err) {
      console.warn('Ignoring unreadable save:', err)
    }
  }
  const world = createWorld([ASTEROID_PARAMS])
  addPlayer(world, localId, ASTEROID_PARAMS.id, [0, 1, 0])
  return world
}

export function saveWorld(world: WorldState): void {
  try {
    window.localStorage.setItem(SAVE_KEY, serializeWorld(world))
  } catch (err) {
    console.warn('Could not save:', err)
  }
}
