import { Vector3 } from 'three'
import { corotatingVelocity, getBody, ground, toBodyFixed, toInertial, type Body, type BodyParams } from './body'
import { HOME_TERRAIN } from './home-terrain'
import { ASTEROID_PARAMS, UNIVERSE_DEFAULTS } from './asteroid'
import { radecToVector } from './astro/frames'
import { DAY, DEG } from './astro/constants'
import {
  PLAYER_PARAMS, SIM_DT, buildingSupport, createPlayer, sanitizeInput, stepPlayer, type PlayerInput, type PlayerState,
} from './player'
import type { OpticsState } from './optics/condition'
import { planSlew, pointingAt, type Pointing, type Slew } from './mount'
import { DERELICT_CAMERAS, DERELICT_ID, MOSAIC_INSTRUMENT, MOSAIC_REQUIRES, placeSmallDome } from './derelict'
import { FIXTURE_REACH, TELESCOPE_REACH, buildObservatory, cameraCrate, outerRadius, roomAt, toFixed, type Building } from './observatory'
import { MAX_TARGETS, MAX_VISITS, SUN_AVOIDANCE, clearOfSun, gapAfter, nextUp, nextVisit, type Programme, type ProgrammeTarget } from './programme'
import { SURVEY_SIZES, SURVEY_SLEW, fieldPointing, nextField, type Survey } from './survey'
import { cleanBoard, newRun, type Board } from './circuit'
import { NOTHING, cleanPlan, lay, touch } from './tiles'
import { flyPack, launch, senseLone, senseWorn } from './lone-pack'
import { PACK_AHEAD, PACK_REACH, benchPack, newPack, packPosition, runTiles, type Pack } from './pack'
import { isFiniteVec3, load, store, type Vec3 } from './vec'

/**
 * The whole simulation as plain data. A facility, a client, a save file and
 * a test all hold the same thing, and it serialises to JSON unchanged.
 *
 * Time is a tick count at the fixed step SIM_DT; world time t = tick * SIM_DT
 * seconds after the universe's epoch. The world changes only through
 * stepWorld(world, inputs, commands), one tick at a time, so the same world
 * plus the same inputs and commands gives the same result (on the same
 * JavaScript engine; across engines, transcendental functions may differ in
 * the last bit, which is why multiplayer uses an authority rather than
 * lockstep, see docs/game-design.md).
 */
export interface WorldState {
  schema: number
  tick: number
  universe: Universe
  bodies: Record<string, BodyParams>
  players: Record<string, PlayerState>
  /** Each player's jetpack, on their back or on the ground (pack.ts). */
  packs: Record<string, Pack>
  structures: Record<string, Structure>
  /** Things that lie about and can be carried off. */
  things: Record<string, Thing>
  jobs: Record<string, Job>
  /** Observing programmes under way (programme.ts). */
  programmes: Record<string, Programme>
  /** Great surveys, under way, stopped or done (survey.ts). */
  surveys: Record<string, Survey>
  /** Campaign steps each player has completed: player → campaign → step ids. */
  progress: Record<string, Record<string, string[]>>
  /** Knowledge each player holds (ids of the knowledge graph). */
  knowledge: Record<string, string[]>
}

export interface Universe {
  /** Seed of everything simulated (faint stars, noise, later galaxies and the hidden cosmology). */
  seed: string
  /** Julian date of world time 0. */
  epochJD: number
}

/** Something built on a body: a telescope, later mines, fabricators, antennas. */
export interface Structure {
  id: string
  kind: string            // e.g. 'telescope'
  owner: string           // player id, or NOBODY for an abandoned structure anyone may claim
  bodyId: string
  site: Vec3              // body-fixed position on the surface
  instrumentId?: string   // for telescopes: which instrument is on it (content/instruments)
  /** Every instrument there is for it, the one on it included; it can be changed by hand (absent: just the one). */
  cameras?: string[]
  /** For telescopes that can get dirty and out of focus (absent: perfect optics). */
  condition?: TelescopeCondition
  /** A building that goes with it: walls to walk between, a control room (observatory.ts). */
  building?: Building
  /** Knowledge a player needs before they can claim it. */
  requires?: string[]
}

/** Something small enough to carry: a camera's chip, for now. */
export interface Thing {
  id: string
  kind: 'chip'
  bodyId: string
  /** Where it lies, body-fixed (where it was found, once somebody has it). */
  p: Vec3
  /** Whose it is, once it is in their hands. */
  owner?: string
}

/** The owner of a structure nobody has claimed. */
export const NOBODY = ''

/**
 * The state of a telescope's optics. The focuser reading is what its owner
 * sees; where best focus lies is part of the world (as the truth always
 * is) but the game never shows it: the player measures it (focus curve).
 */
export interface TelescopeCondition {
  dust: number            // fraction of the aperture area covered, 0..1
  focuser: number         // mm, the focuser's reading
  bestFocus: number       // mm, the reading where stars are sharpest
}

/** Range of a focuser's travel, mm. */
export const FOCUSER_RANGE = [0, 25] as const

/** A scheduled piece of work with a known end, e.g. an exposure. */
export interface Job {
  id: string
  kind: 'observation'
  owner: string
  structureId: string
  /** The instrument that was on the telescope. */
  instrumentId?: string
  request: ObservationRequest
  startTick: number
  endTick: number
  /** The telescope's optics when the exposure started (telescopes with a condition). */
  optics?: OpticsState
  /** The telescope's and dome's turn to the target, just before startTick (telescopes in a dome). */
  slew?: Slew
  /** The programme it belongs to, if any. */
  programme?: string
  /** The survey whose present field this is, all filters in one: it only shows what the telescope is doing. */
  survey?: string
}

/**
 * What an observation asks for. The resulting image is a pure function of
 * the universe, the instrument, the site and this request, so any client can
 * compute it, and any other can check it (sim/optics/synthesize.ts).
 */
export interface ObservationRequest {
  /** 'calibration': CALIBRATION_FRAMES bias frames, then as many flats, in one go. */
  frame: 'science' | 'bias' | 'dark' | 'flat' | 'calibration'
  exposure: number      // s
  ra: number            // deg, ICRS, of the field centre
  dec: number           // deg
  rotation: number      // deg, position angle of the detector's +y axis, east of north
  /** What the observer calls the field, e.g. a star's name (a label only). */
  target?: string
  /** The filter in the beam, for a camera with a filter wheel. */
  filter?: string
  /** Only so many pixels on a side, in the middle of a mosaic's first chip, are read out; ra and dec are of the middle of those. */
  window?: number
}

/** Bias frames, and flats, in a calibration set. */
export const CALIBRATION_FRAMES = 5
/** s: to read the detectors out, and meanwhile turn the filter wheel, between the frames of a sequence. As long as DECam takes (Flaugher et al. 2015). */
export const READOUT = 20
/** Filters a sequence may have. */
const MAX_FILTERS = 6

/**
 * A science exposure through a filter wheel is taken in this many equal
 * parts: no magnetic field and hardly any air shield this world, and a cosmic
 * ray strikes every square centimetre four times a second. What is in one
 * part and not in the others is not a star. (Hubble's cameras do the same.)
 */
export const SPLITS = 3

