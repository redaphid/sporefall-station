// ROOM CLEAR: what a player's body does once the fighting stops (#175). One
// clock drives both halves. With nothing hostile in view for CALM_TICKS the
// weapon goes to the hip (holster.ts), and while it is there the body turns
// through the facings in between (turn.ts) instead of flipping.
//
// Tying the two together is what keeps the aim honest: a weapon in the hand
// always points where the sim says, on the tick it says so. Only empty hands
// take their time. So the turn needs no list of exceptions beyond the alarm
// that brings the weapon out: company, a shot, a blow, a hit, an aimed stick.
//
// Players only. A creature's facing is the tell for where it will strike, and a
// co-op guest cannot know a creature's mood, so it would see other turns than
// the host does.
//
// Display only: the sim never waits for any of this, and nothing is on the wire.
// A frame may run many ticks and a hitstop skip many frames, so every tick since
// the last observation is worked through in order, and the answer at a tick does
// not depend on which ticks were drawn.

import { isMovementLocked } from '../game/systems/statusFx'
import type { Entity } from '../game/entity'
import { facingDir } from './anim'
import type { AnimStateName, ResolvedAnim } from './animState'
import { HOLSTER_TICKS, holsterPose, unholsterPose, type StowPose } from './holster'
import type { ThreatField } from './threats'
import { facingAt, shownAt, turnedAt, turnTo, type Turn } from './turn'
import { facingSector, type HeldPose } from './weaponPose'

/** Quiet ticks before the weapon goes away (2 s). It comes out at once, so this
 * is also what stops a threat at the edge of the view from making it flicker. */
export const CALM_TICKS = 60

/** Ticks a guest must have walked one way, or stood, before a facing that
 * disagrees with it is read as an aim. A guest's facings and positions come by
 * different roads, and for a moment after a change they disagree by themselves. */
export const GUEST_TRUST_TICKS = 12

/** States that are nobody's fight: they neither raise the alarm nor, for the
 * first three, need the body square to its facing. Any other state does both,
 * and that includes the committed blows of a wind-up. */
const EASY: ReadonlySet<AnimStateName> = new Set(['idle', 'walk', 'fidget'])
const UNARMED: ReadonlySet<AnimStateName> = new Set([...EASY, 'roll', 'draw', 'aim', 'aimwalk'])

export interface ClearMemory {
  tick: number
  x: number
  y: number
  dx: number
  dy: number
  /** The true facing, as a ring index. */
  sector: number
  /** The last tick with anything to be ready for. */
  alarm: number
  /** The drawn facing. */
  turn: Turn
  /** Is the weapon put away (or on its way), and since when? */
  away: boolean
  since: number
  /** The way it has been walking (radians; undefined: standing), and since when. */
  heading?: number
  steady: number
}

const ringOf = (facing: number): number => {
  const { dir, flip } = facingDir(facing)
  return facingSector(dir, flip)
}

const apart = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)))

/** Pointing a stick or a mouse somewhere other than where the feet go: over 60
 * degrees off the walk (weaponPose's own line), or turning while standing. */
const aims = (mem: ClearMemory, e: Entity, moved: boolean, sector: number, tick: number): boolean => {
  if (e.playerCtl?.roll !== undefined && tick < e.playerCtl.roll.untilTick) return false // the roll steers, not the stick
  const guest = e.aimShown !== undefined // only a mirrored body carries it
  if (guest && tick - mem.steady < GUEST_TRUST_TICKS) return false
  const pushing = !guest && (e.intent.x !== 0 || e.intent.y !== 0)
  const walk = pushing ? Math.atan2(e.intent.y, e.intent.x) : guest ? mem.heading : undefined
  if (walk !== undefined) return Math.cos(walk - e.facing) < 0.5
  return !moved && sector !== mem.sector
}

/** A body first seen, or seen again across a scene cut: weapon out, clock at 0. */
const fresh = (e: Entity, tick: number): ClearMemory => {
  const sector = ringOf(e.facing)
  return { tick, x: e.pos.x, y: e.pos.y, dx: 0, dy: 0, sector, alarm: tick, turn: facingAt(sector), away: false, since: -Infinity, steady: tick }
}

