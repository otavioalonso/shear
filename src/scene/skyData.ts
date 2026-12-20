import { parseStarCatalog, type StarCatalog, type StarCatalogMeta } from '../sim/sky/catalog'

const BASE = `${import.meta.env.BASE_URL}data/stars/hyg-v41-v8`

/** Fetch the shipped bright-star catalog (public/data/stars). */
export async function loadStarCatalog(): Promise<StarCatalog> {
  const [meta, bytes] = await Promise.all([
    fetch(`${BASE}.json`).then(r => { if (!r.ok) throw new Error(`star catalog: ${r.status}`); return r.json() as Promise<StarCatalogMeta> }),
    fetch(`${BASE}.bin`).then(r => { if (!r.ok) throw new Error(`star catalog: ${r.status}`); return r.arrayBuffer() }),
  ])
  return parseStarCatalog(bytes, meta)
}