/** How long a request keeps the shutter and electronics busy, s. */
export const durationOf = (r: ObservationRequest) => (r.frame === 'calibration' ? CALIBRATION_FRAMES * (r.exposure + 2 * READOUT)
  : r.frame === 'science' && r.filter ? r.exposure + (SPLITS - 1) * READOUT : r.exposure)

/** Discrete, validated changes to the world (unlike per-tick movement input). */
export type Command =
  /** With `filters`: one exposure in each, one after another, as jobs `id.filter`. */
  | { type: 'observe', player: string, id: string, structureId: string, request: ObservationRequest, filters?: string[] }
  | { type: 'complete-step', player: string, campaignId: string, stepId: string }
  | { type: 'learn', player: string, knowledgeId: string }
  /**
   * Skip ahead in time while everyone rests on the ground (see skipAhead).
   * It is exact whoever asks; in a shared world the facility decides whether
   * to allow it at all (docs/game-design.md, 11.3).
   */
  | { type: 'wait', player: string, seconds: number }
  /** Take over an abandoned structure; you must be standing next to it, or in its building. */
  | { type: 'claim', player: string, structureId: string }
  /** Clean the dust off your telescope's optics; next to it. */
  | { type: 'clean', player: string, structureId: string }
  /** Turn your telescope's focuser to a reading (mm); next to it, or from its powered control room. */
  | { type: 'focus', player: string, structureId: string, position: number }
  /** Take the camera off your telescope and put another of its cameras on, by hand, with the crane; at the telescope. */
  | { type: 'mount-camera', player: string, structureId: string, instrumentId: string }
  /** Throw the main breaker of your structure's building; at the breaker panel. */
  | { type: 'power', player: string, structureId: string }
  /** Set your telescope to visit each target `visits` times, `interval` seconds apart on average, on its own. */
  | {
    type: 'programme', player: string, id: string, structureId: string,
    targets: ProgrammeTarget[], visits: number, interval: number,
  }
  /** End a programme early; exposures already started are kept. */
  | { type: 'stop-programme', player: string, id: string }
  /** Set the mosaic camera to survey a square of the patch, `across` fields on a side; or, with the id of a survey of yours, go on with that one. */
  | { type: 'survey', player: string, id: string, structureId: string, filters: string[], exposure: number, across: number }
  /** Stop a survey; the fields taken are kept, and it can be taken up again. */
  | { type: 'stop-survey', player: string, id: string }
  /** Put your jetpack down in front of you; pick it up again; and, while it is down and you are by it, change its board. */
  | { type: 'drop-pack', player: string }
  | { type: 'take-pack', player: string }
  /** Its tiles (tiles.ts): lay others, touch a pad, send it off to follow them, call it back to where it set out. */
  | { type: 'lay-tiles', player: string, plan: string }
  | { type: 'touch-pad', player: string, pad: 'start' | 'tap' }
  | { type: 'send-pack', player: string }
  | { type: 'return-pack', player: string }
  | { type: 'rewire', player: string, board: Board }
  /** A way down for whoever's jetpack will not bring them: set down on the ground below them. */
  | { type: 'rescue', player: string }

export type CommandResult = { ok: true } | { ok: false, error: string }

export const WORLD_SCHEMA = 11

export type Inputs = Record<string, Partial<PlayerInput> | undefined>

export function createWorld(bodies: BodyParams[], universe: Universe = UNIVERSE_DEFAULTS): WorldState {
  return {
    schema: WORLD_SCHEMA,
    tick: 0,
    universe: { ...universe },
    bodies: Object.fromEntries(bodies.map(b => [b.id, b])),
    players: {},
    packs: {},
    structures: {},
    things: {},
    jobs: {},
    programmes: {},
    surveys: {},
    progress: {},
    knowledge: {},
  }
}

export function worldTime(world: WorldState): number {
  return world.tick * SIM_DT
}

export function bodyOf(world: WorldState, bodyId: string): Body {
  const params = world.bodies[bodyId]
  if (!params) throw new Error(`unknown body ${bodyId}`)
  return getBody(params)
}

/** Add a player standing on the ground below `direction` (body-fixed). */
export function addPlayer(world: WorldState, id: string, bodyId: string, direction: Readonly<Vec3>): PlayerState {
  if (world.players[id]) throw new Error(`player ${id} already exists`)
  const player = createPlayer(id, bodyOf(world, bodyId), direction, worldTime(world))
  world.players[id] = player
  world.packs[id] = newPack()
  return player
}

export function removePlayer(world: WorldState, id: string): void {
  delete world.players[id]
  delete world.packs[id]
}

/**
 * Advance the world by one tick: apply the commands (in order; invalid ones
 * are refused and change nothing), then step every player in id order with
 * its sanitised input (a player with no input this tick coasts or stands).
 */
export function stepWorld(world: WorldState, inputs: Inputs = {}, commands: readonly Command[] = []): CommandResult[] {
  const results = commands.map(c => applyCommand(world, c))
  const t = worldTime(world)
  for (const id of Object.keys(world.players).sort()) {
    const player = world.players[id], pack = world.packs[id], input = sanitizeInput(inputs[id], player)
    // Nobody kneels at a jetpack that is not there.
    if (input.hold && !(pack?.down && nearPack(world, id))) delete input.hold
    const body = bodyOf(world, player.bodyId), buildings = buildingsOn(world, player.bodyId), slit = (b: Building) => domeSlit(world, b)
    if (pack) {
      // Its tiles run while it is off on its own, while you kneel at it, and on your back while the switch on your wrist is on.
      const on = !!pack.out || (pack.down ? !!input.hold : !!input.wrist)
      const closes = runTiles(pack, on, () => (pack.out ? senseLone(pack, body, t, buildings, slit)
        : pack.down ? { ...NOTHING, ground: true } : senseWorn(player, body, t, buildings, slit)))
      if (closes && pack.out) grab(world, pack, player.bodyId)
      if (pack.out) flyPack(pack, body, t, SIM_DT, buildings, slit)
      else if (pack.down) benchPack(pack, input.hold ? input : null, SIM_DT)
    }
    stepPlayer(player, input, body, t, SIM_DT, undefined, buildings, slit, pack)
  }
  runProgrammes(world, world.tick + 1)
  runSurveys(world, world.tick + 1)
  world.tick++
  return results
}

/** m: how far from its middle a lone jetpack's claw reaches: to what lies under it once it feels the ground. */
export const CLAW_REACH = 1.7
/** The claw closes: on the nearest thing in reach that nobody has. */
function grab(world: WorldState, pack: Pack, bodyId: string): void {
  if (pack.holds) return
  const at = toBodyFixed(bodyOf(world, bodyId), worldTime(world), load(pack.out!.pos)), taken = new Set(Object.values(world.packs).map(p => p.holds))
  let least = CLAW_REACH
  for (const id of Object.keys(world.things).sort()) {
    const x = world.things[id], d = at.distanceTo(load(x.p))
    if (x.bodyId === bodyId && x.owner === undefined && !taken.has(id) && d <= least) { least = d; pack.holds = id }
  }
}
/** What it holds is yours, if you can reach it; else it slips from the claw, back to where it lay. */
function handOver(world: WorldState, playerId: string): void {
  const pack = world.packs[playerId], thing = pack.holds && world.things[pack.holds]
  if (thing && nearPack(world, playerId)) thing.owner = playerId
  delete pack.holds
}

