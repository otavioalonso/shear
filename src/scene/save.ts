import { HOME, HOME_PARAMS, morningSite } from '../sim/home'
import { addPlayer, createWorld, deserializeWorld, serializeWorld, worldTime, type WorldState } from '../sim/world'

const SAVE_KEY = 'shear.world'
/** Where a save from before the home world (on the old asteroid) is kept. */
const ASTEROID_BACKUP_KEY = 'shear.world.asteroid'

/** A new player wakes in the morning, with the Sun 30° up and the day ahead (sim/home.ts). */
function spawn(world: WorldState, localId: string): void {
  const site = morningSite(HOME, world.universe.epochJD, worldTime(world), 30)
  addPlayer(world, localId, HOME_PARAMS.id, [site.x, site.y, site.z])
}

function newWorld(localId: string): WorldState {
  const world = createWorld([HOME_PARAMS])
  spawn(world, localId)
  return world
}

/**
 * The saved world from this browser, or a new one. Add `?fresh` to the URL
 * to ignore the save and start over. A save from the old asteroid prototype
 * is set aside (under its own key) and a new world on the home planet begins.
 */
export function loadOrCreateWorld(localId: string): WorldState {
  const fresh = new URLSearchParams(window.location.search).has('fresh')
  if (!fresh) {
    try {
      const text = window.localStorage.getItem(SAVE_KEY)
      if (text) {
        const world = deserializeWorld(text)
        if (!world.bodies[HOME_PARAMS.id]) {
          window.localStorage.setItem(ASTEROID_BACKUP_KEY, text)
          console.info('The old asteroid save is kept under', ASTEROID_BACKUP_KEY, '; starting on the home world.')
          return newWorld(localId)
        }
        if (!world.players[localId]) spawn(world, localId)
        return world
      }
    } catch (err) {
      console.warn('Ignoring unreadable save:', err)
    }
  }
  return newWorld(localId)
}

export function saveWorld(world: WorldState): void {
  try {
    window.localStorage.setItem(SAVE_KEY, serializeWorld(world))
  } catch (err) {
    console.warn('Could not save:', err)
  }
}
