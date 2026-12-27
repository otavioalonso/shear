/** Load the shipped star catalog from disk, for tests running in Node. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseStarCatalog, type StarCatalog, type StarCatalogMeta } from '../sim/sky/catalog'
import type { VariableStar, VariableStarFile } from '../sim/sky/variables'

let cached: StarCatalog | null = null

/** The shipped variable stars (public/data/variables). */
export function loadVariables(): VariableStar[] {
  const path = fileURLToPath(new URL('../../public/data/variables/cepheids.json', import.meta.url))
  return (JSON.parse(readFileSync(path, 'utf8')) as VariableStarFile).stars
}

export function loadCatalog(): StarCatalog {
  if (cached) return cached
  const dir = fileURLToPath(new URL('../../public/data/stars/', import.meta.url))
  const meta = JSON.parse(readFileSync(dir + 'hyg-v41-v8.json', 'utf8')) as StarCatalogMeta
  const buf = readFileSync(dir + 'hyg-v41-v8.bin')
  const bytes = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
  cached = { ...parseStarCatalog(bytes, meta), variables: loadVariables() }
  return cached
}
