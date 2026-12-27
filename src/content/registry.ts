import type { Instrument } from '../sim/optics/instrument'
import type { Stage } from '../sim/pipeline/stage'
import type { Campaign } from '../sim/progress/campaign'

/**
 * Every piece of content registers itself by being a file in the right
 * folder: one stage per file in stages/ (exporting `stage`), one instrument
 * in instruments/ (`instrument`), one campaign in campaigns/ (`campaign`).
 * Nobody edits a shared list to add content, so parallel work does not
 * collide. Files ending in .test.ts or .example.ts are skipped.
 */

function collect<T extends { id: string }>(modules: Record<string, Record<string, unknown>>, key: string): Map<string, T> {
  const out = new Map<string, T>()
  for (const [path, mod] of Object.entries(modules)) {
    const item = mod[key] as T | undefined
    if (!item) throw new Error(`${path} does not export \`${key}\``)
    if (out.has(item.id)) throw new Error(`duplicate ${key} id "${item.id}" in ${path}`)
    out.set(item.id, item)
  }
  return out
}

export const stages: ReadonlyMap<string, Stage> = collect<Stage>(
  import.meta.glob(['./stages/*.ts', '!./stages/*.test.ts', '!./stages/*.example.ts'], { eager: true }), 'stage')

export const instruments: ReadonlyMap<string, Instrument> = collect<Instrument>(
  import.meta.glob(['./instruments/*.ts', '!./instruments/*.test.ts'], { eager: true }), 'instrument')

export const campaigns: ReadonlyMap<string, Campaign> = collect<Campaign>(
  import.meta.glob(['./campaigns/*.ts', '!./campaigns/*.test.ts'], { eager: true }), 'campaign')

/** The campaigns open to someone who knows this and not yet finished; several can run side by side. */
export const activeCampaigns = (known: ReadonlySet<string>): Campaign[] =>
  [...campaigns.values()].filter(c => c.requires.every(r => known.has(r)) && !c.grants.every(g => known.has(g)))
