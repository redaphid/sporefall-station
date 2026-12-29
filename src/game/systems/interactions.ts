// The element INTERACTION matrix — the cross-element combinations that make the
// genre emergent. Re-expressed from observed Streets of Rogue behavior, not
// ported. The rules that live here:
//
//   WET + ELECTRIC ⇒ CHAIN. Electrocuting a wet body arcs through the connected
//     puddle: every wet body it can reach is electrified too, and each wet body
//     takes electrocution damage. Grounded in StatusEffects.cs (~L8133): an
//     agent gaining "Electrocuted" while `underWater || spillWater` takes
//     ChangeHealth(-20) (-30 fully underwater). A DRY electrocuted agent is only
//     immobilized (CantDoAnything), taking no water damage — so the arc conducts
//     through wet bodies only and a dry body is a dead end. A PLAYER that
//     cannot act (shocked, frozen, stunned, asleep), or is in the immunity gap
//     after a shock or freeze, conducts but takes no electrocution: the
//     anti-chain-lock guards the harm as well as the hold, so an arc only hurts
//     a player who was free to walk out of the water.
//
// The matrix's other two rules live where their trigger is: SHATTER-on-impact in
// combat.applyDamage (a hit on a frozen body), and IMMOBILIZE (frozen/electrified
// ⇒ CantDoAnything) as `isImmobilized`, gated in movement/combat/ai. Fire↔frost
// needs no code: burn is damage-over-time (elementSystem), never an impact, so a
// frozen body burns to death normally and does not shatter — matching the
// reference (there is NO "fire thaws a living frozen agent" rule).
//
// Determinism: the chain is a breadth-first flood over w.entities in ascending
// id order, no randomness; it fully resolves within the call that starts it.

import { isAsleep } from '../asleep'
import { ELEMENTS } from '../data/elements'
import { resistMult, type Entity } from '../entity'
import type { EntityId } from '../types'
import type { World } from '../world'
import { blame } from './blame'
import { hurt, kill } from './combat'
import { addStatus, controlBlocked, isMovementLocked, isWet } from './statusFx'
import { passOn } from './tether'
import { vlen } from '../simMath'

/** hp a wet body loses per electrocution (StatusEffects.cs spillWater case). */
const ELEC_DAMAGE = 20
/** How close two wet bodies must be for the arc to jump between them (tiles). */
const CHAIN_RADIUS = 1.6
/** How far a shock leaps from the body it hit to the nearest other NPC, wet or
 * dry (tiles). One leap only, and never onto a player. */
export const ARC_JUMP_RADIUS = 2.5

export const freeze = (w: World, e: Entity): void => addStatus(w, e, 'frozen', ELEMENTS.frozen.durationTicks)

export const wet = (w: World, e: Entity): void => addStatus(w, e, 'wet', ELEMENTS.wet.durationTicks)

const near = (a: Entity, b: Entity): boolean => vlen(a.pos.x - b.pos.x, a.pos.y - b.pos.y) <= CHAIN_RADIUS

/** The nearest living non-player body within ARC_JUMP_RADIUS of `from` that the
 * arc hasn't touched and that didn't fire the shock. Ties keep the earlier
 * entity (ascending id). */
const arcJumpTarget = (w: World, from: Entity, seen: Set<Entity>, source?: EntityId): Entity | undefined => {
  let best: Entity | undefined
  let bestD = ARC_JUMP_RADIUS
  for (const n of w.entities) {
    // An NPC stun gunner fights from inside leap range, so its own bolt must
    // never jump back onto it.
    if (seen.has(n) || n.dead || !n.health || !n.ai || n.playerCtl || n.id === source) continue
    const d = vlen(from.pos.x - n.pos.x, from.pos.y - n.pos.y)
    if (d > bestD) continue
    bestD = d
    best = n
  }
  return best
}

/** Zap `origin`: it becomes electrified (immobilized), then the arc LEAPS once
 * to the nearest other NPC (a player is never a leap target, and a shocked
 * player never throws a leap). Any wet body the arc reaches floods the
 * connected wet cluster — every reachable wet body is electrified and takes
 * electrocution damage. A dry body is a dead end for the flood. `source` (who
 * fired it) is never the leap target; a wet source standing in the flooded
 * puddle still conducts. */
export const shock = (
  w: World,
  origin: Entity,
  ticks = ELEMENTS.electrified.durationTicks,
  source?: EntityId,
): void => {
  const seen = new Set<Entity>()
  const queue: Entity[] = [origin]
  /** Through the water: who had it before them. */
  const cameFrom = new Map<Entity, EntityId>()
  while (queue.length) {
    const e = queue.shift()!
    if (seen.has(e) || e.dead || isAsleep(e)) continue
    seen.add(e)
    const guarded = e.playerCtl !== undefined && (controlBlocked(w, e) || isMovementLocked(e))
    addStatus(w, e, 'electrified', ticks)
    if (e === origin && !origin.playerCtl) {
      const leap = arcJumpTarget(w, origin, seen, source)
      if (leap) {
        w.events.push({ type: 'shock', x: leap.pos.x, y: leap.pos.y, targetId: leap.id, fromId: origin.id })
        queue.push(leap)
      }
    }
    if (!isWet(e)) continue // dry: immobilized only, no water damage, no arc
    // #78 damage affinity, keyed by the status id like the DOT path. An immune
    // body takes nothing but still conducts the arc below.
    const dmg = Math.round(ELEC_DAMAGE * resistMult(e, 'electrified'))
    if (e.health && !e.playerCtl?.downed && !guarded && dmg > 0) {
      // A downed body is out of the fight — shock damage can't re-kill it (#52).
      const whose = e.playerCtl && { amount: dmg, ...blame(w, e, dmg, 'electrified', source) }
      const had = e.health.hp
      hurt(w, e.health, dmg)
      const fromId = cameFrom.get(e)
      w.events.push({ type: 'shock', x: e.pos.x, y: e.pos.y, targetId: e.id, ...(fromId !== undefined && { fromId }), ...whose })
      passOn(w, e, dmg, had)
      if (e.health.hp <= 0) kill(w, e)
    }
    for (const n of w.entities) {
      if (seen.has(n) || n.dead || !isWet(n) || !near(e, n)) continue
      if (!queue.includes(n)) cameFrom.set(n, e.id)
      queue.push(n)
    }
  }
}