/** Is this player's jetpack within their reach, and not on their back? */
export function nearPack(world: WorldState, playerId: string): boolean {
  const p = world.players[playerId], pack = world.packs[playerId]
  const at = p && pack && packPosition(pack, bodyOf(world, p.bodyId), worldTime(world))
  return !!at && at.distanceTo(load(p.pos)) <= PACK_REACH
}

/** The buildings on a body, in id order. */
export function buildingsOn(world: WorldState, bodyId: string): Building[] {
  return Object.keys(world.structures).sort().map(k => world.structures[k])
    .filter(s => s.bodyId === bodyId && s.building).map(s => s.building!)
}

/** Which room of this structure's building the player is in, if any. */
export function roomOf(world: WorldState, s: Structure, playerId: string): 'control' | 'dome' | null {
  const p = world.players[playerId]
  if (!p || !s.building || p.bodyId !== s.bodyId) return null
  return roomAt(s.building, toBodyFixed(bodyOf(world, s.bodyId), worldTime(world), load(p.pos)))
}
export const isIndoors = (world: WorldState, s: Structure, playerId: string) => roomOf(world, s, playerId) !== null

/** Where a telescope in a dome points at time t (now if absent), and its dome; null for one without a dome. */
export function pointingOf(world: WorldState, s: Structure, t = worldTime(world)): Pointing | null {
  if (!s.building?.dome) return null
  const jobs = Object.values(world.jobs).filter(j => j.structureId === s.id)
  return pointingAt(bodyOf(world, s.bodyId), s.building, jobs, t, SIM_DT)
}

function domeSlit(world: WorldState, b: Building): number {
  const s = Object.values(world.structures).find(x => x.building === b)
  return (s && pointingOf(world, s)?.slit) ?? 0
}

/** Can this player lay hands on the telescope: next to it, or, in an observatory, on the observing floor by its mount? */
export function atTelescope(world: WorldState, s: Structure, playerId: string): boolean {
  const p = world.players[playerId]
  if (!p || p.bodyId !== s.bodyId) return false
  const f = s.building?.fixtures.find(x => x.kind === 'telescope')
  if (!s.building || !f) return structurePosition(world, s).distanceTo(load(p.pos)) <= REACH
  const at = toInertial(bodyOf(world, s.bodyId), worldTime(world), toFixed(s.building, f.p))
  return at.distanceTo(load(p.pos)) <= TELESCOPE_REACH
}

/** Is this player at the structure: by it, or anywhere in its building or at the door? */
export function atSite(world: WorldState, s: Structure, playerId: string): boolean {
  const p = world.players[playerId]
  if (!p || p.bodyId !== s.bodyId) return false
  return structurePosition(world, s).distanceTo(load(p.pos)) <= (s.building ? outerRadius(s.building) + 8 : REACH)
}

/** m: buildings this near each other share cables: from one's consoles you can drive the other's telescope. */
const SITE_RADIUS = 300

/** Can this player drive the telescope from where they are: in its building, or in another of theirs on the same site, with power in both? */
export function canOperate(world: WorldState, s: Structure, playerId: string): boolean {
  if (!s.building?.powered) return false
  return Object.values(world.structures).some(o => o.building?.powered && o.owner === playerId && o.bodyId === s.bodyId
    && load(o.site).distanceTo(load(s.site)) <= SITE_RADIUS && isIndoors(world, o, playerId))
}

// --- Commands ----------------------------------------------------------------

const ID_RE = /^[\w:.-]{1,80}$/
/** m: how close you must stand to work on a structure by hand (one without a building). */
export const REACH = 15

/** The altitude (deg) of an ICRS direction above the local horizon of a body-fixed site, at time t. */
export function altitudeAt(body: Body, t: number, site: Readonly<Vec3>, ra: number, dec: number): number {
  const target = radecToVector(ra * DEG, dec * DEG).applyMatrix3(body.icrsToInertial)
  const up = toInertial(body, t, load(site)).normalize()
  return Math.asin(Math.max(-1, Math.min(1, target.dot(up)))) / DEG
}

