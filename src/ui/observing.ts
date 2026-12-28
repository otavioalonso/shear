import { useMemo, useState } from 'react'
import { instruments } from '../content/registry'
import { DEG } from '../sim/astro/constants'
import { radecToVector } from '../sim/astro/frames'
import { julianDate } from '../sim/astro/time'
import { SIM_DT } from '../sim/player'
import { fieldWidth } from '../sim/optics/instrument'
import type { Survey } from '../sim/survey'
import { altitudeAt, bodyOf, canOperate, fieldsTaken, worldTime, type WorldState } from '../sim/world'
import { game } from '../scene/game'
import { mosaicFields, nearbyStars } from './targets'
import { useTick } from './useUi'

/** Where a telescope is to point, ICRS deg; `name` if it is one of the marked targets. */
export interface Aim { ra: number, dec: number, name?: string }

/** Something with a name to point at. */
export interface Mark extends Aim { name: string, label: string, /** An exposure to begin with, s. */ exposure?: number, /** A cluster of galaxies? */ cluster?: boolean }

/** Telescopes stop here, deg above the horizon (sim/world.ts, 'observe'). */
export const LOWEST = 5

/** Your telescopes that can be driven from the consoles of this building, its own first. */
export function telescopesAt(world: WorldState, structureId: string): string[] {
  return Object.values(world.structures)
    .filter(s => s.kind === 'telescope' && s.owner === game.localId && canOperate(world, s, game.localId))
    .map(s => s.id).sort((a, b) => Number(b === structureId) - Number(a === structureId))
}

/** Altitude of an aim over this telescope's horizon, and its distance from the Sun, deg. */
export function limits(world: WorldState, scope: string, aim: Aim): { alt: number, sun: number } {
  const s = world.structures[scope], body = bodyOf(world, s.bodyId)
  const dir = radecToVector(aim.ra * DEG, aim.dec * DEG).applyMatrix3(body.icrsToInertial)
  return {
    alt: altitudeAt(body, worldTime(world), s.site, aim.ra, aim.dec),
    sun: Math.acos(Math.max(-1, Math.min(1, dir.dot(game.sunDir)))) / DEG,
  }
}

/** What a telescope is doing: the exposure under way or slewed to, and how many more are queued behind it. */
export function telescopeStatus(world: WorldState, scope: string): { text: string, busy: boolean } {
  const jobs = Object.values(world.jobs).filter(j => j.structureId === scope && j.endTick > world.tick).sort((a, b) => a.startTick - b.startTick)
  const j = jobs[0]
  if (!j) return { text: 'Ready.', busy: false }
  const more = jobs.length > 1 ? `, ${jobs.length - 1} more after it` : ''
  if (j.survey) return { busy: true, text: surveyStatus(world, world.surveys[j.survey]) }
  const what = `${j.request.frame}${j.request.filter ? ` in ${j.request.filter}` : ''}`
  return {
    busy: true,
    text: world.tick < j.startTick ? `Turning to the target: ${((j.startTick - world.tick) * SIM_DT).toFixed(0)} s, then ${what}${more}.`
      : `Exposing ${what}: ${((j.endTick - world.tick) * SIM_DT).toFixed(0)} s left${more}.`,
  }
}

/** How a survey gets on, for a status line. */
export function surveyStatus(world: WorldState, v: Survey): string {
  const job = world.jobs[`${v.id}.now`], all = v.across ** 2, n = fieldsTaken(world, v)
  if (job && job.endTick > world.tick) return `Survey: field ${n + 1} of ${all}, ${hours((job.endTick - world.tick) * SIM_DT)} left on it.`
  return v.running ? `Survey: ${n} of ${all} fields; the next ones rise in ${hours(Math.max(0, v.wake - world.tick) * SIM_DT)}.` : `Survey: ${n} of ${all} fields.`
}

/** Where this telescope last took a science frame, if that is still up: coming back to a field is the usual thing. */
function lastAim(world: WorldState, scope: string): Aim | null {
  const last = Object.values(world.jobs).filter(j => j.structureId === scope && !j.survey && j.request.frame === 'science')
    .sort((a, b) => b.startTick - a.startTick)[0]
  if (!last) return null
  const { ra, dec, target } = last.request, s = world.structures[scope]
  return altitudeAt(bodyOf(world, s.bodyId), worldTime(world), s.site, ra, dec) < LOWEST ? null : { ra, dec, name: target }
}

/**
 * The state of observing from a console, shared by its two monitors: which
 * telescope, and where it is to point (SkyChart.tsx on the left, the
 * camera's controls in TelescopePanel.tsx on the right).
 */
export function useObserving(structureId: string) {
  useTick(500)
  const world = game.runner!.world
  const scopes = telescopesAt(world, structureId)
  const [picked, setScope] = useState<string | null>(null)
  const scope = picked && scopes.includes(picked) ? picked : scopes[0]
  const instrument = instruments.get(world.structures[scope]?.instrumentId ?? '')
  // What can be pointed at by name changes as the sky turns: worked out again every few minutes of world time.
  const when = Math.floor(worldTime(world) / 300), sky = game.sky
  const marks = useMemo<Mark[]>(() => {
    if (!scope || !instrument || !sky) return []
    if (instrument.chips) {
      return mosaicFields(world, scope).map(f => ({ name: f.name, ra: f.ra, dec: f.dec, cluster: f.cluster, label: `${f.name}, ${f.note}${f.rises > 0 ? ` (up in ${hours(f.rises)})` : ''}` }))
    }
    return nearbyStars(sky, julianDate(world.universe.epochJD, worldTime(world)), instrument)
      .map(s => ({ name: s.id, ra: s.ra, dec: s.dec, label: s.label, exposure: s.exposure }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [world, scope, instrument, sky, when])
  const [aims, setAims] = useState<Record<string, Aim>>(() => Object.fromEntries(scopes.flatMap(id => {
    const a = lastAim(world, id)
    return a ? [[id, a]] : []
  })))
  const aim: Aim | null = aims[scope] ?? (instrument?.chips ? marks[0] ?? null : null)
  const setAim = (a: Aim) => setAims(all => ({ ...all, [scope]: a }))
  /** Width of the camera's field on the sky, arcmin. */
  const field = instrument ? fieldWidth(instrument) : 0
  return { world, scopes, scope, setScope, instrument, marks, aim, setAim, field }
}
export type Observing = ReturnType<typeof useObserving>

export const hours = (s: number) => (s < 5400 ? `${Math.max(1, Math.round(s / 60))} min` : `${(s / 3600).toFixed(1)} h`)