/** Bring a player's memory up to `tick`. */
export const observeClear = (
  was: ClearMemory | undefined,
  e: Entity,
  tick: number,
  anim: ResolvedAnim,
  threats: ThreatField,
): ClearMemory => {
  const mem = was !== undefined && tick >= was.tick ? was : fresh(e, tick)
  const sector = ringOf(e.facing)
  const dx = e.pos.x - e.prevPos.x
  const dy = e.pos.y - e.prevPos.y
  const moving = Math.hypot(dx, dy) > 1e-4
  const now = { x: e.pos.x, y: e.pos.y, dx, dy }
  const ticks = tick - mem.tick

  const way = moving ? Math.atan2(dy, dx) : undefined
  if (way === undefined ? mem.heading !== undefined : mem.heading === undefined || apart(way, mem.heading) > Math.PI / 4) {
    mem.heading = way
    mem.steady = tick
  }

  // Its own doing: the weapon is in the hand at once, however the draw goes. An
  // aim is also looked for on a second frame of the same tick, since a guest's
  // snapshots land between ticks.
  const moved = Math.hypot(now.x - mem.x, now.y - mem.y) > 1e-4
  const held = aims(mem, e, moved, sector, tick) || isMovementLocked(e) || e.playerCtl?.downed !== undefined
  if (ticks === 0) {
    if (held) alarm(mem, tick, sector)
    return mem
  }
  const busy = !UNARMED.has(anim.state)
  // A state already seen starting raised its alarm then; it only stops the
  // weapon from going away under it.
  const struck = busy && (mem.away || anim.start > mem.tick) ? Math.max(anim.start, mem.tick + 1) : -1
  const flash = e.status?.hitFlashUntil ?? 0
  const rolling = e.playerCtl?.roll !== undefined && tick < e.playerCtl.roll.untilTick
  const turned = sector === mem.sector ? tick + 1 : turnedAt(mem, now, tick, ticks)
  for (let t = mem.tick + 1; t <= tick; t++) {
    const k = (t - mem.tick) / ticks
    const facing = t < turned ? mem.sector : sector
    if (t < flash || t === struck || (held && t === tick)) alarm(mem, t, facing)
    else if (threats.near(mem.x + (now.x - mem.x) * k, mem.y + (now.y - mem.y) * k, t)) alarm(mem, t, facing, t)
    else if (!mem.away && t - mem.alarm >= CALM_TICKS && !rolling && !busy) {
      mem.away = true
      mem.since = t
    }
    const easy = mem.away && !rolling && (t < tick || EASY.has(anim.state))
    mem.turn = easy ? turnTo(mem.turn, facing, t) : facingAt(facing)
  }
  Object.assign(mem, now, { tick, sector })
  return mem
}

/** Something to be ready for: the weapon comes out and the body squares up.
 * `drawn` is the tick a draw starts; left out, the weapon is simply in the hand. */
const alarm = (mem: ClearMemory, tick: number, sector: number, drawn = -Infinity): void => {
  mem.alarm = tick
  if (mem.away || drawn === -Infinity) mem.since = drawn
  mem.away = false
  mem.turn = facingAt(sector)
}

/** The facing to draw, in radians: the entity's own, unless a turn is on its
 * way through another. */
export const drawnFacing = (mem: ClearMemory, e: Entity, tick: number): number => {
  if (!mem.away) return e.facing
  const sector = shownAt(mem.turn, tick)
  return sector === ringOf(e.facing) ? e.facing : (sector * Math.PI) / 4
}

/** Is the weapon at the hip, out of sight? */
export const holstered = (mem: ClearMemory, tick: number): boolean => mem.away && tick - mem.since >= HOLSTER_TICKS

/** The weapon between the hand and the hip, or undefined when it is in the hand. */
export const stowPose = (mem: ClearMemory, hand: HeldPose, flip: boolean, tick: number): StowPose | undefined =>
  mem.away ? holsterPose(hand, flip, tick - mem.since) : unholsterPose(hand, flip, tick - mem.since)

/** The tick the weapon last started out of the holster for company, for the clip
 * a pack may draw of it (animState `draw`). None once it is up for a shot. */
export const drewAt = (mem: ClearMemory): number | undefined =>
  !mem.away && Number.isFinite(mem.since) ? mem.since : undefined