export function applyCommand(world: WorldState, cmd: Command): CommandResult {
  const fail = (error: string): CommandResult => ({ ok: false, error })
  const player = world.players[cmd.player]
  if (!player) return fail('unknown player')
  const t = worldTime(world)

  switch (cmd.type) {
    case 'observe': {
      if (!ID_RE.test(cmd.id) || world.jobs[cmd.id]) return fail('bad or taken id')
      const s = world.structures[cmd.structureId]
      if (!s || s.kind !== 'telescope') return fail('no such telescope')
      if (s.owner !== cmd.player) return fail('not your telescope')
      if (s.building && !s.building.powered) return fail('no power: throw the main breaker')
      const r = cmd.request
      const frames = ['science', 'bias', 'dark', 'flat', 'calibration']
      if (!frames.includes(r?.frame) || !(r.exposure >= 0 && r.exposure <= 3600)
        || ![r.ra, r.dec, r.rotation].every(Number.isFinite) || Math.abs(r.dec) > 90) {
        return fail('bad request')
      }
      const { filters } = cmd
      if (r.filter !== undefined && !ID_RE.test(r.filter)) return fail('bad filter')
      if (filters !== undefined && !(Array.isArray(filters) && filters.length >= 1 && filters.length <= MAX_FILTERS
        && new Set(filters).size === filters.length && filters.every(f => typeof f === 'string' && ID_RE.test(`${cmd.id}.${f}`)))) return fail('bad filters')
      // The mosaic has a filter wheel and makes its own calibration sets; the old camera has one filter, fixed.
      const wheel = s.instrumentId === MOSAIC_INSTRUMENT
      if (wheel !== (filters !== undefined || r.filter !== undefined)) return fail(wheel ? 'choose a filter' : 'this camera has only one filter')
      if (wheel !== (r.frame === 'calibration') && r.frame !== 'science') return fail(wheel ? 'this camera takes its bias and flats together' : 'this camera takes bias and flats one by one')
      if (r.frame === 'science' || r.frame === 'flat' || r.frame === 'calibration') {
        if (r.exposure <= 0) return fail('exposure must be positive')
      }
      if (r.frame === 'science') {
        const body = bodyOf(world, s.bodyId)
        if (altitudeAt(body, t, s.site, r.ra, r.dec) < 5) return fail('target below the horizon')
        const last = t + (filters?.length ?? 1) * (r.exposure + SPLITS * READOUT)
        if (filters && altitudeAt(body, last, s.site, r.ra, r.dec) < 5) return fail('it sets before the last filter')
        if (!clearOfSun(body, world.universe.epochJD, t, r.ra, r.dec)) return fail(`too close to the Sun (keep ${SUN_AVOIDANCE}° away)`)
      }
      if (surveying(world, s)) return fail('it is at work on the survey: stop that first')
      // Only one exposure at a time per telescope.
      for (const j of Object.values(world.jobs)) {
        if (j.structureId === s.id && j.endTick > world.tick) return fail('telescope busy')
      }
      if (!filters) {
        startExposure(world, s, cmd.id, cmd.player, r, world.tick)
        return { ok: true }
      }
      let tick = world.tick
      for (const filter of filters) {
        const id = `${cmd.id}.${filter}`
        startExposure(world, s, id, cmd.player, { ...r, filter }, tick)
        tick = world.jobs[id].endTick + Math.ceil(READOUT / SIM_DT)
      }
      return { ok: true }
    }
    case 'programme': {
      if (!ID_RE.test(cmd.id) || cmd.id.length > 60 || world.programmes[cmd.id]) return fail('bad or taken id')
      const s = world.structures[cmd.structureId]
      if (!s || s.kind !== 'telescope') return fail('no such telescope')
      if (s.owner !== cmd.player) return fail('not your telescope')
      if (s.building && !s.building.powered) return fail('no power: throw the main breaker')
      if (s.instrumentId === MOSAIC_INSTRUMENT) return fail('programmes need the old camera: mount it first')
      if (Object.values(world.programmes).some(p => p.structureId === s.id)) return fail('it is already running a programme')
      const { targets, visits, interval } = cmd
      if (!Array.isArray(targets) || !targets.length || targets.length > MAX_TARGETS) return fail(`choose 1 to ${MAX_TARGETS} targets`)
      if (!Number.isInteger(visits) || visits < 1 || visits > MAX_VISITS) return fail(`choose 1 to ${MAX_VISITS} visits`)
      if (!(interval >= 60 && interval <= MAX_WAIT)) return fail('bad interval')
      const body = bodyOf(world, s.bodyId)
      for (const g of targets) {
        if (typeof g?.name !== 'string' || !g.name || g.name.length > 40 || ![g.ra, g.dec].every(Number.isFinite) || Math.abs(g.dec) > 90
          || !(g.exposure > 0 && g.exposure <= 3600)) return fail('bad target')
        if (nextUp(body, s.site, g.ra, g.dec, t, g.exposure) === null) return fail(`${g.name} never rises high enough here`)
        if (!clearOfSun(body, world.universe.epochJD, t, g.ra, g.dec)) return fail(`${g.name} is too close to the Sun`)
      }
      world.programmes[cmd.id] = {
        id: cmd.id, owner: cmd.player, structureId: s.id, visits, interval, wake: world.tick,
        targets: targets.map(g => ({ name: g.name, ra: g.ra, dec: g.dec, exposure: g.exposure, done: 0, next: world.tick })),
      }
      return { ok: true }
    }
    case 'stop-programme': {
      const p = world.programmes[cmd.id]
      if (!p) return fail('no such programme')
      if (p.owner !== cmd.player) return fail('not yours')
      delete world.programmes[cmd.id]
      return { ok: true }
    }
    case 'survey': {
      if (!ID_RE.test(cmd.id) || cmd.id.length > 60) return fail('bad id')
      const s = world.structures[cmd.structureId]
      if (!s || s.kind !== 'telescope') return fail('no such telescope')
      if (s.owner !== cmd.player) return fail('not your telescope')
      if (s.building && !s.building.powered) return fail('no power: throw the main breaker')
      if (s.instrumentId !== MOSAIC_INSTRUMENT) return fail('a survey needs the mosaic camera')
      if (surveying(world, s)) return fail('it is at work on a survey already')
      if (Object.values(world.programmes).some(p => p.structureId === s.id)) return fail('it is running a programme')
      if (Object.values(world.jobs).some(j => j.structureId === s.id && j.endTick > world.tick)) return fail('telescope busy')
      const old = world.surveys[cmd.id]
      if (old) {
        if (old.owner !== cmd.player || old.structureId !== s.id) return fail('not yours')
        if (old.done.length >= old.across ** 2) return fail('it is done')
        old.running = true; old.wake = world.tick
        return { ok: true }
      }
      const { filters, exposure, across } = cmd
      if (!Array.isArray(filters) || !filters.length || filters.length > MAX_FILTERS || new Set(filters).size !== filters.length
        || !filters.every(f => typeof f === 'string' && ID_RE.test(f))) return fail('bad filters')
      if (!(exposure >= 60 && exposure <= 1800)) return fail('expose for 60 to 1800 s')
      if (!(SURVEY_SIZES as readonly number[]).includes(across)) return fail('bad size')
      const middle = fieldPointing(1, 0)
      // The Sun creeps past the patch by a degree or two an Earth year: near enough to look once.
      if (!clearOfSun(bodyOf(world, s.bodyId), world.universe.epochJD, t, middle.ra, middle.dec)) return fail('the Sun is too close to that part of the sky')
      world.surveys[cmd.id] = { id: cmd.id, owner: cmd.player, structureId: s.id, instrumentId: s.instrumentId, filters: [...filters], exposure, across, done: [], running: true, wake: world.tick }
      return { ok: true }
    }
    case 'stop-survey': {
      const v = world.surveys[cmd.id]
      if (!v) return fail('no such survey')
      if (v.owner !== cmd.player) return fail('not yours')
      if (!v.running) return fail('it is not under way')
      v.running = false
      // The field it is in the middle of is not kept.
      const now = world.jobs[`${v.id}.now`]
      if (now && now.endTick > world.tick) {
        v.done.pop()
        now.startTick = Math.min(now.startTick, world.tick)
        now.endTick = world.tick
      }
      return { ok: true }
    }
    case 'power': {
      const s = world.structures[cmd.structureId]
      const breaker = s?.building?.fixtures.find(f => f.kind === 'breaker')
      if (!s || !breaker) return fail('no breaker here')
      if (s.owner !== cmd.player) return fail('not yours')
      const body = bodyOf(world, s.bodyId)
      const at = toInertial(body, t, toFixed(s.building!, breaker.p))
      if (at.distanceTo(load(player.pos)) > FIXTURE_REACH) return fail('too far from the breaker')
      s.building!.powered = true
      return { ok: true }
    }
    case 'mount-camera': {
      const s = world.structures[cmd.structureId]
      if (!s || s.kind !== 'telescope') return fail('no such telescope')
      if (s.owner !== cmd.player) return fail('not yours')
      if (!s.cameras?.includes(cmd.instrumentId)) return fail('no such camera here')
      if (s.instrumentId === cmd.instrumentId) return fail('it is on already')
      if (!atTelescope(world, s, cmd.player)) return fail('too far away')
      if (s.building && !s.building.powered) return fail('no power for the crane')
      if (cmd.instrumentId === MOSAIC_INSTRUMENT && !MOSAIC_REQUIRES.every(k => (world.knowledge[cmd.player] ?? []).includes(k))) {
        return fail('learn the old camera first')
      }
      if (Object.values(world.jobs).some(j => j.structureId === s.id && j.endTick > world.tick)) return fail('telescope busy')
      if (Object.values(world.programmes).some(p => p.structureId === s.id)) return fail('it is running a programme')
      if (surveying(world, s)) return fail('it is at work on the survey: stop that first')
      s.instrumentId = cmd.instrumentId
      return { ok: true }
    }
    case 'claim':
    case 'clean':
    case 'focus': {
      const s = world.structures[cmd.structureId]
      if (!s) return fail('no such structure')
      // Claiming takes the whole site: standing in the building, or at its door, will do.
      const near = cmd.type === 'claim' ? atSite(world, s, cmd.player) : atTelescope(world, s, cmd.player)
      // The focuser is motorised: its control room can drive it too, once it has power.
      const remote = cmd.type === 'focus' && canOperate(world, s, cmd.player)
      if (!near && !remote) return fail('too far away')
      if (cmd.type === 'claim') {
        if (s.owner !== NOBODY) return fail('already claimed')
        const known = world.knowledge[cmd.player] ?? []
        if (!(s.requires ?? []).every(k => known.includes(k))) return fail('it is locked')
        s.owner = cmd.player
        return { ok: true }
      }
      if (s.owner !== cmd.player) return fail('not yours')
      if (!s.condition) return fail('nothing to adjust')
      if (surveying(world, s)) return fail('it is at work on the survey: stop that first')
      for (const j of Object.values(world.jobs)) {
        if (j.structureId === s.id && j.endTick > world.tick) return fail('telescope busy')
      }
      if (cmd.type === 'clean') {
        s.condition.dust = 0
        return { ok: true }
      }
      if (!(cmd.position >= FOCUSER_RANGE[0] && cmd.position <= FOCUSER_RANGE[1])) {
        return fail(`focuser runs from ${FOCUSER_RANGE[0]} to ${FOCUSER_RANGE[1]} mm`)
      }
      s.condition.focuser = cmd.position
      return { ok: true }
    }
    case 'complete-step': {
      if (!ID_RE.test(cmd.campaignId) || !ID_RE.test(cmd.stepId)) return fail('bad id')
      const byCampaign = (world.progress[cmd.player] ??= {})
      const steps = (byCampaign[cmd.campaignId] ??= [])
      if (!steps.includes(cmd.stepId)) steps.push(cmd.stepId)
      return { ok: true }
    }
    case 'learn': {
      if (!ID_RE.test(cmd.knowledgeId)) return fail('bad id')
      const known = (world.knowledge[cmd.player] ??= [])
      if (!known.includes(cmd.knowledgeId)) known.push(cmd.knowledgeId)
      return { ok: true }
    }
    case 'drop-pack': {
      const pack = world.packs[cmd.player]
      if (!pack || pack.down || pack.out) return fail('you are not wearing it')
      const body = bodyOf(world, player.bodyId), pos = load(player.pos)
      const speed = load(player.vel).sub(corotatingVelocity(body, pos)).length()
      if (!player.grounded || speed > PLAYER_PARAMS.walkSpeed + 1) return fail('stand on the ground first')
      const at = toBodyFixed(body, t, pos), up = at.clone().normalize(), facing = toBodyFixed(body, t, load(player.heading))
      facing.addScaledVector(up, -facing.dot(up)).normalize()
      const buildings = buildingsOn(world, player.bodyId), slit = (b: Building) => domeSlit(world, b), { radius, contactTolerance } = PLAYER_PARAMS
      const floor = buildings.some(b => roomAt(b, at)) || buildingSupport(pos, body, t, buildings, slit, radius + contactTolerance)
      at.addScaledVector(facing, PACK_AHEAD)
      // On a floor, level with your feet, if it goes on that far; outside, on the ground there, whatever its slope.
      if (floor) {
        at.addScaledVector(up, 0.3 - radius)
        if (!buildingSupport(toInertial(body, t, at, pos), body, t, buildings, slit, 0.3 + contactTolerance)) return fail('nothing there for it to stand on')
        at.addScaledVector(up, -0.3)
      }
      else at.copy(body.terrain.surfacePoint(at.x, at.y, at.z))
      pack.down = { p: store(at, [0, 0, 0]), facing: store(facing.negate(), [0, 0, 0]) }
      return { ok: true }
    }
    case 'take-pack': {
      const pack = world.packs[cmd.player]
      if (!pack?.down && !pack?.out) return fail('it is on your back')
      if (!nearPack(world, cmd.player)) return fail('too far away')
      handOver(world, cmd.player)
      runTiles(pack, false, () => NOTHING)
      delete pack.down
      delete pack.out
      return { ok: true }
    }
    case 'lay-tiles': {
      const pack = world.packs[cmd.player], plan = cleanPlan(cmd.plan)
      if (!pack?.down || !nearPack(world, cmd.player)) return fail('put it down in front of you first')
      if (!plan) return fail('that is no sheet of tiles')
      lay(pack.tiles, plan)
      return { ok: true }
    }
    case 'touch-pad': {
      const pack = world.packs[cmd.player]
      if (!pack?.tiles.on || (cmd.pad !== 'start' && cmd.pad !== 'tap')) return fail('its tiles lie still')
      touch(pack.tiles, cmd.pad)
      return { ok: true }
    }
    case 'send-pack': {
      const pack = world.packs[cmd.player]
      if (!pack?.down || !nearPack(world, cmd.player)) return fail('put it down in front of you first')
      launch(pack, bodyOf(world, player.bodyId), t)
      return { ok: true }
    }
    case 'return-pack': {
      const pack = world.packs[cmd.player]
      if (!pack?.out) return fail('it is not away')
      handOver(world, cmd.player)
      runTiles(pack, false, () => NOTHING)
      pack.down = pack.out.from
      delete pack.out
      return { ok: true }
    }
    case 'rescue': {
      if (player.grounded) return fail('you are on the ground')
      const body = bodyOf(world, player.bodyId), at = toBodyFixed(body, t, load(player.pos)).normalize()
      // Not through a roof: beside a building, if one stands there.
      for (const b of buildingsOn(world, player.bodyId)) {
        const o = load(b.origin), d = at.clone().multiplyScalar(o.length()).sub(o)
        if (d.length() < 60) at.copy(o).addScaledVector(d.length() > 1 ? d.normalize() : load(b.x), 60).normalize()
      }
      const { pos, vel, grounded } = createPlayer(player.id, body, store(at, [0, 0, 0]), t)
      Object.assign(player, { pos, vel, grounded })
      delete player.flying
      return { ok: true }
    }
    case 'rewire': {
      const pack = world.packs[cmd.player], board = cleanBoard(cmd.board)
      if (!pack?.down || !nearPack(world, cmd.player)) return fail('put it down in front of you first')
      if (!board) return fail('that is no board')
      // What is left as it was goes on as it was; only parts taken off forget.
      const kept = new Set(board.parts.map(p => p.id)), was = pack.run
      pack.board = board
      pack.run = newRun()
      for (const id of kept) { if (id in was.out) pack.run.out[id] = was.out[id]; if (id in was.mem) pack.run.mem[id] = was.mem[id] }
      return { ok: true }
    }
    case 'wait': {
      if (!(cmd.seconds > 0 && cmd.seconds <= MAX_WAIT)) return fail(`wait between a moment and ${MAX_WAIT / DAY} days`)
      return skipAhead(world, Math.max(1, Math.round(cmd.seconds / SIM_DT)))
    }
  }
}

