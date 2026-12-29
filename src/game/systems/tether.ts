// Tether: two bodies on one line. A round that carries it marks whom it hits, and the
// next one hit is tied to them. What either loses, the other feels.
//
//   ONE LINE PER PLAYER. While it stands, further hits tie nothing. It runs its time
//     from the tick it was tied; nothing makes it longer.
//   ONE STEP. What comes over the line has arrived. It does not go on over a friend's
//     line, nor back, so no ring of tied bodies can burn itself up.
//   WHOEVER HAS NO HANDS. Only a creature that is no player can be tied, and no crate. A friend in
//     the way takes the round as ever, and the line goes past them.
//
// Every loss counts, whoever dealt it and whatever it was: a rivet, a swing, a blast,
// fire, a shock. Armour has had its say with the one who was hit: the other feels half of
// what that one LOST, plate or no plate. So the soft one is the way into the hard one.
// It is no blow: no shove, no i-frames, no ice breaking.
//
// The state is one optional field on the player who tied it, in absolute ticks. No dice.

import type { Entity } from '../entity'
import { SIM_RATE, type EntityId, type SimEvent } from '../types'
import type { World } from '../world'
import { hurt, kill, FLASH_TICKS } from './combat'
import { vlen } from '../simMath'

/** How long a line holds, and how long a mark waits for its second. */
export const TETHER_TICKS = 4 * SIM_RATE
/** Further apart than this (tiles) and it snaps. */
export const TETHER_REACH = 6
/** The part of a loss that goes over. */
export const TETHER_SHARE = 0.5

/** `a` is marked; with `b` there the two are tied. Either way until tick `until`. */
export interface TetherLine {
  a: EntityId
  b?: EntityId
  until: number
}

const ties = (e: Entity | undefined): e is Entity =>
  e !== undefined && e.kind === 'npc' && e.health !== undefined && !e.dead && e.health.hp > 0

const apart = (a: Entity, b: Entity): number => vlen(a.pos.x - b.pos.x, a.pos.y - b.pos.y)

/** What `t` still is at `tick`, or nothing. When one of two falls, the other is marked
 * for the next. The screen asks the same of a line it was told about. */
export const tetherNow = (t: TetherLine | undefined, tick: number, find: (id: EntityId) => Entity | undefined): TetherLine | undefined => {
  if (!t || tick >= t.until) return undefined
  const a = find(t.a)
  if (t.b === undefined) return ties(a) ? t : undefined
  const b = find(t.b)
  if (ties(a) && ties(b)) return apart(a, b) <= TETHER_REACH ? t : undefined
  const left = ties(a) ? a : ties(b) ? b : undefined
  return left && { a: left.id, until: t.until }
}

const standing = (w: World, owner: Entity): TetherLine | undefined => tetherNow(owner.playerCtl?.tether, w.tick, (id) => w.byId.get(id))

/** `owner`'s round, or swing, or blast has landed on `e`. */
export const tie = (w: World, e: Entity, ticks: number, source: EntityId | undefined): void => {
  const owner = source === undefined ? undefined : w.byId.get(source)
  if (!owner?.playerCtl || !ties(e)) return
  const t = standing(w, owner)
  if (t?.b !== undefined) return
  const marked = t && w.byId.get(t.a)
  // Still the same one: the mark is renewed once half its time is gone. That is time
  // enough to turn round in, and a guest hears of it every other second, not every round.
  if (marked === e && t!.until - w.tick > ticks / 2) return
  if (!marked || marked === e || apart(marked, e) > TETHER_REACH) {
    owner.playerCtl.tether = { a: e.id, until: w.tick + ticks }
    w.events.push({ type: 'tether', by: owner.id, a: e.id, ticks })
    return
  }
  owner.playerCtl.tether = { a: marked.id, b: e.id, until: w.tick + ticks }
  w.events.push({ type: 'tether', by: owner.id, a: marked.id, b: e.id, ticks })
}

/** `e` is about to lose `amount` hp out of `had`, through its own armour already: let
 * whoever is tied to it have their part. Call it before `e` is killed. */
export const passOn = (w: World, e: Entity, amount: number, had: number): void => {
  const lost = Math.min(amount, had) // what is more than the body had hurts nobody
  if (e.kind !== 'npc' || !(lost > 0)) return
  let told: Set<Entity> | undefined
  for (const owner of w.entities) {
    if (!owner.playerCtl?.tether) continue
    const t = owner.playerCtl.tether
    if (t.b === undefined || (t.a !== e.id && t.b !== e.id) || w.tick >= t.until) continue
    const other = w.byId.get(t.a === e.id ? t.b : t.a)
    // Two players tied the same two: it is still one loss.
    if (!ties(other) || told?.has(other) || apart(e, other) > TETHER_REACH) continue
    ;(told ??= new Set()).add(other)
    const part = Math.round(lost * TETHER_SHARE)
    if (part <= 0) continue
    hurt(w, other.health!, part)
    if (other.status) {
      other.status.hitFlashUntil = w.tick + FLASH_TICKS
      other.status.sleep = 0
    }
    w.events.push({ type: 'hit', x: other.pos.x, y: other.pos.y, targetId: other.id, amount: part })
    if (other.health!.hp <= 0) kill(w, other)
  }
}

/** Every line that is up, told again with what is left of its time: for whoever was not
 * there when it was tied. */
export const tethersInForce = (w: World): SimEvent[] =>
  w.entities.flatMap((e) => {
    const t = standing(w, e)
    return t ? [{ type: 'tether' as const, by: e.id, a: t.a, ...(t.b !== undefined && { b: t.b }), ticks: t.until - w.tick }] : []
  })

/** Let go of what has run out, snapped or fallen. */
export const tetherSystem = (w: World): void => {
  for (const e of w.entities) {
    if (!e.playerCtl?.tether) continue
    const t = standing(w, e)
    if (t) e.playerCtl.tether = t
    else delete e.playerCtl.tether
  }
}
