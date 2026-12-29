// The generic status/element framework. Effects attach to an entity's `fx`
// component, tick, and expire on their own; reapplying one restarts its clock.
// Each entry stores an ABSOLUTE expiry tick (`until = world.tick + duration`),
// never a mutable countdown — so expiry is a pure function of world.tick and a
// mid-effect snapshot restores with nothing to fix up. Mirrors brain's `fx`.

import { isAsleep } from '../asleep'
import { resistMult, type Entity, type Fx } from '../entity'
import type { EntityId, SimEvent } from '../types'
import type { World } from '../world'
import { shock } from './interactions'
import { tie } from './tether'
import { cos, sin } from '../simTrig'

// ── Anti-chain-lock for immobilize statuses ────────────────────────────────
// `electrified` (stunGun, 45t on a 24t cooldown) and `frozen` (freeze ray/grenade,
// 120t) are CantDoAnything states. Left naive, `addStatus` REFRESHES the expiry on
// every hit — so a single attacker firing faster than the effect's duration (24 < 45)
// resets it forever: ZERO free ticks, an inescapable perma-lock. The fix, centralized
// here, gives every immobilize application three guarantees, all tick-based (no
// Date/Math.random — determinism preserved) and stored on `Entity.lockout` so it
// snapshots/replays byte-for-byte:
//
//  1. NO REFRESH while active. A hit landing during the current lock is IGNORED —
//     it can't extend the window — so the first lock always runs exactly its own
//     duration and no more.
//  2. POST-IMMOBILIZE IMMUNITY (`IMMOBILIZE_IMMUNE_TICKS`). When a lock ends, the
//     SAME immobilize can't re-start for a short window → a guaranteed block of free
//     ticks every cycle. Against a 24t-cooldown stunGun this alone turns a perma-lock
//     into a ~45-on / ~27-free sawtooth (was 0 free).
//  3. DIMINISHING RETURNS. Successive locks in one "hot" chain are halved by tier
//     (45 → 22 → 11 → 5 → 2 → 1 → 0), so sustained pressure converges: the victim's
//     immobilized time per cycle shrinks toward nothing while free time grows. A hit
//     after the chain cools (`IMMOBILIZE_CHAIN_TICKS` of no hits) starts fresh at full
//     duration — so a single, isolated stun still bites for its whole intended length.
//
// Scoped to immobilize kinds ONLY: DOTs (burning, poisoned, spore) and buffs (wet,
// hasted) keep the plain refresh-on-reapply behaviour. Legacy `stun`/`sleep` ride
// their own per-tick timers (applyStatus, below) and are untouched.

/** Statuses that fully immobilize (CantDoAnything) and get the anti-chain-lock. */
export const IMMOBILIZE_STATUSES: ReadonlySet<string> = new Set(['electrified', 'frozen'])

/** Ticks of guaranteed immunity after an immobilize ends, during which the SAME
 * immobilize cannot re-start. The counterplay floor: a 24t-cooldown attacker can't
 * re-lock instantly, so the victim always gets actionable free ticks. ~0.6s @30tps. */
export const IMMOBILIZE_IMMUNE_TICKS = 18

/** Ticks a lock chain stays "hot" after its active window ends. Hits within it are
 * diminished (halved per tier); after it the chain cools and re-locks at full. 3s. */
export const IMMOBILIZE_CHAIN_TICKS = 90

/** Diminished grant for the `tier`-th lock of a hot chain: full at tier 1, then
 * halved each tier (45 → 22 → 11 → …), flooring to 0 (a no-op lock) once tiny. */
const diminishedGrant = (baseTicks: number, tier: number): number => {
  let grant = baseTicks
  for (let t = 1; t < tier && grant > 0; t++) grant = Math.floor(grant / 2)
  return grant
}

/** Control effects share ONE guard: a body is under at most one of them at a
 * time and gets the immunity gap after each, whatever the kind. Otherwise a
 * shock landing as the ice melts (or a panic as the shock ends) chains two locks
 * back to back and holds the victim longer than any single element can. */
const CONTROL_KINDS = ['frozen', 'electrified', 'panic'] as const

export const controlBlocked = (w: World, e: Entity): boolean =>
  isImmobilized(e) || isPanicking(w, e) || CONTROL_KINDS.some((k) => w.tick < (e.lockout?.[k]?.guardUntil ?? 0))

/** Land an immobilize under the anti-chain-lock rules (see the block comment). */
const applyImmobilize = (w: World, e: Entity, kind: string, durationTicks: number, source?: EntityId): void => {
  const fx = (e.fx ??= {})
  const lockout = (e.lockout ??= {})
  const track = lockout[kind]
  const hot = track !== undefined && w.tick < track.chainUntil
  if (controlBlocked(w, e)) {
    // Can't (re)immobilize right now: grant NO new lock time, but keep the chain
    // hot so the diminishing tier carries to the next legal application.
    if (track) track.chainUntil = w.tick + IMMOBILIZE_CHAIN_TICKS
    return
  }
  // Free to start a fresh lock — diminished if the chain is still hot.
  const tier = hot ? track.tier + 1 : 1
  const grant = diminishedGrant(durationTicks, tier)
  const endTick = w.tick + Math.max(grant, 0)
  if (grant > 0) fx[kind] = { until: endTick, source }
  else delete fx[kind] // a fully-diminished lock is a no-op; leave nothing immobilizing
  lockout[kind] = { tier, guardUntil: endTick + IMMOBILIZE_IMMUNE_TICKS, chainUntil: endTick + IMMOBILIZE_CHAIN_TICKS }
}