/**
 * Begin an exposure at `tick`. In a dome, the telescope and dome turn to the
 * target first; the exposure starts when they are there. The optics are
 * recorded as they are now.
 */
function startExposure(world: WorldState, s: Structure, id: string, owner: string, r: ObservationRequest, tick: number, programme?: string): void {
  const t = tick * SIM_DT
  const slew = r.frame === 'science' && s.building?.dome
    ? planSlew(bodyOf(world, s.bodyId), s.building, pointingOf(world, s, t)!.dir, r.ra, r.dec, t) : null
  const startTick = tick + (slew ? Math.ceil(slew.seconds / SIM_DT) : 0)
  world.jobs[id] = {
    id, kind: 'observation', owner, structureId: s.id,
    ...(s.instrumentId ? { instrumentId: s.instrumentId } : {}),
    request: {
      frame: r.frame, exposure: r.exposure, ra: r.ra, dec: r.dec, rotation: r.rotation,
      ...(typeof r.target === 'string' && r.target ? { target: r.target.slice(0, 40) } : {}),
      ...(r.filter !== undefined ? { filter: r.filter } : {}),
    },
    startTick,
    endTick: startTick + Math.max(1, Math.ceil(durationOf(r) / SIM_DT)),
    ...(slew ? { slew } : {}),
    ...(programme ? { programme } : {}),
    ...(s.condition ? {
      optics: {
        dust: s.condition.dust,
        defocus: (s.condition.focuser - s.condition.bestFocus) * 1e-3,
        focuser: s.condition.focuser,
      },
    } : {}),
  }
}

