/**
 * THE DOUBLE TAKE: a creature that notices you freezes, stretches up with a
 * "!", and drops into a crouch. Display only; the sim never waits for it.
 *
 * Which sim events mean "it noticed you" (noticesIn), the shape of the body's
 * snap over time (snapStretch, snapLag), and who gets the "!" when a whole room
 * turns round at once (createShouts). Pure: ticks in, numbers out.
 *
 * The sim gives a hunter no pause: it turns and runs on the tick it notices,
 * and four in five were already walking. So the body reads two ways:
 * - it was STANDING: the display holds it where it stood for a beat, then lets
 *   it catch up with the sim at a steady pace. That is the freeze, and the
 *   spring out of it.
 * - it was MOVING: its legs never stop. The stretch and crouch ride on the gait.
 * Whatever it does next (swings, is hit, rolls, freezes solid) cuts the snap.
 */

import type { TickEvents } from '../app/eventLog'
import type { PackNews } from '../net/protocol/messages'
import type { Entity } from '../game/entity'
import {
  BATTLE,
  DRAWN,
  FORMUP,
  FORTIFY,
  GARRISON,
  INVESTIGATE,
  PATROL,
  PURSUE,
  SCAVENGE,
  SEARCH,
  WANDER,
  WORK,
} from '../game/systems/goalCodes'
import type { EntityId, SimEvent } from '../game/types'
import { ANIM_STATE_DEFS } from './animState'

// ---------------------------------------------------------------------------
// Who noticed whom

const HUNTING: ReadonlySet<string> = new Set([BATTLE, PURSUE])

/** Errands of a body that has not seen you. Turning from one of these to the
 * hunt is a notice. A body already ringing, flanking, fleeing or mustering
 * knows you are there, and one with no goal yet was born hunting. */
const OFF_GUARD: ReadonlySet<string> = new Set<string>([
  WANDER,
  WORK,
  PATROL,
  INVESTIGATE,
  DRAWN,
  GARRISON,
  FORTIFY,
  SCAVENGE,
  SEARCH,
  FORMUP,
  'cards',
  'tinker',
  'rest',
])

const noticers = (ev: SimEvent, entities: readonly Entity[]): readonly EntityId[] => {
  const you = (id: EntityId | undefined): boolean => id !== undefined && entities.some((e) => e.id === id && e.playerCtl !== undefined)
  switch (ev.type) {
    case 'woke':
      return [ev.entityId]
    case 'alerted':
      return you(ev.targetId) ? [ev.entityId] : []
    case 'aiGoal':
      return HUNTING.has(ev.goal) && OFF_GUARD.has(ev.prev) && you(ev.targetId) ? [ev.entityId] : []
    case 'packHunt':
      // Names only the group. A co-op guest holds no group membership, so there
      // the news says who they are; an older host does not, and that guest's
      // hounds start their ring without the double take.
      return you(ev.targetId) ? ((ev as PackNews).pack ?? entities.filter((e) => e.ai?.group?.id === ev.groupId).map((e) => e.id)) : []
    default:
      return []
  }
}

/** The tick each body first noticed a player in ticks `after` (exclusive)
 * through `upTo` (inclusive). */
export const noticesIn = (
  log: readonly TickEvents[],
  after: number,
  upTo: number,
  entities: readonly Entity[],
): Map<EntityId, number> => {
  const out = new Map<EntityId, number>()
  for (const { tick, events } of log) {
    if (tick <= after || tick > upTo) continue
    for (const ev of events) for (const id of noticers(ev, entities)) if (!out.has(id)) out.set(id, tick)
  }
  return out
}

// ---------------------------------------------------------------------------
// The body

export const SNAP = {
  /** Ticks from the notice until the body is itself again. */
  ticks: ANIM_STATE_DEFS.alert.window.clipAtLeast,
  /** Height over the snap, as [tick, change]: still, up, down, settle. */
  shape: [
    [0, 0],
    [1, 0],
    [3, 0.16],
    [5, 0.12],
    [7, -0.18],
    [10, -0.14],
    [14, 0],
  ],
  /** How much of the height change comes back as width. */
  widen: 0.6,
  /** A standing body's display stays put `hold` ticks, then catches up with the
   * sim over `release`. */
  hold: 3,
  release: 6,
  /** A body that covered more than `run` tiles a tick plus `shove` since it was
   * last seen did not get there on its legs. `run` is a little past the fastest
   * thing that has any (a lurker, rallied and raging: 0.21); `shove` allows for a
   * crowd, and for a guest's copy easing back to where the host has it. */
  run: 0.22,
  shove: 0.3,
  /** Tiles/s of knockback past which it is in the air. */
  blast: 6,
  /** Ticks a cut snap takes to let go. */
  cutTicks: 2,
  /** Ticks before the same body can be surprised again. */
  rearm: 150,
} as const

export interface Snap {
  /** Tick it noticed. */
  at: number
  /** Where it stood, in tiles, if it was standing. */
  held?: { x: number; y: number }
  /** Tick something cut the snap short. */
  cutAt?: number
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)
const ease = (v: number): number => v * v * (3 - 2 * v)
const uncut = (s: Snap, t: number): number => (s.cutAt === undefined ? 1 : 1 - clamp01((t - s.cutAt) / SNAP.cutTicks))