/** Shortest gap between two hisses from one body. Without it, a body standing
 * where a flooded cell is also on fire is soaked by the tide and dried by the fire
 * on EVERY tick, which would push 30 events a second down a BLE link. At half a
 * second it reads as water boiling off for as long as the two keep meeting. */
export const STEAM_GAP_TICKS = 15

/** Fire and water met on `e`: push the event that says so, unless this body
 * already hissed within the gap. The clock is a `lockout` entry only because that
 * is where per-body tick guards live and get pruned. It blocks no status. */
const hiss = (w: World, e: Entity, ev: SimEvent): void => {
  const lockout = (e.lockout ??= {})
  if (w.tick < (lockout.steam?.guardUntil ?? 0)) return
  const until = w.tick + STEAM_GAP_TICKS
  lockout.steam = { tier: 1, guardUntil: until, chainUntil: until }
  w.events.push(ev)
}

/** Attach `kind` to `e`, expiring `durationTicks` from now. Non-immobilize effects
 * refresh an existing entry; immobilize kinds route through the anti-chain-lock rules
 * (`applyImmobilize`). Dead entities gain nothing; non-positive durations no-op. */
export const addStatus = (w: World, e: Entity, kind: string, durationTicks: number, source?: EntityId): void => {
  if (e.dead || isAsleep(e)) return
  if (!(durationTicks > 0)) return
  if (IMMOBILIZE_STATUSES.has(kind)) return applyImmobilize(w, e, kind, durationTicks, source)
  // Water and fire cancel: a wet body can't catch (the flame just dries it), and
  // soaking a burning body puts it out. Both say so with a puff of steam, or the
  // fire that did nothing looks like a bug (#147).
  if (kind === 'burning' && isWet(e)) {
    removeStatus(e, 'wet')
    return hiss(w, e, { type: 'steam', x: e.pos.x, y: e.pos.y, entityId: e.id })
  }
  if (kind === 'wet' && hasStatus(e, 'burning')) {
    removeStatus(e, 'burning')
    hiss(w, e, { type: 'burnDoused', x: e.pos.x, y: e.pos.y, entityId: e.id, remainingTicks: 0 })
  }
  if (kind === 'burning') panic(w, e, source)
  const fx: Fx = (e.fx ??= {})
  // A refresh continues the same status, so it keeps what its damage has prepaid.
  fx[kind] = { ...fx[kind], until: w.tick + durationTicks, source }
}

export const removeStatus = (e: Entity, kind: string): void => {
  if (e.fx) delete e.fx[kind]
}

export const hasStatus = (e: Entity, kind: string): boolean => e.fx !== undefined && e.fx[kind] !== undefined

/** Apply one status to one entity — the single place item/element effects land.
 * `sleep` and `slip`/`stun` route to the proven legacy per-tick timers (which
 * already immobilize and wake-on-damage); everything else is an fx effect. */
export const applyStatus = (w: World, e: Entity, status: string, ticks: number, source?: EntityId): void => {
  if (isAsleep(e)) return
  // `sleep` and `stun`/`slip` ride legacy per-tick counters on `e.status` rather
  // than `fx`, so they never went through `applyImmobilize` and had NO
  // anti-chain-lock at all — `e.status.stun = ticks` was a flat overwrite that
  // re-armed the clock on every hit. They immobilize just as totally as `frozen`
  // does, so the perma-lock the guard exists to prevent was wide open here: a
  // sledgehammer stuns for 20 ticks on a 28-tick swing (safe from one attacker),
  // but it is not archetype-locked — it sits in NPC_ARSENAL, so ordinary mobs
  // roll it, and two of them swinging out of phase reset the stun forever while
  // 26-damage blows keep landing. Alert escalation converging a floor on one
  // player is exactly that situation.
  //
  // Route them through the SAME lockout bookkeeping. `guardLegacyLock` returns
  // the ticks this application is actually allowed to grant: 0 while a lock is
  // already running or during the post-lock immunity, and a diminished grant for
  // successive locks in one hot chain. Determinism is preserved — it is all
  // absolute ticks on `e.lockout`, which snapshots like everything else.
  if (status === 'sleep') {
    if (e.status) e.status.sleep = Math.max(e.status.sleep, guardLegacyLock(w, e, 'sleep', ticks))
    return
  }
  if (status === 'slip' || status === 'stun') {
    if (e.status) e.status.stun = Math.max(e.status.stun, guardLegacyLock(w, e, 'stun', ticks))
    return
  }
  // A shock is never just a status: it arcs (interactions.shock).
  if (status === 'electrified') return shock(w, e, ticks, source)
  // A line is no status of either body: it is between two (systems/tether.ts).
  if (status === 'tethered') return tie(w, e, ticks, source)
  addStatus(w, e, status, ticks, source)
}