/**
 * Start every programme's exposures that begin before tick `until`, from
 * now on. The same whether called every tick or once for a long jump: each
 * visit starts at the first tick its target is due and up and the telescope
 * free, which depends only on the visits before it.
 */
function runProgrammes(world: WorldState, until: number): void {
  for (const id of Object.keys(world.programmes).sort()) {
    const p = world.programmes[id]
    const s = world.structures[p.structureId]
    if (!s || s.owner !== p.owner) { delete world.programmes[id]; continue }
    const body = bodyOf(world, s.bodyId)
    while (p.wake < until) {
      let free = world.tick
      for (const j of Object.values(world.jobs)) if (j.structureId === s.id) free = Math.max(free, j.endTick)
      const next = nextVisit(body, s.site, world.universe.epochJD, p, free)
      if (!next) { delete world.programmes[id]; break }
      p.wake = next.tick
      if (next.tick >= until) break
      const g = p.targets[next.target]
      g.done++
      g.next = next.tick + Math.round(gapAfter(p.interval, g.done) / SIM_DT)
      startExposure(world, s, `${p.id}.${next.target}.${g.done}`, p.owner,
        { frame: 'science', exposure: g.exposure, ra: g.ra, dec: g.dec, rotation: 0, target: g.name }, next.tick, p.id)
    }
  }
}

/** The survey a telescope is at work on, if any. */
export const surveying = (world: WorldState, s: Structure): Survey | undefined =>
  Object.values(world.surveys).find(v => v.structureId === s.id && v.running)

/** Seconds a survey spends on one field, turning to it included. */
export const fieldTime = (v: Pick<Survey, 'filters' | 'exposure'>) => SURVEY_SLEW + v.filters.length * (v.exposure + SPLITS * READOUT)

/** Fields a survey has finished (the last on its list may be under way). */
export const fieldsTaken = (world: WorldState, v: Survey): number =>
  v.done.length - (v.running && (world.jobs[`${v.id}.now`]?.endTick ?? 0) > world.tick ? 1 : 0)

/** Take every survey's fields that begin before tick `until`; as runProgrammes, the same however the time passes. */
function runSurveys(world: WorldState, until: number): void {
  for (const id of Object.keys(world.surveys).sort()) {
    const v = world.surveys[id]
    if (!v.running || v.wake >= until) continue
    const s = world.structures[v.structureId]
    if (!s || s.owner !== v.owner) { v.running = false; continue }
    const body = bodyOf(world, s.bodyId), taken = new Set(v.done), seconds = fieldTime(v), key = `${id}.now`
    while (v.wake < until) {
      const next = nextField(body, s.site, v, taken, v.wake, seconds)
      if (!next) { v.running = false; break }
      v.wake = next.tick
      if (next.tick >= until) break
      const at = fieldPointing(v.across, next.field), t = next.tick * SIM_DT
      const from = s.building?.dome ? pointingOf(world, s, t)!.dir : null
      taken.add(next.field); v.done.push(next.field)
      const startTick = next.tick + Math.round(SURVEY_SLEW / SIM_DT), endTick = next.tick + Math.round(seconds / SIM_DT)
      world.jobs[key] = {
        id: key, kind: 'observation', owner: v.owner, structureId: s.id, instrumentId: v.instrumentId, survey: id, startTick, endTick,
        request: { frame: 'science', exposure: seconds - SURVEY_SLEW, ...at, target: `field ${next.field + 1}` },
        // It turns there in the time allowed, whatever way it has to go (at most a quarter of a minute, but for the first).
        ...(from ? { slew: { from, seconds: Math.min(SURVEY_SLEW, planSlew(body, s.building!, from, at.ra, at.dec, t).seconds) } } : {}),
      }
      v.wake = endTick
    }
  }
}

// --- Skipping ahead ------------------------------------------------------------

/** Longest single wait, s: a bit over one Earth year (the asteroid's year is about 4.3). */
export const MAX_WAIT = 400 * DAY
/** m/s: slower than this relative to the ground counts as at rest. */
export const REST_SPEED = 0.05

/**
 * Why the world cannot skip ahead now, or null if it can. It can when every
 * player stands on the ground at rest: then nothing in the world changes but
 * the body's rotation and its orbit, both analytic.
 */
export function cannotSkip(world: WorldState): string | null {
  const v = new Vector3(), u = new Vector3(), p = new Vector3()
  for (const id of Object.keys(world.players).sort()) {
    const player = world.players[id]
    if (!player.grounded) return `${id} is not on the ground`
    const body = bodyOf(world, player.bodyId)
    load(player.pos, p)
    v.fromArray(player.vel).sub(corotatingVelocity(body, p, u))
    if (v.length() > REST_SPEED) return `${id} is moving`
  }
  return null
}

/**
 * Jump the world `ticks` ahead in one step, the same as stepping that many
 * ticks with nobody moving, but without the steps.
 *
 * A player at rest on the ground keeps a fixed body-fixed position: their
 * inertial position is that point carried round by the spin, r(t) = R(W(t)) r_fixed,
 * and their velocity the ground's, ω × r. So the jump recomputes each
 * player's inertial position, velocity (keeping any tiny residual velocity
 * relative to the ground, also carried round) and heading from their
 * body-fixed values at the new time. Structures are body-fixed already;
 * programmes start the exposures that fall in the interval, each at its own
 * tick; jobs finish when the clock passes their end tick, and every
 * observation depends only on its own start tick, so they come out the same;
 * the orbit and the Sun are functions of time. Refused (nothing changes)
 * unless every player is at rest on the ground (cannotSkip).
 *
 * Left out: stepping a resting player also lets the integrator settle them by
 * fractions of a millimetre on a slope; the jump does not.
 */
export function skipAhead(world: WorldState, ticks: number): CommandResult {
  if (!Number.isInteger(ticks) || ticks < 1) return { ok: false, error: 'bad number of ticks' }
  const why = cannotSkip(world)
  if (why) return { ok: false, error: `cannot skip ahead: ${why}` }
  const t0 = worldTime(world)
  runProgrammes(world, world.tick + ticks)
  runSurveys(world, world.tick + ticks)
  world.tick += ticks
  const t1 = worldTime(world)
  const pos = new Vector3(), rel = new Vector3(), heading = new Vector3(), spin = new Vector3()
  for (const id of Object.keys(world.players).sort()) {
    const player = world.players[id]
    const body = bodyOf(world, player.bodyId)
    load(player.pos, pos)
    load(player.vel, rel).sub(corotatingVelocity(body, pos, spin))
    load(player.heading, heading)
    // Body-fixed at the old time, inertial at the new one.
    toInertial(body, t1, toBodyFixed(body, t0, pos, pos), pos)
    toInertial(body, t1, toBodyFixed(body, t0, rel, rel), rel)
    toInertial(body, t1, toBodyFixed(body, t0, heading, heading), heading)
    store(pos, player.pos)
    store(rel.add(corotatingVelocity(body, pos, spin)), player.vel)
    store(heading, player.heading)
  }
  return { ok: true }
}

