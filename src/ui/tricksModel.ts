// What else can these hands do?
//
// A phone has a button that says ROLL. A keyboard and a controller have a key for
// it that nobody mentions: walk and shoot are shown (firstSteps.ts), and there the
// telling stopped. Somebody can clear three floors without finding out that the
// body in their care knows how to duck.
//
// So each of the other three is said when it would help, one at a time, until it has
// been done for real or has been said often enough. What was done is remembered on
// this device, for these hands. The words are in tricks.ts.

import { shelf } from '../app/shelf'
import { NPCS } from '../game/data/npcs'
import type { Entity } from '../game/entity'
import { hasLineOfSight } from '../game/los'
import type { Level } from '../game/levelgen/level'
import { isRolling } from '../game/systems/roll'
import { openlyHostile } from '../render/threats'
import { throwables } from './hotbarModel'

/** Thumbs have a button for each, with its name on it. */
export type TrickHands = 'keys' | 'pad'
/** What helps you now comes before what helps you next. */
export const TRICKS = ['roll', 'grenade', 'throw'] as const
export type Trick = (typeof TRICKS)[number]

/** How often each has been said. */
export type Told = Record<TrickHands, Record<Trick, number>>
/** Said this often and never tried: they have heard. Doing it once counts as much. */
export const ENOUGH = 5
export const nothingTold = (): Told => ({ keys: { roll: 0, grenade: 0, throw: 0 }, pad: { roll: 0, grenade: 0, throw: 0 } })

/** A blow is worth talking about for so long after it lands. */
export const SORE_TICKS = 90
/** So is something new in the bag. */
export const NEW_TICKS = 150
/** A line stays long enough to be read, and goes when it has been up for a while. */
export const READ_TICKS = 75
export const STAY_TICKS = 240
/** And then there is peace, before the next one or the same one again. */
export const PEACE_TICKS = 450
/** Longer than this between two looks (a hidden tab, a new run) and nothing follows
 * from what was seen before. */
const GAP_TICKS = 30

/** One grenade goes 5.6 tiles and takes 1.8 round it. Whoever should not be in it,
 * the thrower first, wants a little more room than that. */
const REACH = 5.8
const BLAST = 1.8
const CLEAR = 2.6

/** The most foes that one grenade would catch from where `me` stands, in plain sight,
 * with nobody in it who should not be. */
export const crowd = (me: Entity, entities: readonly Entity[], level: Level | undefined): number => {
  const shut = new Set<number>()
  const foes: Entity[] = []
  const others: Entity[] = [me]
  for (const e of entities) {
    if (e.dead || e === me) continue
    if (e.door && !e.door.open && level) shut.add(Math.floor(e.pos.y) * level.w + Math.floor(e.pos.x))
    if (e.playerCtl) others.push(e)
    else if (NPCS[e.archetype]) (openlyHostile(e.archetype) ? foes : others).push(e)
  }
  const apart = (a: Entity, b: Entity): number => Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y)
  let most = 0
  for (const at of foes) {
    if (apart(me, at) > REACH || others.some((o) => apart(o, at) < CLEAR)) continue
    const caught = foes.filter((f) => apart(f, at) <= BLAST).length
    if (caught <= most) continue
    if (!level || hasLineOfSight(level, me.pos.x, me.pos.y, at.pos.x, at.pos.y, (tx, ty) => shut.has(ty * level.w + tx))) most = caught
  }
  return most
}

/** One frame, as far as the three are concerned. */
export interface Moment {
  tick: number
  /** Nobody to tell: thumbs, or somebody who is still learning to walk. */
  hands: TrickHands | undefined
  /** On their feet and in the fight: no cards, no menu, not down. */
  playing: boolean
  /** Which of them has a button at all: a controller's can be taken away. */
  can: (trick: Trick) => boolean
  /** The line this answered with last time did find room on the screen. */
  shown: boolean
  /** When the white flash of the last blow is over (combat.ts). Fire, poison and spores
   * eat at you without one, and there is no rolling through those. */
  struck: number
  rolling: boolean
  /** Ticks until the grenade that comes back by itself is back. */
  cooldown: number
  /** Things to throw, in the bag. */
  carried: number
  /** How many one grenade would catch. Asked only while it could matter. */
  crowd: () => number
}

