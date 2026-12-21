/** Load the shipped Gaia star tiles from disk, for tests running in Node. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { memoryTileSource, parseStarTile, type StarTile, type StarTileIndex, type StarTileSource } from '../sim/sky/tiles'

const DIR = fileURLToPath(new URL('../../public/data/gaia/', import.meta.url))
let cached: StarTileSource | null = null

export function loadGaiaIndex(): StarTileIndex {
  return JSON.parse(readFileSync(DIR + 'index.json', 'utf8')) as StarTileIndex
}

export function loadGaiaTile(index: StarTileIndex, pix: number): StarTile {
  const buf = readFileSync(`${DIR}tiles/${index.order}/${pix}.bin`)
  return parseStarTile(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer)
}

/** Every shipped tile, loaded. */
export function loadGaiaTiles(): StarTileSource {
  if (cached) return cached
  const index = loadGaiaIndex()
  cached = memoryTileSource(index, Object.keys(index.tiles).map(p => loadGaiaTile(index, Number(p))))
  return cached
}
