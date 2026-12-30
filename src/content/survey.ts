import type { DataProduct } from '../sim/products'
import { makeProduct } from '../sim/products'
import { FIELD_STEP, type Survey } from '../sim/survey'
import { GRID } from '../sim/sky/patch'
import { fieldsTaken, type WorldState } from '../sim/world'
import { KIND, type SurveyData } from './products'

/** What a survey has taken so far, as a product to work on. Null before its first field. */
export function surveyProduct(world: WorldState, v: Survey, meta: { createdBy: string, createdTick: number }): DataProduct<SurveyData> | null {
  const n = fieldsTaken(world, v)
  if (!n) return null
  return makeProduct<SurveyData>(KIND.SURVEY, {
    survey: v.id, structureId: v.structureId, instrumentId: v.instrumentId, filters: [...v.filters], exposure: v.exposure, across: v.across,
    fields: Uint16Array.from(v.done.slice(0, n)),
  }, { stage: { name: 'survey', version: '1', params: { id: v.id, filters: v.filters, exposure: v.exposure, across: v.across } }, ...meta })
}

/** Pixels on a side of a survey's maps: a part, in its middle, of the grid that the sky's matter is made on (sky/structure.ts). */
export const mapSize = (across: number) => 2 * Math.ceil((across * FIELD_STEP * Math.PI) / 180 / GRID.pixel / 2)