/** Change in height at view-time `t`: 0.16 is 16% taller, -0.18 is 18% lower. */
export const snapStretch = (s: Snap, t: number): number => {
  const e = t - s.at
  if (e <= 0 || e >= SNAP.ticks) return 0
  const i = SNAP.shape.findIndex(([at]) => e < at)
  const [t0, v0] = SNAP.shape[i - 1]
  const [t1, v1] = SNAP.shape[i]
  return (v0 + (v1 - v0) * ease((e - t0) / (t1 - t0))) * uncut(s, t)
}

/** Is the display holding this body still while the sim walks it off? */
export const snapHolds = (s: Snap | undefined, tick: number): boolean =>
  s?.held !== undefined && s.cutAt === undefined && tick < s.at + SNAP.hold

/** Did the body get here from where it was `seen` some other way than on its
 * legs: up the stairs, onto the next floor, off the end of a blast? */
export const wasThrown = (seen: { tick: number; x: number; y: number }, e: Pick<Entity, 'pos' | 'vel'>, tick: number): boolean =>
  Math.hypot(e.pos.x - seen.x, e.pos.y - seen.y) > SNAP.shove + SNAP.run * (tick - seen.tick) ||
  Math.hypot(e.vel.x, e.vel.y) > SNAP.blast

/** Tiles from where the sim has the body (x, y) back to where it is drawn. A body
 * that ran straight on from the notice is drawn closing the gap at one pace,
 * (hold + release) / release times its own, however fast that is. */
export const snapLag = (s: Snap | undefined, x: number, y: number, t: number): { x: number; y: number } => {
  if (s?.held === undefined) return { x: 0, y: 0 }
  const { hold, release } = SNAP
  const e = t - s.at
  const caughtUp = e <= hold ? 0 : clamp01(((hold + release) * (e - hold)) / (release * e))
  const k = (1 - caughtUp) * uncut(s, t)
  return k > 0 ? { x: (s.held.x - x) * k, y: (s.held.y - y) * k } : { x: 0, y: 0 }
}

// ---------------------------------------------------------------------------
// The "!"

export const SHOUT = {
  /** Ticks after the notice the mark starts, and how long it stays up. */
  delay: 1,
  ticks: 20,
  /** One "!" speaks for every body this close (tiles) to the one wearing it. */
  packRadius: 2.5,
  /** Most marks up at once. */
  max: 3,
  /** Tiles from the viewer within which a body can speak: about a phone's width.
   * One waking three rooms away must not use up a mark. */
  reach: 14,
} as const

/** Top of the head as a fraction of the character canvas, by art kind: the
 * cast fills it but for the two that go on all fours, low. */
const HEAD: ReadonlyMap<string, number> = new Map([
  ['gloom-lurker', 0.54],
  ['carapace-brute', 0.8],
])
export const headHeight = (kind: string | undefined): number => (kind === undefined ? undefined : HEAD.get(kind)) ?? 0.96

/** A body mid-notice: where it stands, and where the top of its head is drawn
 * (tiles). */
export interface Startled {
  id: EntityId
  at: number
  x: number
  y: number
  head: { x: number; y: number }
}

export interface Shouts {
  /** The startled bodies that wear a "!" at `tick`, for a viewer standing at
   * `you` (undefined: watching from nowhere, everybody is near). */
  update(startled: readonly Startled[], tick: number, you: { x: number; y: number } | undefined): Startled[]
}

/** Thins a crowd's marks: the body nearest the viewer speaks for those around it.
 * Decided once per notice, so a mark never flickers as the crowd moves. */
export const createShouts = (): Shouts => {
  const loud = new Map<EntityId, { at: number; speaks: boolean }>()
  const up = (s: Startled, tick: number): boolean => tick >= s.at + SHOUT.delay && tick < s.at + SHOUT.delay + SHOUT.ticks
  return {
    update(startled, tick, you) {
      const here = new Set(startled.map((s) => s.id))
      for (const id of loud.keys()) if (!here.has(id)) loud.delete(id)
      const far = (s: Startled): number => (you === undefined ? 0 : Math.hypot(you.x - s.x, you.y - s.y))
      const live = startled.filter((s) => up(s, tick))
      const speaking = live.filter((s) => loud.get(s.id)?.at === s.at && loud.get(s.id)!.speaks)
      const fresh = live.filter((s) => loud.get(s.id)?.at !== s.at)
      for (const s of fresh.sort((a, b) => a.at - b.at || far(a) - far(b) || a.id - b.id)) {
        const speaks =
          speaking.length < SHOUT.max &&
          far(s) <= SHOUT.reach &&
          !speaking.some((o) => Math.hypot(o.x - s.x, o.y - s.y) < SHOUT.packRadius)
        loud.set(s.id, { at: s.at, speaks })
        if (speaks) speaking.push(s)
      }
      return speaking
    },
  }
}

/** Size and fade of a "!" at view-time `t`: it pops past full size, settles,
 * then lets go. */
export const shoutPop = (at: number, t: number): { scale: number; alpha: number } => {
  const e = t - at - SHOUT.delay
  if (e < 0 || e >= SHOUT.ticks) return { scale: 0, alpha: 0 }
  const scale = e < 2 ? 0.5 + 0.85 * ease(e / 2) : e < 5 ? 1.35 - 0.35 * ease((e - 2) / 3) : 1
  return { scale, alpha: clamp01((SHOUT.ticks - e) / 4) }
}