// ── Burning ⇒ PANIC ────────────────────────────────────────────────────────
// Catching fire makes an NPC drop the fight and bolt away from whoever lit it.
// Panic is a control effect, so it rides the same lockout guard as stun/sleep
// (`lockout.panic`): no refresh while panicking, an immunity window after, and
// halving across a hot chain. A flamethrower held on one target panics it once
// at full length and then barely at all — it can't keep an enemy out of the
// fight. Bosses and fireproof bodies never panic.

/** Ticks a freshly-lit body spends running before it steadies (first in a chain). */
export const PANIC_TICKS = 60

/** Panicking at `tick`. Takes a bare tick so the renderer can ask too. */
export const panicAt = (e: Entity, tick: number): boolean => (e.lockout?.panic?.activeUntil ?? 0) > tick

export const isPanicking = (w: World, e: Entity): boolean => panicAt(e, w.tick)

const panic = (w: World, e: Entity, source?: EntityId): void => {
  if (!e.ai || e.archetype === 'boss' || resistMult(e, 'burning') <= 0) return
  if (controlBlocked(w, e)) {
    const track = e.lockout?.panic
    if (track) track.chainUntil = w.tick + IMMOBILIZE_CHAIN_TICKS
    return
  }
  if (guardLegacyLock(w, e, 'panic', PANIC_TICKS) <= 0) return
  const lighter = source !== undefined ? w.byId.get(source) : undefined
  // No lighter (a fire cell, a barrel): bolt straight ahead, away from a point
  // just behind the body — never the body's own position, which has no "away".
  e.ai.panicFrom = lighter
    ? { x: lighter.pos.x, y: lighter.pos.y }
    : { x: e.pos.x - cos(e.facing), y: e.pos.y - sin(e.facing) }
  e.ai.thinkAt = w.tick
}

/**
 * Anti-chain-lock for the legacy counter-based immobilizes (`stun`/`sleep`).
 * Mirrors `applyImmobilize`'s three guarantees — no refresh while active, a
 * post-lock immunity window, and diminishing returns across a hot chain — but
 * returns a tick GRANT instead of writing `fx`, because these two effects live
 * on `e.status` counters that other systems decrement directly.
 */
const guardLegacyLock = (w: World, e: Entity, kind: string, durationTicks: number): number => {
  const lockout = (e.lockout ??= {})
  const track = lockout[kind]
  const hot = track !== undefined && w.tick < track.chainUntil
  const lockedNow = track !== undefined && w.tick < (track.activeUntil ?? 0)
  const immuneNow = track !== undefined && w.tick < track.guardUntil
  if (lockedNow || immuneNow) {
    // Not allowed to (re)lock: grant nothing, but keep the chain hot so the next
    // legal application is still diminished.
    if (track) track.chainUntil = w.tick + IMMOBILIZE_CHAIN_TICKS
    return 0
  }
  const tier = hot ? track.tier + 1 : 1
  const grant = diminishedGrant(durationTicks, tier)
  const endTick = w.tick + Math.max(grant, 0)
  lockout[kind] = {
    tier,
    activeUntil: endTick,
    guardUntil: endTick + IMMOBILIZE_IMMUNE_TICKS,
    chainUntil: endTick + IMMOBILIZE_CHAIN_TICKS,
  }
  return Math.max(grant, 0)
}

export const isFrozen = (e: Entity): boolean => hasStatus(e, 'frozen')

export const isWet = (e: Entity): boolean => hasStatus(e, 'wet')

/** Frozen or electrified: the game's `CantDoAnything` states — a body that can
 * neither move nor act until the status runs out. Movement, combat and AI all
 * gate on this. */
export const isImmobilized = (e: Entity): boolean => hasStatus(e, 'frozen') || hasStatus(e, 'electrified')

/** Every status that stops a body walking: the legacy stun/sleep counters plus
 * the fx immobilizes. The host's movementSystem and the co-op client's
 * prediction (netClient.stepSelf) both gate on this, so they cannot disagree. */
export const isMovementLocked = (e: Entity): boolean =>
  (e.status !== undefined && (e.status.stun > 0 || e.status.sleep > 0)) || isImmobilized(e)

/** Expire every effect whose tick has arrived. Pure function of world.tick, so
 * it behaves identically whether the world ran unbroken or was restored. */
export const statusFxSystem = (w: World): void => {
  for (const e of w.entities) {
    if (e.fx) {
      for (const kind of Object.keys(e.fx)) {
        if (e.fx[kind].until <= w.tick) delete e.fx[kind]
      }
    }
    // Prune anti-chain-lock trackers once their chain has fully cooled — the next
    // immobilize then starts a fresh chain (tier 1, full duration).
    if (e.lockout) {
      for (const kind of Object.keys(e.lockout)) {
        if (e.lockout[kind].chainUntil <= w.tick) delete e.lockout[kind]
      }
    }
  }
}
