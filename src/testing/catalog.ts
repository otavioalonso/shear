/** Load the shipped star catalog from disk, for tests running in Node. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseStarCatalog, type StarCatalog, type StarCatalogMeta } from '../sim/sky/catalog'

let cached: StarCatalog | null = null

export function loadCatalog(): StarCatalog {
  if (cached) return cached
  const dir = fileURLToPath(new URL('../../public/data/stars/', import.meta.url))
  const meta = JSON.parse(readFileSync(dir + 'hyg-v41-v8.json', 'utf8')) as StarCatalogMeta
  const buf = readFileSync(dir + 'hyg-v41-v8.bin')
  const bytes = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
  cached = parseStarCatalog(bytes, meta)
  return cached
}
