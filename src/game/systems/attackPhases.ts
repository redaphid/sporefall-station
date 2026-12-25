// The COMMITTED BLOW (issue #1): wind-up → active → recover.
//
// An archetype with an `attack` row (data/npcs.ts) no longer swings the instant
// its weapon is off cooldown. It plants and winds up with its facing locked,
// surges down that line while the blow is live, then stands spent. The blow
// lands where it was aimed, not where the target is now, which is what gives
// the dodge roll something to dodge.
//
// This file is the phase bookkeeping and what everyone else may read of it
// (combat's jolt, the wire, the renderer). It imports no combat code, so combat
// can import it. The swing itself, and the choice to start one, live in
// systems/ai.ts.
//
// Every window is a pair of absolute ticks on `ai.attack`, so a snapshot taken
// mid wind-up resumes on the same tick it would have.

import { WEAPONS } from '../data/items'
import { NPCS, type AttackPattern } from '../data/npcs'
import type { AttackPhase, AttackState, Entity } from '../entity'
import { SIM_RATE } from '../types'
import type { World } from '../world'
import { cos, sin } from '../simTrig'

/** Phases by wire code (index + 1; 0 = no attack). Append only, at most 3:
 * the snapshot carries it in two flag bits (net/protocol/messages.ts). */
export const ATTACK_PHASES: readonly AttackPhase[] = ['windup', 'active', 'recover']

export const attackPattern = (e: Entity): AttackPattern | undefined => NPCS[e.archetype]?.attack

/** The blow a body is committed to, on the host (`ai.attack`) and on a co-op
 * client, which holds no AI state and reads the snapshot's phase instead. */
export const shownAttack = (e: Entity): AttackState | undefined => e.ai?.attack ?? e.attackShown

/** The phase `phase` of `p`, begun on tick `since`. */
export const phaseAt = (p: AttackPattern, phase: AttackPhase, since: number): AttackState => ({
  phase,
  since,
  until: since + p[phase],
})

/** Tiles the body travels between its first and last chance to land the blow. */
const surge = (p: AttackPattern): number => (p.lunge * (p.active - 1)) / SIM_RATE

/** Centre-to-centre distance to a target of `targetRadius` at which a body
 * starts its wind-up: the range it always swung from, plus what the surge will
 * cover. A target that stands still from here is reached. */
export const windupRange = (p: AttackPattern, weaponRange: number, targetRadius: number): number =>
  weaponRange + targetRadius + surge(p)

/** How far down its line the blow can reach, tiles from the body's centre as it
 * stood in the wind-up: what the ground tell draws (render/windupFx.ts). */
export const blowReach = (e: Entity, p: AttackPattern): number =>
  (WEAPONS[e.combat?.weapon ?? NPCS[e.archetype].weapon] ?? WEAPONS.fists).range + e.radius + surge(p)

/** Is `t` in the lane the blow travels? The lane runs from the attacker along
 * its locked facing and is `lane` wide either side, edge to edge with `t`. */
export const inLane = (e: Entity, t: Entity, p: AttackPattern): boolean => {
  const fx = cos(e.facing)
  const fy = sin(e.facing)
  const dx = t.pos.x - e.pos.x
  const dy = t.pos.y - e.pos.y
  return dx * fx + dy * fy >= 0 && Math.abs(dx * fy - dy * fx) <= p.lane + t.radius
}

/** `e` is stunned, frozen or asleep: drop a blow that can no longer happen. One
 * already spent serves its recovery out, so a stun can never shorten it. */
export const dropAttack = (w: World, e: Entity): void => {
  const a = e.ai?.attack
  if (a && (a.phase !== 'recover' || w.tick >= a.until)) delete e.ai!.attack
}

/** A blow of `amount` hp just landed on `e`. True if it is committed to a blow
 * of its own and shrugs this one off: planted, it neither stops nor gives
 * ground. At or over the pattern's `poise` the footing goes instead, and the
 * wind-up collapses into a full recovery. */
export const shrugsOff = (w: World, e: Entity, amount: number): boolean => {
  const a = e.ai?.attack
  const p = attackPattern(e)
  if (!a || !p || a.phase === 'recover') return false
  if (amount < p.poise) return true
  e.ai!.attack = phaseAt(p, 'recover', w.tick)
  return false
}
