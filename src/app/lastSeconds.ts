// The last seconds of a run, to be seen once more. Nothing is filmed: the station is
// exact, so the same hands on the same moment make the same end (debug/stateLink.ts
// keeps both). What plays is a copy. The run itself stays over.
//
// First it is developed: played through in the dark, a few ticks a frame. A reel that
// does not come out where the run did is not shown to anybody.

import { firstDifference, type StateRewind, type StateRing } from '../debug/stateLink'
import type { Entity } from '../game/entity'
import type { Level } from '../game/levelgen/level'
import { deserializeWorld, serializeWorld, type WorldJson } from '../game/serialize'
import { SIM_DT, SIM_RATE, type Blame, type EntityId, type InputCmd, type SimEvent, type Vec2 } from '../game/types'
import { tickWorld, type World } from '../game/world'
import { BLOW_DIRS } from '../game/systems/deathBlow'
import type { RenderView } from './session'
import { worldView } from './worldView'

/** How much is shown, when there is that much. */
export const REEL_TICKS = 8 * SIM_RATE
/** Less than this explains nothing. */
const LEAST_TICKS = 2 * SIM_RATE
/** The end is slow: from so long before the blow, at this pace. */
const SLOW_TICKS = Math.round(0.8 * SIM_RATE)
const SLOW = 0.35
/** And goes on a little, for as long as it takes to fall and to read a name. */
const AFTER_S = 1.6

export interface Film {
  readonly run: StateRewind
  /** Where the run really ended. */
  readonly end: WorldJson
  readonly level: Level
  /** How many of you had a hand in this run. The dead for good are not in its last
   * seconds, nor is anything of them left on the floor. */
  readonly crew: number
}

/** The blow that ended it, and whose it was. */
export interface LastBlow extends Blame {
  tick: number
  hp: number
  /** Who dealt it, if it was somebody. */
  dealer?: EntityId
}

/** What developing a film brings out. */
export interface Ending {
  /** Whose fall ended the run. */
  star: EntityId
  blow: LastBlow
}

/** Call on the tick that ends the run. Nothing, when there is too little to show. */
export const filmOf = (ring: StateRing, world: World, crew = 1): Film | undefined => {
  const run = ring.lastTicks(REEL_TICKS)
  return run.frames.length < LEAST_TICKS ? undefined : { run, end: serializeWorld(world), level: world.level, crew }
}

const play = (w: World, frame: StateRewind['frames'][number]): void =>
  tickWorld(w, new Map(frame.inputs.map(([slot, cmd]: [number, InputCmd]) => [slot, { ...cmd }])))

const TAU = 2 * Math.PI
/** How far `from` is off the line the blow came along, in radians. */
const offLine = (from: Vec2, to: Vec2, dir: number): number => {
  const off = Math.abs(Math.atan2(to.y - from.y, to.x - from.x) - (dir / BLOW_DIRS) * TAU) % TAU
  return Math.min(off, TAU - off)
}

/** An event names a kind, and there may be four of them in the room. It is the one
 * the body was thrown away from; or, of several there, the nearest. */
const dealerOf = ({ by, byPlayer }: Blame, star: Entity, dir: number | undefined, about: readonly Entity[]): EntityId | undefined => {
  if (byPlayer !== undefined) return byPlayer
  const near = (e: Entity): number => Math.hypot(e.pos.x - star.pos.x, e.pos.y - star.pos.y)
  const all = about.filter((e) => e.archetype === by && e.id !== star.id).sort((a, b) => near(a) - near(b))
  return (all.find((e) => dir !== undefined && offLine(e.pos, star.pos, dir) < TAU / 12) ?? all[0])?.id
}

type Hurt = Extract<SimEvent, { type: 'hit' | 'shock' }>

