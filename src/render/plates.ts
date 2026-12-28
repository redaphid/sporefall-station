/**
 * A shot that skids off.
 *
 * Some of what lives down here wears a hide that turns most of a bullet: nineteen
 * rivets for one brute, where a mutant takes three. The sim has always known it
 * (`resist` in data/npcs.ts); the picture gave both the same round spark, and the
 * one behind the gun was left to wonder if it still worked.
 *
 * So a blow on such a hide leaves pale streaks along the plate instead. Drawn by
 * the resist figure, never by name. What gets through, a burn above all, keeps its
 * spark. Pure numbers and whole pixels, as slamFx.ts; the layer draws them.
 */

import { NPCS } from '../game/data/npcs'
import type { Entity } from '../game/entity'
import type { EntityId } from '../game/types'
import { beltY } from './anim'
import { TILE_PX } from './art'
import type { Block } from './slamFx'

/** Does it turn more than half of a blow away? */
export const turnsBlows = (archetype: string): boolean => (NPCS[archetype]?.resist?.physical ?? 1) < 0.5
/** And does fire get more than its due? */
export const firesBite = (archetype: string): boolean => (NPCS[archetype]?.resist?.burning ?? 1) > 1

export const SKID = {
  /** How long a streak is out, ticks. */
  ticks: 7,
  /** The white of the first instant. A calm picture goes without. */
  flash: 2,
  /** One body shows one of them at a time or so, however many are shooting at it. */
  apart: 4,
  /** On one screen. Past that the oldest goes. */
  most: 10,
} as const

/** Where a round was last seen, and where it was going. */
export interface Flight {
  x: number
  y: number
  vx: number
  vy: number
}

export interface Skid {
  /** Where on the hide, world px. */
  x: number
  y: number
  /** Which way the round was going, unit. */
  dx: number
  dy: number
  /** Which side of the body it came in on: -1 its left, 1 its right. */
  side: number
  tick: number
  /** No two skid quite alike: this much more, or less, to its side. Radians. */
  tilt: number
}

/** How far out from its middle the hide is, px. */
const HIDE_PX = 9

/** 0..1, the same on every phone. */
const scatter = (id: number, tick: number): number => {
  let h = Math.imul(id ^ 0x9e3779b9, 0x85ebca6b) ^ tick
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return ((h ^ (h >>> 16)) >>> 0) / 0x100000000
}

/** The mark of a round that struck the body at (x, y). With no round to go by it came
 * from `from`. */
export const skidOn = (id: EntityId, x: number, y: number, round: Flight | undefined, from: { x: number; y: number } | undefined, tick: number): Skid => {
  let [dx, dy] = round ? [round.vx, round.vy] : from ? [x - from.x, y - from.y] : [1, 0]
  const l = Math.hypot(dx, dy)
  ;[dx, dy] = l > 1e-6 ? [dx / l, dy / l] : [1, 0]
  // Past the middle on one side or the other, it leaves on that side.
  const off = round ? dx * (round.y - y) - dy * (round.x - x) : 0
  const side = Math.abs(off) > 0.05 ? Math.sign(off) : (id + tick) % 2 ? 1 : -1
  return { x: x * TILE_PX - dx * HIDE_PX, y: beltY(y) * TILE_PX - dy * HIDE_PX, dx, dy, side, tick, tilt: (scatter(id, tick) - 0.5) * 0.7 }
}

const WHITE = 0xffffff
const PALE = 0xd6e2ee
const STEEL = 0x8ea3b8

/** The streaks: turned from the round's heading by so much, how far they get, how
 * thick the head is. The long one goes on along the plate, the others chip off it. */
const STREAKS = [
  { turn: 1.5, reach: 38, head: 2 },
  { turn: 2.2, reach: 30, head: 2 },
  { turn: -2.0, reach: 24, head: 2 },
  { turn: 2.8, reach: 16, head: 1 },
] as const

/** The skid `s` ticks after the blow. Empty outside 0 .. SKID.ticks. */
export const skidBlocks = (k: Skid, s: number, calm: boolean): Block[] => {
  if (!(s >= 0) || s >= SKID.ticks) return []
  const f = Math.floor(s)
  const out: Block[] = []
  const put = (x: number, y: number, size: number, color: number, alpha = 1): void => {
    out.push({ x: Math.round(x - size / 2), y: Math.round(y - size / 2), w: size, h: size, color, alpha })
  }
  // Out fast, then spent: the head slows and the tail catches up with it.
  const gone = 1 - (1 - (f + 1) / SKID.ticks) ** 2
  const trail = (f / SKID.ticks) ** 1.4 * 0.85
  for (const { turn, reach, head } of STREAKS) {
    const a = (turn + k.tilt) * k.side
    const [ux, uy] = [k.dx * Math.cos(a) - k.dy * Math.sin(a), k.dx * Math.sin(a) + k.dy * Math.cos(a)]
    const [from, to] = [reach * trail, reach * gone]
    for (let d = Math.ceil(from); d < to; d += head) put(k.x + ux * d, k.y + uy * d, head, d > to - 6 ? PALE : STEEL)
    put(k.x + ux * to, k.y + uy * to, head, f < 4 ? WHITE : PALE)
  }
  if (!calm && f < SKID.flash) {
    const r = f === 0 ? 3 : 2
    out.push({ x: Math.round(k.x) - r, y: Math.round(k.y) - 1, w: r * 2, h: 2, color: WHITE, alpha: 1 })
    out.push({ x: Math.round(k.x) - 1, y: Math.round(k.y) - r, w: 2, h: r * 2, color: WHITE, alpha: 1 })
  }
  return out
}