export const trickMoment = (me: Entity, tick: number, entities: readonly Entity[], level: Level | undefined): Pick<Moment, 'tick' | 'struck' | 'rolling' | 'cooldown' | 'carried' | 'crowd'> => ({
  tick,
  struck: me.status?.hitFlashUntil ?? 0,
  rolling: isRolling(me, tick),
  cooldown: me.playerCtl?.abilityCooldown ?? 0,
  carried: throwables(me.loadout?.inventory ?? []),
  crowd: () => crowd(me, entities, level),
})

export interface Tricks {
  /** Watch one frame. Answers with what to say, if anything. */
  see(m: Moment): Trick | undefined
}

/** `save` is called when `told` has changed. */
export const createTricks = (told: Told, save: (told: Told) => void): Tricks => {
  let last: Moment | undefined
  let soreUntil = 0
  let newUntil = 0
  let peaceUntil = 0
  let saying: { trick: Trick; since: number; read: number } | undefined

  const forget = (): void => {
    soreUntil = newUntil = peaceUntil = 0
    saying = undefined
  }

  return {
    see(m) {
      const { hands, tick } = m
      const follows = !!last && last.hands === hands && tick >= last.tick && tick - last.tick <= GAP_TICKS
      const was = follows ? last : undefined
      last = m
      if (!was) forget()
      if (!hands || !m.playing) return (saying = undefined)
      const mine = told[hands]
      const done = (trick: Trick): void => {
        if (saying?.trick === trick) {
          saying = undefined
          peaceUntil = tick + PEACE_TICKS
        }
        if (mine[trick] >= ENOUGH) return
        mine[trick] = ENOUGH
        save(told)
      }
      // Done is when it happened, not when a button went down.
      if (was?.playing) {
        if (m.rolling && !was.rolling) done('roll')
        if (m.cooldown > was.cooldown) done('grenade')
        if (m.carried === was.carried - 1) done('throw')
        if (m.struck > was.struck) soreUntil = tick + SORE_TICKS
        if (m.carried > was.carried) newUntil = tick + NEW_TICKS
      }
      const helps: Record<Trick, () => boolean> = {
        roll: () => tick < soreUntil && !m.rolling,
        grenade: () => m.cooldown === 0 && m.crowd() >= 3,
        throw: () => m.carried > 0 && (tick < newUntil || m.crowd() >= 2),
      }
      if (saying) {
        // Said counts from when it could have been read, not from when it was meant to.
        const before = saying.read
        if (m.shown && was) saying.read += tick - was.tick
        if (before < READ_TICKS && saying.read >= READ_TICKS) {
          mine[saying.trick]++
          save(told)
        }
        const been = tick - saying.since
        const wanted = helps[saying.trick]() || (saying.read > 0 && saying.read < READ_TICKS)
        if (been < STAY_TICKS && wanted && m.can(saying.trick)) return saying.trick
        if (saying.read > 0) peaceUntil = tick + PEACE_TICKS
        saying = undefined
      }
      if (tick < peaceUntil) return undefined
      const trick = TRICKS.find((t) => mine[t] < ENOUGH && m.can(t) && helps[t]())
      if (trick) saying = { trick, since: tick, read: 0 }
      return trick
    },
  }
}

const STORAGE_KEY = 'sporefall.tricks'

/** Anything but an honest count is none: one line too many costs a glance. */
export const parseTold = (raw: unknown): Told => {
  const out = nothingTold()
  if (typeof raw !== 'object' || raw === null || (raw as { v?: unknown }).v !== 1) return out
  for (const hands of ['keys', 'pad'] as const) {
    const h = (raw as Record<string, unknown>)[hands]
    if (typeof h !== 'object' || h === null) continue
    for (const trick of TRICKS) {
      const n = (h as Record<string, unknown>)[trick]
      if (typeof n === 'number' && Number.isInteger(n) && n > 0) out[hands][trick] = Math.min(n, ENOUGH)
    }
  }
  return out
}

export const loadTold = (): Told => {
  try {
    return parseTold(JSON.parse(shelf()?.getItem(STORAGE_KEY) ?? 'null'))
  } catch {
    return nothingTold() // no storage, or not ours
  }
}

export const saveTold = (told: Told): void => {
  try {
    shelf()?.setItem(STORAGE_KEY, JSON.stringify({ v: 1, ...told }))
  } catch {
    // Private mode, quota: it will be said again next time, that is all.
  }
}