/** Inertial position of a structure's site now (for drawing it). */
export function structurePosition(world: WorldState, s: Structure, target = new Vector3()): Vector3 {
  return toInertial(bodyOf(world, s.bodyId), worldTime(world), load(s.site), target)
}

/** Surface point below a body-fixed direction, inertial, now. */
export function surfaceBelow(world: WorldState, bodyId: string, fixedDir: Vector3, target = new Vector3()): Vector3 {
  const body = bodyOf(world, bodyId)
  const t = worldTime(world)
  return ground.surfacePoint(body, t, toInertial(body, t, fixedDir, target), target)
}

// --- Serialisation -----------------------------------------------------------

/** Anyone standing where a new building's walls now are goes in front of its door. */
function putOutside(players: PlayerState[], body: Body, t: number, b: Building): void {
  const clear = outerRadius(b) + 10
  for (const p of players) {
    if (p.bodyId !== body.params.id) continue
    if (toBodyFixed(body, t, load(p.pos)).distanceTo(load(b.origin)) > clear + 10) continue
    const out = toFixed(b, [0, 0, clear])
    const pos = toInertial(body, t, body.terrain.surfacePoint(out.x, out.y, out.z).addScaledVector(out.normalize(), PLAYER_PARAMS.radius))
    store(pos, p.pos)
    store(corotatingVelocity(body, pos), p.vel)
    p.grounded = true
  }
}

/** Upgrades from schema n to n + 1, applied in order when loading old saves. */
const MIGRATIONS: Record<number, (w: Record<string, unknown>) => Record<string, unknown>> = {
  // 1 → 2: bodies gain spin and orbit; the universe, structures, jobs,
  // progress and knowledge appear. The spin phase is chosen so the body is
  // unrotated at the saved tick, so nobody wakes up inside a hill.
  1: (w) => {
    const tick = w.tick as number
    const bodies = w.bodies as Record<string, Partial<BodyParams>>
    for (const [id, b] of Object.entries(bodies)) {
      const spin = { ...ASTEROID_PARAMS.spin }
      spin.phase0 = -2 * Math.PI * ((tick * SIM_DT) / spin.period)
      bodies[id] = { ...b, spin, ...(id === ASTEROID_PARAMS.id ? { orbit: ASTEROID_PARAMS.orbit } : {}) }
    }
    return {
      ...w, schema: 2, universe: { ...UNIVERSE_DEFAULTS }, structures: {}, jobs: {}, progress: {}, knowledge: {},
    }
  },
  // 2 → 3: the flat control building beside a telescope becomes an
  // observatory with a dome round it (observatory.ts). It is built anew at
  // the same site, its door on the same side, its power as it was; anyone
  // standing where its walls now are is put outside, in front of the door.
  2: (w) => {
    const t = (w.tick as number) * SIM_DT
    const bodies = w.bodies as Record<string, BodyParams>
    const players = Object.values(w.players as Record<string, PlayerState>)
    for (const s of Object.values(w.structures as Record<string, Structure>)) {
      const old = s.building as { z: Vec3, powered: boolean, rooms?: unknown } | undefined
      if (!old || old.rooms) continue
      const body = getBody(bodies[s.bodyId])
      const site = load(s.site)
      s.building = buildObservatory(body, site, site.clone().addScaledVector(load(old.z), 1000))
      s.building.powered = old.powered
      putOutside(players, body, t, s.building)
    }
    return { ...w, schema: 3 }
  },
  // 3 → 4: the small cameras (the finder on the tube, the 20 cm astrograph)
  // are gone; the 4-metre telescope takes every picture. Exposures made with
  // them go too, and a campaign under way starts again from its first
  // exposure: its frames no longer exist. Finished campaigns and what they
  // taught stay. A slipped focuser slips further: at f/2.95 it takes six
  // times the travel to blur the stars as much as it did the small camera's.
  3: (w) => {
    const structures: Record<string, Structure> = {}
    for (const [id, s] of Object.entries(w.structures as Record<string, Structure>)) {
      if (s.kind === 'telescope' && !s.building) continue
      const c = s.condition
      if (c && Math.abs(c.focuser - c.bestFocus) > 0.02) {
        c.focuser = Math.min(FOCUSER_RANGE[1], Math.max(FOCUSER_RANGE[0], +(c.bestFocus + 6 * (c.focuser - c.bestFocus)).toFixed(3)))
      }
      structures[id] = s.kind === 'telescope' ? { ...s, instrumentId: 'prime-focus' } : s
    }
    const progress = w.progress as WorldState['progress']
    for (const mine of Object.values(progress)) {
      if (mine['first-light'] && !mine['first-light'].includes('calibrate')) {
        mine['first-light'] = mine['first-light'].filter(step => ['find', 'power', 'clean'].includes(step))
      }
      if (mine.parallax && !mine.parallax.includes('fit')) delete mine.parallax
    }
    return { ...w, schema: 4, structures, jobs: {}, progress }
  },
  // 4 → 5: observing programmes, and the small dome with its 0.9-metre
  // telescope beside every abandoned observatory (derelict.ts).
  4: (w) => {
    const world = { ...w, schema: 5, programmes: {} } as unknown as WorldState
    const small = placeSmallDome(world)
    if (small) putOutside(Object.values(world.players), bodyOf(world, small.bodyId), worldTime(world), small.building!)
    return world as unknown as Record<string, unknown>
  },
  // 5 → 6: a second camera, in its crate, for the 4-metre; each exposure
  // remembers the camera it was made with, now that it can change.
  5: (w) => {
    const structures = w.structures as Record<string, Structure>
    const derelict = structures[DERELICT_ID]
    if (derelict) {
      derelict.cameras = [...DERELICT_CAMERAS]
      if (derelict.building?.mount && !derelict.building.boxes.some(b => b.part === 'crate')) derelict.building.boxes.push(cameraCrate(derelict.building))
    }
    for (const j of Object.values(w.jobs as Record<string, Job>)) {
      const id = structures[j.structureId]?.instrumentId
      if (id) j.instrumentId = id
    }
    return { ...w, schema: 6 }
  },
  // 6 → 7: the home world gets its ground at the scale of a walk: block
  // mountains, small craters, hummocks (relief.ts), and no more steps in it
  // (noise.ts). What stands on it goes up or down with it, each building on a
  // site graded level; so do the people.
  6: (w) => {
    const bodies = w.bodies as Record<string, BodyParams>
    const old = bodies.home
    if (old && !old.terrain.relief) {
      const t = worldTime(w as unknown as WorldState)
      const structures = Object.values(w.structures as Record<string, Structure>).filter(s => s.bodyId === 'home' && s.building)
      const fresh = { ...HOME_TERRAIN, seed: old.terrain.seed }
      const natural = getBody({ ...old, terrain: fresh }), up = new Vector3()
      const players = Object.values(w.players as Record<string, PlayerState>).filter(p => p.bodyId === 'home')
      const inside = new Map(players.map(p => [p, structures.find(s => roomAt(s.building!, toBodyFixed(natural, t, load(p.pos))))]))
      const rise = new Map<Structure, number>()
      const pads = structures.map(s => {
        const at = load(s.site), r = outerRadius(s.building!)
        up.copy(at).normalize()
        const height = +(natural.terrain.radiusAt(up.x, up.y, up.z) - old.radius).toFixed(3)
        rise.set(s, old.radius + height - at.length())
        const lift = (p: Vec3): Vec3 => store(load(p).addScaledVector(up, rise.get(s)!), [0, 0, 0])
        s.site = lift(s.site)
        s.building!.origin = lift(s.building!.origin)
        return { at: [up.x, up.y, up.z] as Vec3, height, flat: r + 6, blend: r + 31 }
      })
      bodies.home = { ...old, terrain: { ...fresh, ...(pads.length ? { pads } : {}) } }
      const before = getBody(old), body = getBody(bodies.home)
      for (const p of players) {
        const pos = load(p.pos), home = inside.get(p)
        // Indoors: up or down with the building. Outside: as high above the new ground as above the old.
        const gap = pos.length() - ground.radiusAt(before, t, pos)
        store(pos.setLength(home ? pos.length() + rise.get(home)! : ground.radiusAt(body, t, pos) + Math.max(PLAYER_PARAMS.radius, gap)), p.pos)
        if (p.grounded) store(corotatingVelocity(body, pos), p.vel)
      }
    }
    return { ...w, schema: 7 }
  },
  // 7 → 8: the home world's nitrogen lies level in the low ground (terrain.ts),
  // which is higher there than it was: people go up with it. Its level stays
  // clear below any building.
  7: (w) => {
    const bodies = w.bodies as Record<string, BodyParams>
    const old = bodies.home, ices = HOME_TERRAIN.ices!
    if (old?.terrain.ices) {
      const lowest = Math.min(Infinity, ...(old.terrain.pads ?? []).map(p => p.height))
      const nitrogenBelow = Math.min(ices.nitrogenBelow, lowest - ices.nitrogenWander! - 20)
      bodies.home = { ...old, terrain: { ...old.terrain, ices: { ...ices, nitrogenBelow } } }
      const body = getBody(bodies.home), t = worldTime(w as unknown as WorldState)
      for (const p of Object.values(w.players as Record<string, PlayerState>)) {
        if (p.bodyId !== 'home') continue
        const pos = load(p.pos), least = ground.radiusAt(body, t, pos) + PLAYER_PARAMS.radius
        // Under the pads' level only indoors is anyone below the open ground; floors have not moved.
        const indoors = Object.values(w.structures as Record<string, Structure>).some(s => s.building && s.bodyId === 'home' && roomAt(s.building, toBodyFixed(body, t, pos)))
        if (!indoors && pos.length() < least) store(pos.setLength(least), p.pos)
      }
    }
    return { ...w, schema: 8 }
  },
  // 8 → 9: surveys.
  8: (w) => ({ ...w, schema: 9, surveys: {} }),
  // 9 → 10: a jetpack each, with a board (pack.ts).
  9: (w) => ({ ...w, schema: 10, packs: Object.fromEntries(Object.keys(w.players as object).map(id => [id, newPack()])) }),
  // 10 → 11: tiles on the back of its board, and things to carry (tiles.ts).
  10: (w) => ({ ...w, schema: 11, things: {}, packs: Object.fromEntries(Object.entries(w.packs as object).map(([id, p]) => [id, { ...newPack(), ...p }])) }),
}