/** Did this round come out of the hands of somebody standing at `at`? */
export const cameFrom = (round: Flight, at: { x: number; y: number }): boolean => {
  const l = Math.hypot(round.vx, round.vy)
  if (l < 1e-6) return false
  const [bx, by] = [round.x - at.x, round.y - at.y]
  return bx * round.vx + by * round.vy > 0 && Math.abs(bx * round.vy - by * round.vx) / l < 0.7
}

const SEEN_LATELY = 8

/** Which of the rounds seen lately struck the body at (x, y): the nearest, if it was
 * near and on its way there. */
export const roundThatStruck = <R extends Flight & { tick: number }>(rounds: Iterable<R>, x: number, y: number, tick: number): R | undefined => {
  let best: R | undefined
  let least = 3.5 // a friend's phone shows a round a few steps behind the news of it
  for (const r of rounds) {
    if (tick - r.tick > SEEN_LATELY) continue
    const [tx, ty] = [x - r.x, y - r.y]
    const far = Math.hypot(tx, ty)
    if (far >= least || tx * r.vx + ty * r.vy < -0.5 * Math.hypot(r.vx, r.vy)) continue
    least = far
    best = r
  }
  return best
}

/** A slow frame hears of a blow this many ticks after its flash is over, at most. */
const LATE = 5

/** Keeps the skids that are out, and decides which blows leave one. */
export class Plates {
  private out: Skid[] = []
  private readonly last = new Map<EntityId, { until: number; tick: number; turned: boolean }>()
  private readonly iced = new Set<EntityId>()
  private readonly rounds = new Map<EntityId, Flight & { tick: number }>()
  /** How many of your own shots have been seen to skid, and off whom the last one did. */
  mine: { times: number; archetype?: string } = { times: 0 }

  /** `e` was hurt at (x, y). Did its hide turn a blow, so that no round spark belongs
   * there? A burn hurts too, but leaves no flash (combat.ts): that one gets through. */
  struck(e: Entity | undefined, { x, y }: { x: number; y: number }, tick: number, me: Entity | undefined): boolean {
    if (!e || !turnsBlows(e.archetype) || e.playerCtl) return false
    const until = e.status?.hitFlashUntil ?? 0
    const before = this.last.get(e.id)
    if (!until || tick - until > LATE || (before && before.until === until && before.tick <= tick)) return false
    const quiet = !before || tick < before.tick || tick - before.tick >= SKID.apart
    // Ice does not skid: it breaks, and the blow with it is a hard one.
    const turned = !this.iced.has(e.id)
    this.last.set(e.id, { until, tick: quiet ? tick : before.tick, turned })
    if (turned && quiet) {
      const round = roundThatStruck(this.rounds.values(), x, y, tick)
      if (me && round && cameFrom(round, me.pos)) this.mine = { times: this.mine.times + 1, archetype: e.archetype }
      this.out.push(skidOn(e.id, x, y, round, me?.pos, tick))
      if (this.out.length > SKID.most) this.out.shift()
    }
    return turned
  }

  /** Is the flash on this body that of a blow it turned? Then it does not turn white:
   * that is what a body does that has been hurt. */
  shrugs(e: Entity): boolean {
    const l = this.last.get(e.id)
    return !!l?.turned && l.until === e.status?.hitFlashUntil
  }

  /** Once a frame, after the news of it: who stands in ice now, what is in the air, and
   * which skids are still out. */
  frame(entities: readonly Entity[], tick: number): readonly Skid[] {
    this.iced.clear()
    for (const e of entities) {
      if (e.fx?.frozen !== undefined) this.iced.add(e.id)
      if (e.kind !== 'projectile' || e.dead) continue
      // A friend's phone is told where a round is, not how fast it goes.
      const was = this.rounds.get(e.id)
      const { x, y } = e.pos
      let [vx, vy] = [e.vel.x, e.vel.y]
      if (!vx && !vy && was) [vx, vy] = x === was.x && y === was.y ? [was.vx, was.vy] : [x - was.x, y - was.y]
      this.rounds.set(e.id, { x, y, vx, vy, tick })
    }
    for (const [id, r] of this.rounds) if (tick < r.tick || tick - r.tick > SEEN_LATELY) this.rounds.delete(id)
    this.out = this.out.filter((k) => tick >= k.tick && tick - k.tick < SKID.ticks)
    for (const [id, l] of this.last) if (tick < l.tick || tick - l.tick > 90) this.last.delete(id)
    return this.out
  }
}

