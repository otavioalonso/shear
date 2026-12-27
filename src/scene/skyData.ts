import { parseStarCatalog, type StarCatalog, type StarCatalogMeta } from '../sim/sky/catalog'
import type { ConeQuery } from '../sim/sky/model'
import type { VariableStarFile } from '../sim/sky/variables'
import { radecToVector } from '../sim/astro/frames'
import { queryCone } from '../sim/sky/healpix'
import { covers, parseStarTile, type StarTile, type StarTileIndex, type StarTileSource } from '../sim/sky/tiles'

const BASE = `${import.meta.env.BASE_URL}data/stars/hyg-v41-v8`

/** Fetch the shipped bright-star catalog (public/data/stars), and the variable stars (public/data/variables). */
export async function loadStarCatalog(): Promise<StarCatalog> {
  const [meta, bytes, variables] = await Promise.all([
    fetch(`${BASE}.json`).then(r => { if (!r.ok) throw new Error(`star catalog: ${r.status}`); return r.json() as Promise<StarCatalogMeta> }),
    fetch(`${BASE}.bin`).then(r => { if (!r.ok) throw new Error(`star catalog: ${r.status}`); return r.arrayBuffer() }),
    fetch(`${import.meta.env.BASE_URL}data/variables/cepheids.json`)
      .then(r => { if (!r.ok) throw new Error(`variable stars: ${r.status}`); return r.json() as Promise<VariableStarFile> }),
  ])
  return { ...parseStarCatalog(bytes, meta), variables: variables.stars }
}

/**
 * Where the Gaia star tiles are served from: the shipped sample
 * (public/data/gaia), or a full tile set hosted elsewhere with the same
 * layout (index.json, tiles/<order>/<pix>.bin), named by VITE_GAIA_TILES_URL.
 */
const TILES_URL: string = (import.meta.env.VITE_GAIA_TILES_URL as string | undefined)
  ?? `${import.meta.env.BASE_URL}data/gaia/`

/** Tile sets this small are fetched whole at start; larger ones tile by tile. */
const PRELOAD_LIMIT = 256

/** Gaia tiles in the browser: a synchronous source over what has arrived, and a way to ask for more. */
export interface BrowserTiles {
  source: StarTileSource
  /** Every tile loaded so far. */
  loaded(): StarTile[]
  /** Fetch every tile overlapping the cone; resolves when they are all loaded (or failed). */
  prefetch(q: ConeQuery): Promise<void>
}

/**
 * Fetch the Gaia tile index (and, for a small set, every tile). Resolves to
 * null if there is no tile set: the sky then simulates the faint stars.
 */
export async function loadStarTiles(base = TILES_URL): Promise<BrowserTiles | null> {
  let index: StarTileIndex
  try {
    const r = await fetch(`${base}index.json`)
    if (!r.ok) return null
    index = await r.json() as StarTileIndex
  } catch {
    return null
  }
  const loaded = new Map<number, StarTile>()
  const inFlight = new Map<number, Promise<void>>()
  const fetchTile = (pix: number): Promise<void> => {
    if (loaded.has(pix) || !covers(index, pix)) return Promise.resolve()
    let p = inFlight.get(pix)
    if (!p) {
      p = fetch(`${base}tiles/${index.order}/${pix}.bin`)
        .then(r => { if (!r.ok) throw new Error(`star tile ${pix}: ${r.status}`); return r.arrayBuffer() })
        .then(bytes => { loaded.set(pix, parseStarTile(bytes)) })
        .catch(err => { console.warn(err); inFlight.delete(pix) })
      inFlight.set(pix, p)
    }
    return p
  }
  const tiles: BrowserTiles = {
    source: { index, tile: pix => loaded.get(pix) },
    loaded: () => [...loaded.values()],
    async prefetch(q) {
      const c = radecToVector(q.ra, q.dec)
      await Promise.all(queryCone(index.order, c.x, c.y, c.z, q.radius).map(fetchTile))
    },
  }
  const listed = Object.keys(index.tiles).map(Number)
  if (listed.length <= PRELOAD_LIMIT) await Promise.all(listed.map(fetchTile))
  active = tiles
  return tiles
}

let active: BrowserTiles | null = null

/**
 * Fetch the star tiles a query needs, from the tile set loaded last (does
 * nothing without one). Await it before synthesising an observation so the
 * image shows the real stars, not stand-ins (see SkyModel.pending): with
 * the shipped sample every tile is already loaded, but a full hosted set is
 * fetched tile by tile.
 */
export function prefetchStars(q: ConeQuery): Promise<void> {
  return active ? active.prefetch(q) : Promise.resolve()
}

/** The loaded Gaia tiles, for the pipeline workers (null without a tile set). */
export function workerTiles(): { index: StarTileIndex, tiles: StarTile[] } | null {
  return active ? { index: active.source.index, tiles: active.loaded() } : null
}