export function serializeWorld(world: WorldState): string {
  return JSON.stringify(world)
}

export function deserializeWorld(text: string): WorldState {
  let raw = JSON.parse(text) as Record<string, unknown>
  if (typeof raw?.schema !== 'number') throw new Error('not a world: missing schema')
  if (raw.schema > WORLD_SCHEMA) throw new Error(`world schema ${raw.schema} is newer than this game (${WORLD_SCHEMA})`)
  while ((raw.schema as number) < WORLD_SCHEMA) {
    const migrate = MIGRATIONS[raw.schema as number]
    if (!migrate) throw new Error(`no migration from world schema ${raw.schema}`)
    raw = migrate(raw)
  }
  validateWorld(raw)
  return raw as unknown as WorldState
}

function validateWorld(w: Record<string, unknown>): void {
  const fail = (msg: string) => { throw new Error(`invalid world: ${msg}`) }
  const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
  if (!Number.isInteger(w.tick) || (w.tick as number) < 0) fail('tick')
  const u = w.universe as Universe | undefined
  if (!u || typeof u.seed !== 'string' || !Number.isFinite(u.epochJD)) fail('universe')
  const bodies = w.bodies as Record<string, BodyParams> | undefined
  if (!isObj(bodies)) fail('bodies')
  for (const [id, b] of Object.entries(bodies!)) {
    if (b?.id !== id || !(b.radius > 0) || !(b.mu > 0) || typeof b.terrain?.seed !== 'string'
      || !(b.spin?.period > 0) || !Number.isFinite(b.spin?.phase0)) fail(`body ${id}`)
  }
  const players = w.players as Record<string, PlayerState> | undefined
  if (!isObj(players)) fail('players')
  for (const [id, p] of Object.entries(players!)) {
    if (p?.id !== id || !bodies![p.bodyId] || !isFiniteVec3(p.pos) || !isFiniteVec3(p.vel)
      || !isFiniteVec3(p.heading) || typeof p.grounded !== 'boolean') fail(`player ${id}`)
  }
  if (!isObj(w.packs)) fail('packs')
  for (const [id, p] of Object.entries(w.packs as Record<string, Pack>)) {
    if (!players![id] || !cleanBoard(p?.board) || !isObj(p.run?.out) || !isObj(p.run?.mem) || !isObj(p.push)
      || (p.down && !(isFiniteVec3(p.down.p) && isFiniteVec3(p.down.facing)))
      || !cleanPlan(p.tiles?.plan) || p.tiles.live?.length !== p.tiles.plan.length || !Array.isArray(p.tiles.touched) || !isObj(p.owed)
      || (p.out && !(isFiniteVec3(p.out.pos) && isFiniteVec3(p.out.vel) && isFiniteVec3(p.out.ahead) && isFiniteVec3(p.out.from?.p)))) fail(`pack ${id}`)
  }
  if (!isObj(w.things)) fail('things')
  for (const [id, x] of Object.entries(w.things as Record<string, Thing>)) if (x?.id !== id || !bodies![x.bodyId] || !isFiniteVec3(x.p)) fail(`thing ${id}`)
  for (const key of ['structures', 'jobs', 'programmes', 'surveys', 'progress', 'knowledge']) {
    if (!isObj(w[key])) fail(key)
  }
  for (const [id, s] of Object.entries(w.structures as Record<string, Structure>)) {
    if (s?.id !== id || !bodies![s.bodyId] || !isFiniteVec3(s.site)) fail(`structure ${id}`)
  }
  for (const [id, j] of Object.entries(w.jobs as Record<string, Job>)) {
    if (j?.id !== id || !Number.isInteger(j.startTick) || !Number.isInteger(j.endTick)) fail(`job ${id}`)
  }
}