/** The fall of a player in this tick, if there was one and something dealt it. */
const fallIn = (w: World, before: readonly Entity[]): Ending | undefined => {
  const about = [...new Set([...w.entities, ...before])]
  let ending: Ending | undefined
  for (const fall of w.events) {
    if (fall.type !== 'death') continue
    const star = about.find((e) => e.id === fall.entityId && e.playerCtl)
    // The one that felled them is the last they had: nobody hits a body.
    const blow = w.events.filter((e): e is Hurt => (e.type === 'hit' || e.type === 'shock') && e.targetId === fall.entityId).pop()
    if (!star || !blow) continue
    const { by, byPlayer } = blow
    ending = { star: star.id, blow: { tick: w.tick, hp: blow.took ?? blow.amount ?? 0, by, byPlayer, dealer: dealerOf(blow, star, fall.dir, about) } }
  }
  return ending
}

/** Play the film once in the dark, a tick for each call: undefined while there is more,
 * then how it ended, or null for a film nobody should see. */
export const develop = ({ run, end, level }: Film): (() => Ending | null | undefined) => {
  let w: World | undefined
  let at = 0
  let ending: Ending | undefined
  return () => {
    try {
      w ??= deserializeWorld(run.world, level)
      if (at === run.frames.length) return ending && !firstDifference(end, serializeWorld(w)) ? ending : null
      const before = w.entities.slice()
      play(w, run.frames[at++])
      ending = fallIn(w, before) ?? ending
      return undefined
    } catch {
      return null
    }
  }
}

export interface Reel {
  /** The world on the screen. */
  readonly world: World
  /** Its newest tick's events, to be handed on after each tick. */
  onTick?: () => void
  readonly star: Entity | undefined
  readonly over: boolean
  /** Seconds until the last blow lands, as they are shown. */
  readonly left: number
  /** Whom the end is about, once it is near. */
  readonly culprit: (Vec2 & { id: EntityId }) | undefined
  readonly alpha: number
  /** Seconds on the wall in, seconds of the station out. */
  advance(dt: number): number
  view(): RenderView
}

/** Show it. `steady`: somebody who asked for a quiet picture gets it at one pace. */
export const project = ({ run, level }: Film, { star: starId, blow }: Ending, runEpoch: number, steady = false): Reel => {
  const world = deserializeWorld(run.world, level)
  const last = run.frames[run.frames.length - 1].tick
  let at = 0
  let acc = 0
  let after = 0
  let star = world.byId.get(starId)
  /** What blew up is no longer there to be pointed at, but it was. */
  let who: Entity | undefined
  const look = (): void => {
    star = world.byId.get(starId) ?? star
    who = blow.dealer === undefined ? star : (world.byId.get(blow.dealer) ?? who)
  }
  look()
  const slow = (): boolean => !steady && world.tick >= blow.tick - SLOW_TICKS
  const done = (): boolean => at >= run.frames.length
  return {
    world,
    get star() {
      return star
    },
    get over() {
      return done() && after >= AFTER_S
    },
    get left() {
      return Math.max(0, last - world.tick) / SIM_RATE
    },
    get culprit() {
      if (!who || world.tick < blow.tick - SLOW_TICKS) return undefined
      const { id, pos, prevPos } = who
      return { id, x: prevPos.x + (pos.x - prevPos.x) * this.alpha, y: prevPos.y + (pos.y - prevPos.y) * this.alpha }
    },
    get alpha() {
      return acc / SIM_DT
    },
    advance(dt) {
      const passed = dt * (slow() ? SLOW : 1)
      acc += passed
      if (done()) after += dt
      while (acc >= SIM_DT) {
        acc -= SIM_DT
        // Past the end nobody has hands to press anything with: every one of them is down.
        if (done()) tickWorld(world, new Map())
        else play(world, run.frames[at++])
        look()
        this.onTick?.()
      }
      return passed
    },
    // Never "over": the end of the run is what this leads up to, and it has been told.
    view: () => ({ ...worldView(world), gameOver: false, runEpoch, self: star }),
  }
}
