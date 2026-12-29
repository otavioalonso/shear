import { Color, Vector3 } from 'three'
import type { Impact } from '../sim/predict'
import type { Runner } from '../sim/runner'
import type { ProductStore } from '../sim/pipeline/store'
import { createMemoryStore } from '../sim/pipeline/store'
import { createPersistentStore } from '../ui/store-idb'
import type { SkyModel } from '../sim/sky/model'
import type { StarCatalog } from '../sim/sky/catalog'

export type ViewMode = 'surface' | 'map'

const query = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search)
/** `?test`: a small world apart, to try the jetpack's tiles in (sim/home.ts, newTestWorld). It leaves your game alone. */
export const testing = query.has('test')

/**
 * Per-frame client state shared between scene components. The simulation
 * itself lives in `runner.world` (plain data); this holds what the client
 * derives from it, its local data products, and the sky once loaded.
 * Player.tsx advances the world and fills the per-frame fields; components
 * mounted after it read them in the same frame.
 */
export const game = {
  runner: null as Runner | null,
  localId: 'local',
  renderPos: new Vector3(),          // interpolated local player position (inertial)
  renderTime: 0,                     // world seconds matching renderPos
  sunDir: new Vector3(0, 1, 0),      // towards the Sun, inertial
  sunAltitude: 0,                    // of the Sun's centre above the horizon where the player is, degrees
  sunFixed: new Vector3(0, 1, 0),    // towards the Sun, body-fixed
  sunLux: 104,                       // the Sun's illuminance where the player is (127,000 lux / d², d in AU)
  groundColor: new Color(0.3, 0.25, 0.2), // albedo of the ground around the player
  /** The room the player is in, if any, and the light its lamps give now, lux (0: dark). */
  indoors: null as null | { room: 'control' | 'dome', lux: number },
  lookDir: new Vector3(0, 0, -1),    // where the first-person camera looks, inertial
  prediction: null as Impact | null, // where the local player's coast ends, while airborne
  coasting: true, // the jets are silent: you will go where `prediction` says
  view: { mode: 'surface' as ViewMode },
  /** Turn the first-person view to face this point (inertial) once; for tools, tests and cutscenes. */
  faceTo: null as Vector3 | null,
  catalog: null as StarCatalog | null,
  sky: null as SkyModel | null,
  products: createProductStore(),
}

/**
 * The local data products, kept in IndexedDB across reloads. Raw frames are
 * not saved: each is a pure function of its observation job, which the world
 * save keeps, so ui/jobs.ts recomputes them (in a worker, ~0.5 s each)
 * rather than spend 4 MB of storage per frame. What the player derived from
 * them (master frames, calibrated images, catalogs) is saved. `?fresh`
 * starts a new world, so it also erases the saved products.
 */
function createProductStore(): ProductStore {
  if (typeof window === 'undefined') return createMemoryStore()
  let warned = false
  // Everything saved before was made with the small cameras that are gone (world schema 4).
  window.indexedDB?.deleteDatabase('shear-products')
  const store = createPersistentStore({
    name: 'shear-products-4m',
    clear: query.has('fresh') && !testing,
    keep: p => p.stage.name !== 'observe',
    onError: err => {
      console.warn('Product store:', err)
      if (!warned) toast(`Data products will not survive a reload: ${err.message}`, 'bad')
      warned = true
    },
  })
  void store.loaded.then(() => { productsLoaded = true })
  return store
}

/** True once the products saved in earlier sessions are back (or could not be read). */
export let productsLoaded = typeof window === 'undefined'

export function localPlayer() {
  return game.runner?.world.players[game.localId] ?? null
}

// --- UI state (overlays outside the 3D canvas) -------------------------------

export interface Toast { id: number, text: string, tone: 'info' | 'good' | 'bad' }

export const ui = {
  /** Seated at a control-room console (E): which one, and which of its two monitors you face. */
  seat: null as null | { structureId: string, consoleId: string, focus: 0 | 1 },
  /** The product open at a console, if any (the control room's wall screen shows it). */
  viewing: null as string | null,
  /**
   * A full-screen menu: the title screen at start (skip it with ?play), or
   * the pause menu (Esc). The world stands still while one is open.
   */
  menu: (query.has('play') || testing ? null : 'title') as
    null | 'title' | 'pause',
  /** Kneeling at your jetpack, its board before you (scene/Pack.tsx). */
  board: false,
  /** Which side of its board is towards you: its circuit, or the tiles that give it orders (V). */
  side: (testing ? 'tiles' : 'circuit') as 'circuit' | 'tiles',
  /** The switch on your wrist (B). */
  wrist: false,
  /** Photo mode (P): the world stands still and the interface is hidden. */
  photo: false,
  /** What a console's monitors are for: driving the telescope, or the analysis. */
  screen: 'telescope' as 'telescope' | 'analysis',
  /** Which of the campaigns under way the objectives show (counted round). */
  campaign: 0,
  wait: false,
  toasts: [] as Toast[],
  /** True while an overlay takes the keyboard and mouse. */
  get blocking() { return ui.wait || ui.seat !== null || ui.board || ui.menu !== null || ui.photo },
}

const listeners = new Set<() => void>()
let version = 0
export function uiChanged(): void {
  version++
  for (const fn of listeners) fn()
}
export function subscribeUi(fn: () => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}
export const uiVersion = () => version

let toastId = 0
export function toast(text: string, tone: Toast['tone'] = 'info'): void {
  const t = { id: ++toastId, text, tone }
  ui.toasts = [...ui.toasts.slice(-4), t]
  uiChanged()
  window.setTimeout(() => {
    ui.toasts = ui.toasts.filter(x => x.id !== t.id)
    uiChanged()
  }, 6000)
}

// In development, a handle for tools and browser tests (the same object the game uses).
if (import.meta.env?.DEV && typeof window !== 'undefined') (window as unknown as { __shear: typeof game }).__shear = game
