// The one AI system. Every thinking entity carries an `ai` component whose
// `behavior` id selects a registered bundle of considerations (behaviors.ts);
// this system runs the think (decide → goal), records the "why" on the entity
// (lastScores/goal/goalSince + `aiGoal` events), and executes the chosen goal
// through steering. No archetype-specific code paths — swap the component,
// swap the brain.

import { weaponDrawn } from '../aiming'
import { WEAPONS } from '../data/items'
import { DRAW_REARM_TICKS, NPCS, type AttackPattern } from '../data/npcs'
import type { AiState, Entity } from '../entity'
import { hasLineOfSight } from '../los'
import { isSolidTile } from '../levelgen/level'
import { circleFits } from './movement'
import { findPath } from '../path'
import { emitFear, isBlocked, type World } from '../world'
import {
  ALERT,
  BREACH,
  DRAWN,
  EMPLACE,
  FALLBACK,
  FLANK,
  FORMUP,
  FORTIFY,
  GARRISON,
  GUARD,
  PATROL,
  RETREAT,
  RING,
  SCAVENGE,
  SEARCH,
  STACK,
  STAGE,
  TEND,
  WORK,
  BATTLE,
  FLEE,
  INVESTIGATE,
  PURSUE,
} from './goalCodes'
import { commitTicks, decide } from './behaviors'
import { activitySystem, claimSeat, isActivityCode, releaseSeat, seatPoint, SEAT_ARRIVE, sitDown } from './activities'
import { attackPattern, dropAttack, inLane, phaseAt, windupRange } from './attackPhases'
import { fireWeapon, meleeTarget } from './combat'
import { perceives, sightTo, type Goal } from './goals'
import { MISDEED_HATE, addHate } from './relationships'
import { isRolling } from './roll'
import { isImmobilized, isPanicking } from './statusFx'
import { vlen } from '../simMath'
import { atan2, cos, sin } from '../simTrig'

const THINK_INTERVAL = 5 // ~6Hz per NPC at 30Hz sim, phase-spread by id
const WANDER_RADIUS = 4
/** Ticks an alerted guard commits to charging the reported spot before
 * re-arbitrating — long enough to close the gap and perceive the culprit itself. */
const ALERT_CHASE_TICKS = 45
/** Close enough to a sought entity to act on it (alert a guard). */
const ALERT_REACH = 1.4
/** Close enough to a sought pickup to grab it. */
const SCAVENGE_REACH = 0.55
/** Goal codes whose adoption (or abandonment) is worth a world event. */
export const NOTABLE_GOALS = new Set([BATTLE, PURSUE, FLEE, ALERT, SEARCH, SCAVENGE])
/** Ticks of no movement progress toward an unseen chase goal before the trail
 * is declared cold — the safety net under the router (bodies can jam a door). */
const STALL_TICKS = 45
/** Movement below this distance across STALL_TICKS counts as no progress. */
const STALL_DIST = 0.5
/** Steps without headway before an errand stops trusting the straight line and
 * goes round by tile centres: a body a hair off true snags on a door frame. */
const SNAG_STEPS = 20
/** Steps without headway before an errand is dropped and thought about again. */
const GIVE_UP_STEPS = 60
/** Group-layer placement goals (systems/groups.ts): tactical moves, not strolls.
 * They walk at full pace and skip the arrive-and-look-around beat, exactly as
 * squad formation already did — a raider taking its muster slot, a hound its
 * ring slot or a sapper its door does not stop to admire the view. */
export const TACTICAL = new Set([FORMUP, FLANK, STAGE, GUARD, EMPLACE, BREACH, FALLBACK, TEND, RING])
/** The group layer's own moves (not the squad's): these also steer with the
 * strict swept-circle line check — see `sweptClear`. */
export const GROUP_MOVES = new Set([STAGE, GUARD, EMPLACE, BREACH, FALLBACK, TEND, RING])
const isGroupMove = (goal: string | undefined): boolean => goal !== undefined && GROUP_MOVES.has(goal)

// ── Routing (path.ts) tuning ───────────────────────────────────────────────
/** Ticks between route recomputes per NPC (+ id stagger, so repaths spread). */
const REPATH_TICKS = 20
/** Per-entity stagger modulus added to REPATH_TICKS — no repath tick spikes. */
const REPATH_STAGGER = 7
/** Close enough to a route node to advance to the next. */
const NODE_ARRIVE = 0.45
/** The goal drifting this far from a cached route's goal forces a recompute. */
const GOAL_DRIFT = 1.3
/** Within this range of a closed door on the route, the walker shoves it open. */
const DOOR_OPEN_RANGE = 1.1
/** Stand-and-scan pause after arriving at a destination (~1.2s). */
export const SCAN_TICKS = 36
/** The scan sweeps facing one notch every SCAN_STEP ticks. */
const SCAN_STEP = 12
const SCAN_TURN = 0.9
/** How far ahead the flee steering probes for a wall before re-aiming. */
const FLEE_PROBE = 1.2
/** Ray step for that probe. Must be well under a tile so no tile the body would
 * cross is skipped; 0.25 gives 4+ samples per tile on the axis-aligned worst
 * case for 8 directions on only the entities actually fleeing. */
const FLEE_PROBE_STEP = 0.25
/** Ticks a fleeing body may make no headway before it stops trying to run and
 * re-decides. The last-resort net under the probe: a body genuinely boxed in
 * (a sealed closet, a doorway plugged by the thing chasing it) has no open
 * direction to find, and without this it grinds into the wall forever. */
const FLEE_STALL_TICKS = 30

/** Per-tick door context for steering: closed doors split by openability, and
 * the door entity per tile so a walker can shove one open on contact. Built
 * ONCE per aiSystem pass (the same O(entities) sweep movement does). */
interface DoorCtx {
  /** Tile keys of closed, UNLOCKED doors — routable at a cost; open on contact. */
  closedDoors: Set<number>
  /** Tile keys of closed LOCKED/overgrown doors — walls to an ordinary NPC. */
  lockedDoors: Set<number>
  doorByTile: Map<number, Entity>
}

const buildDoorCtx = (w: World): DoorCtx => {
  const lw = w.level.w
  const ctx: DoorCtx = { closedDoors: new Set(), lockedDoors: new Set(), doorByTile: new Map() }
  for (const d of w.entities) {
    if (!d.door || d.door.open || d.dead) continue
    const k = Math.floor(d.pos.y) * lw + Math.floor(d.pos.x)
    if (d.door.locked || d.door.overgrown) ctx.lockedDoors.add(k)
    else ctx.closedDoors.add(k)
    ctx.doorByTile.set(k, d)
  }
  return ctx
}

export const aiSystem = (w: World): void => {
  activitySystem(w)
  const ctx = buildDoorCtx(w)
  for (const e of w.entities) {
    if (!e.ai || e.dead) continue
    // #68: a dormant entity is INERT — no think, no move (the awakeningSystem,
    // run just before this, flips it active the tick a stimulus trips it).
    if (e.ai.dormant) {
      e.intent.x = 0
      e.intent.y = 0
      continue
    }
    if ((e.status && (e.status.stun > 0 || e.status.sleep > 0)) || isImmobilized(e)) {
      trackDraw(w, e)
      dropAttack(w, e)
      e.intent.x = 0
      e.intent.y = 0
      continue
    }
    if (runAttack(w, e)) continue
    if (w.tick >= e.ai.thinkAt) {
      think(w, e)
      e.ai.thinkAt = w.tick + THINK_INTERVAL + (e.id % 5)
    }
    trackDraw(w, e)
    steer(w, e, ctx)
  }
}

/** The engage wind-up (`NpcDef.drawTicks`). Runs once per tick per thinking
 * body, after anything this tick could have turned it hostile (other systems
 * last tick, its own think just now) and before steer can pull the trigger.
 * A fresh engagement pushes the first attack `drawTicks` out; one after less
 * than DRAW_REARM_TICKS out of aggro keeps the draw it already has (the weapon
 * never went away). The render's `draw` one-shot follows the same two rules
 * (render/animTracker.ts), so the first shot lands as the draw clip ends.
 * Archetypes without a wind-up are never touched. */
const trackDraw = (w: World, e: Entity): void => {
  const drawTicks = NPCS[e.archetype]?.drawTicks ?? 0
  if (drawTicks <= 0) return
  const ai = e.ai!
  const d = ai.draw
  if (ai.mode !== 'aggro') {
    if (d && d.holsteredAt === undefined) d.holsteredAt = w.tick
    return
  }
  if (!d) ai.draw = { readyAt: w.tick + drawTicks }
  else if (d.holsteredAt !== undefined) {
    if (w.tick - d.holsteredAt >= DRAW_REARM_TICKS) d.readyAt = w.tick + drawTicks
    delete d.holsteredAt
  }
}

/** Weapon out: past its engage wind-up (always, for archetypes without one). */
const drawn = (w: World, e: Entity): boolean => weaponDrawn(e, w.tick)

// ── The committed blow (attackPhases.ts) ────────────────────────────────────

const startAttack = (w: World, e: Entity, p: AttackPattern): void => {
  e.ai!.attack = phaseAt(p, 'windup', w.tick)
  w.events.push({ type: 'windup', entityId: e.id, x: e.pos.x, y: e.pos.y })
}

/** Carry on with the blow `e` is committed to. True while that is all it does:
 * it neither thinks nor steers until it has recovered, so losing sight of its
 * target, or killing it, never turns a blow already on its way. Catching fire
 * does end it, spent or not: a body in a panic bolts. */
const runAttack = (w: World, e: Entity): boolean => {
  const ai = e.ai!
  if (!ai.attack) return false
  const p = attackPattern(e)
  if (!p || isPanicking(w, e)) {
    delete ai.attack
    return false
  }
  if (ai.attack.phase === 'windup' && w.tick >= ai.attack.until) ai.attack = phaseAt(p, 'active', w.tick)
  if (ai.attack.phase === 'active' && w.tick >= ai.attack.until) ai.attack = phaseAt(p, 'recover', w.tick)
  if (ai.attack.phase === 'recover' && w.tick >= ai.attack.until) {
    delete ai.attack
    return false
  }
  e.intent.x = 0
  e.intent.y = 0
  if (ai.attack.phase === 'active') strike(w, e, p)
  return true
}

/** One live tick of the blow: hit the nearest body standing in the lane, or
 * surge a step further down it. A body the blow cannot touch (rolling, downed,
 * in its i-frames, round a corner) does not use it up; anything else in the way
 * does, crates and packmates included. */
const strike = (w: World, e: Entity, p: AttackPattern): void => {
  const lands = (t: Entity): boolean =>
    inLane(e, t, p) &&
    !isRolling(t, w.tick) &&
    t.playerCtl?.downed === undefined &&
    t.health!.iframes <= 0 &&
    hasLineOfSight(w.level, e.pos.x, e.pos.y, t.pos.x, t.pos.y, (tx, ty) => isBlocked(w, tx, ty))
  const weapon = WEAPONS[e.combat?.weapon ?? 'fists'] ?? WEAPONS.fists
  if (meleeTarget(w, e, weapon.range, lands)) {
    fireWeapon(w, e, { damage: p.damage, lands })
    e.ai!.attack = phaseAt(p, 'recover', w.tick)
  } else if (e.speed > 0) {
    e.intent.x = (cos(e.facing) * p.lunge) / e.speed
    e.intent.y = (sin(e.facing) * p.lunge) / e.speed
  }
}

const think = (w: World, e: Entity): void => {
  const ai = e.ai!
  const { goal, scores, tier, held, timed } = decide(w, e)
  ai.lastScores = scores
  if (held) return
  // Leaving an activity frees its seat (a threat interrupting a card game).
  if (ai.activity && goal.code !== ai.activity.kind) releaseSeat(w, e)
  if (goal.code !== ai.goal) {
    ai.goalSince = w.tick
    const hold = timed ? 0 : commitTicks(goal.code, tier)
    ai.commit = hold > 0 ? { until: w.tick + hold, tier } : undefined
    // Notable transitions (into OR out of a charged goal) are world events, so
    // an agent watching the stream sees aggro/flee/alert/search as they happen.
    if (NOTABLE_GOALS.has(goal.code) || (ai.goal !== undefined && NOTABLE_GOALS.has(ai.goal))) {
      w.events.push({
        type: 'aiGoal',
        entityId: e.id,
        goal: goal.code,
        prev: ai.goal ?? 'none',
        ...(goal.target !== undefined ? { targetId: goal.target } : {}),
      })
    }
  }
  applyGoal(w, e, goal)
}

/** Translate the decided goal into the mode/target/waypoint that steer()
 * executes. Battle and Pursue both drive `aggro` — steer engages if in weapon
 * range, else closes on the target (or its last-known spot). */
const applyGoal = (w: World, e: Entity, goal: Goal): void => {
  const ai = e.ai!
  ai.goal = goal.code
  if (goal.code === BATTLE || goal.code === PURSUE) {
    ai.mode = 'aggro'
    ai.targetId = goal.target
    ai.search = undefined // a live trail supersedes any cold-trail sweep
    const target = goal.target !== undefined ? w.byId.get(goal.target) : undefined
    if (target && perceives(w, e, target)) ai.lastKnownTargetPos = { x: target.pos.x, y: target.pos.y }
    // A PURSUE candidate may carry an explicit `at`: a position the NPC was TOLD
    // about rather than saw — the station-alert broadcast (behaviors.manhunt).
    // First-hand sight always wins; this only fills in for a target the NPC
    // cannot currently perceive, so nobody ever tracks a live position they have
    // no way of knowing.
    else if (goal.at) ai.lastKnownTargetPos = { x: goal.at.x, y: goal.at.y }
    return
  }
  if (goal.code === FLEE) {
    const wasFleeing = ai.mode === 'flee'
    ai.mode = 'flee'
    ai.targetId = goal.target
    ai.fearId = goal.target // remember the scarer — the alert's subject
    // #65: a contagious flee runs from a POINT (the fear pulse), not an entity.
    ai.fleeFrom = goal.target === undefined ? goal.at : undefined
    // A body that JUST broke into flight screams — throwing a fear pulse nearby
    // crew catch and stampede from (world.ts emitFear / behaviors.contagiousFear).
    if (!wasFleeing) emitFear(w, e)
    return
  }
  if (isActivityCode(goal.code)) {
    if (ai.activity && ai.activity.site !== goal.target) releaseSeat(w, e)
    if (!ai.activity && goal.target !== undefined && goal.subject !== undefined)
      claimSeat(w, e, { kind: goal.code, site: goal.target, seat: goal.subject })
    ai.mode = 'perform'
    ai.targetId = undefined
    ai.waypoint = undefined
    ai.lastKnownTargetPos = undefined
    return
  }
  if (goal.code === INVESTIGATE) {
    ai.mode = 'wander'
    ai.targetId = undefined
    ai.waypoint = goal.at
    return
  }
  if (goal.code === PATROL) {
    ai.mode = 'patrol'
    ai.targetId = undefined
    if (goal.at) ai.waypoint = { x: goal.at.x, y: goal.at.y }
    return
  }
  if (goal.code === SEARCH) {
    // Sweeping for a lost quarry: keep targetId (the hunt's bookkeeping) and
    // walk the current sweep point.
    ai.mode = 'wander'
    if (goal.at) ai.waypoint = { x: goal.at.x, y: goal.at.y }
    return
  }
  if (
    goal.code === WORK ||
    goal.code === GARRISON ||
    goal.code === DRAWN ||
    goal.code === RETREAT ||
    goal.code === FORMUP ||
    goal.code === FORTIFY ||
    goal.code === STAGE ||
    goal.code === GUARD ||
    goal.code === EMPLACE ||
    goal.code === BREACH ||
    goal.code === FALLBACK ||
    goal.code === TEND
  ) {
    // #77 territory / #66 hive draw / #69 boss retreat-to-spore / squad
    // formation slot / barricade site: steer toward a world-derived point
    // (home room, objective core, stimulus, spore cloud, the leader's
    // shoulder, a doorway approach). Same steering as investigate — walk
    // there, settle on arrival (fortify builds from the consideration once
    // the body is standing on its site).
    ai.mode = 'wander'
    ai.targetId = undefined
    ai.lastKnownTargetPos = undefined
    if (goal.at) ai.waypoint = { x: goal.at.x, y: goal.at.y }
    return
  }
  if (goal.code === FLANK || goal.code === RING) {
    // Squad flanking: MOVE like a wander-to-point (around the target's far
    // side) but KEEP the engagement bookkeeping — the flanker still knows who
    // the fight is about, so `threat` takes over seamlessly on arrival.
    ai.mode = 'wander'
    ai.targetId = goal.target
    if (goal.at) ai.waypoint = { x: goal.at.x, y: goal.at.y }
    return
  }
  if (goal.code === STACK) {
    // Squad lead holding at a door until the stack forms: plant, face the door.
    ai.mode = 'idle'
    ai.waypoint = undefined
    if (goal.at) e.facing = atan2(goal.at.y - e.pos.y, goal.at.x - e.pos.x)
    return
  }
  if (goal.code === ALERT) {
    ai.mode = 'seek'
    if (goal.subject !== undefined) ai.fearId = goal.subject
    ai.targetId = goal.target // the guard being run to
    return
  }
  if (goal.code === SCAVENGE) {
    ai.mode = 'seek'
    ai.targetId = goal.target // the pickup being fetched
    return
  }
  // WANDER: shed any old chase and amble around home (guards hold their post).
  if (ai.mode === 'aggro' || ai.mode === 'flee' || ai.mode === 'seek') {
    ai.targetId = undefined
    ai.lastKnownTargetPos = undefined
    ai.scanUntil = w.tick + SCAN_TICKS // it stops and looks round before it does anything else
  }
  // Only a body on its feet is going anywhere. Where it was off to before a fight, a
  // fright or a hold-up is forgotten: kept, it is neither walked to nor replaced, and
  // the body stands on the spot for good.
  if (ai.mode !== 'wander' && ai.mode !== 'patrol') ai.waypoint = undefined
  if (!ai.guard && !ai.waypoint && w.rng.chance(0.3)) {
    const tx = ai.home.x + w.rng.int(-WANDER_RADIUS, WANDER_RADIUS)
    const ty = ai.home.y + w.rng.int(-WANDER_RADIUS, WANDER_RADIUS)
    // Nobody strolls into a wall: a spot inside one is let go with a look around,
    // and another is thought of later.
    if (isSolidTile(w.level, Math.floor(tx), Math.floor(ty))) {
      ai.mode = 'idle'
      ai.scanUntil = w.tick + SCAN_TICKS
    } else {
      ai.waypoint = { x: tx, y: ty }
      ai.mode = 'wander'
    }
  } else if (!ai.waypoint) {
    ai.mode = 'idle'
  }
}

/** Reaching the guard: report the scarer — the guard turns on it (hate + aggro),
 * the alerter remembers it already told someone and goes back to fleeing. */
const performAlert = (w: World, alerter: Entity, guard: Entity): void => {
  const ai = alerter.ai!
  const threatId = ai.fearId
  const threatE = threatId !== undefined ? w.byId.get(threatId) : undefined
  ai.thinkAt = w.tick // re-decide next tick
  ai.commit = undefined
  if (threatId === undefined || !threatE || threatE.dead || !guard.ai) {
    // Nothing (left) to report — calm down.
    ai.mode = 'idle'
    ai.targetId = undefined
    return
  }
  ai.alerted = threatId
  ai.mode = 'flee'
  ai.targetId = threatId
  addHate(guard, threatId, MISDEED_HATE)
  guard.ai.mode = 'aggro'
  guard.ai.targetId = threatId
  guard.ai.lastKnownTargetPos = { x: threatE.pos.x, y: threatE.pos.y }
  // Commit to the charge: the reported spot is likely outside the guard's own
  // perception, so give it time to get there before goal arbitration (which can
  // only score what the guard itself perceives) would shrug the report off.
  guard.ai.thinkAt = w.tick + ALERT_CHASE_TICKS
  w.events.push({ type: 'alerted', entityId: guard.id, byId: alerter.id, targetId: threatId })
}

/** Reaching a sought pickup: take it off the floor into the stash. */
const collectPickup = (w: World, e: Entity, item: Entity): void => {
  const ai = e.ai!
  item.dead = true
  w.events.push({ type: 'pickup', entityId: item.id, byId: e.id, itemId: item.pickup!.itemId })
  const stash = (ai.stash ??= [])
  if (stash.length < 32) stash.push(item.pickup!.itemId)
  ai.mode = 'idle'
  ai.targetId = undefined
  ai.thinkAt = w.tick
  ai.commit = undefined
}

/**
 * Steer `e` toward world point (gx,gy) at `pace`, routing around walls.
 *
 * The direct shortcut keeps open-field behavior EXACTLY as before the router:
 * with a clear line (walls + closed doors), steer straight. Otherwise follow
 * the cached tile route node-to-node — recomputing at the entity's staggered
 * repath window when the route is missing, exhausted, or the goal drifted —
 * and shove any closed unlocked door open on contact (the breach beat).
 *
 * `bestEffort` (waypoint errands: garrison, work, formation, sweeps) walks to
 * the nearest REACHABLE approach when the goal itself is sealed off — a guard
 * masses on the locked core's door instead of shrugging across the room.
 *
 * Returns 'arrived' (standing on it), 'moving', or 'blocked' — no (further)
 * route exists. On 'blocked' the caller decides what "sensible" means for its
 * goal; intent is left at zero (planted, not grinding). The unroutable verdict
 * is cached on `ai.path` as an empty node list, so between repath windows a
 * stranded NPC PLANTS rather than wall-grinding; every window re-tries, so a
 * door opening later un-strands it.
 */
const moveToward = (
  w: World,
  e: Entity,
  ctx: DoorCtx,
  gx: number,
  gy: number,
  pace: number,
  bestEffort = false,
  strictLine = false,
): 'arrived' | 'moving' | 'blocked' => {
  const ai = e.ai!
  const dx = gx - e.pos.x
  const dy = gy - e.pos.y
  const dist = vlen(dx, dy)
  if (dist < 0.05) {
    ai.path = undefined
    return 'arrived'
  }
  const lw = w.level.w
  const doorBlocked = (tx: number, ty: number): boolean =>
    ctx.closedDoors.has(ty * lw + tx) || ctx.lockedDoors.has(ty * lw + tx)
  const steerStraight = (): void => {
    e.intent.x = (dx / dist) * pace
    e.intent.y = (dy / dist) * pace
    e.facing = atan2(dy, dx)
  }
  // The direct shortcut wants a BODY-WIDE corridor, not a one-pixel sightline:
  // a single Bresenham threads a doorway gap whose frame the circle then clips
  // (two bodies jam there, pushApart cancelling their squeeze-through drift).
  // Check the centre line plus both radius-offset lines; any clip → route via
  // tile centres instead, which carries the body cleanly through the middle.
  const px = (-dy / dist) * e.radius
  const py = (dx / dist) * e.radius
  // A sight line ends AT its goal without judging the tile it ends on, so a goal
  // under a shut door or inside a wall always looks like a clear walk. It is not
  // one: the route opens the door, or finds the nearest place to stand.
  const gtx = Math.floor(gx)
  const gty = Math.floor(gy)
  if (
    !isSolidTile(w.level, gtx, gty) &&
    !doorBlocked(gtx, gty) &&
    hasLineOfSight(w.level, e.pos.x, e.pos.y, gx, gy, doorBlocked) &&
    hasLineOfSight(w.level, e.pos.x + px, e.pos.y + py, gx, gy, doorBlocked) &&
    hasLineOfSight(w.level, e.pos.x - px, e.pos.y - py, gx, gy, doorBlocked) &&
    (!strictLine || sweptClear(w, e.pos.x, e.pos.y, gx, gy, e.radius, doorBlocked))
  ) {
    ai.path = undefined
    steerStraight()
    return 'moving'
  }
  // Line blocked → route. Recompute only inside this entity's repath window so
  // route queries stay staggered across the crowd (deterministic per id).
  const cached = ai.path
  const sameGoal = cached !== undefined && vlen(cached.goal.x - gx, cached.goal.y - gy) <= GOAL_DRIFT
  const noRoute = sameGoal && cached.nodes.length === 0 // the cached "unroutable" verdict
  const spent = sameGoal && !noRoute && cached.i >= cached.nodes.length // walked a partial route to its end
  if (!sameGoal || noRoute || spent) {
    if (w.tick < (ai.repathAt ?? 0)) {
      // Window shut. A standing verdict (or a spent partial route) means we
      // KNOW pressing straight is a wall-grind — plant instead. With no cache
      // at all, press straight until the window opens; slide collision copes.
      if (sameGoal) return 'blocked'
      steerStraight()
      return 'moving'
    }
    ai.repathAt = w.tick + REPATH_TICKS + (e.id % REPATH_STAGGER)
    const nodes = findPath(w.level, e.pos.x, e.pos.y, gx, gy, {
      closedDoors: ctx.closedDoors,
      lockedDoors: ctx.lockedDoors,
      bestEffort,
    })
    if (!nodes || nodes.length === 0) {
      ai.path = { nodes: [], i: 0, goal: { x: gx, y: gy } } // remember the verdict
      return 'blocked'
    }
    ai.path = { nodes, i: 0, goal: { x: gx, y: gy } }
  }
  const p = ai.path!
  while (p.i < p.nodes.length && vlen(p.nodes[p.i].x - e.pos.x, p.nodes[p.i].y - e.pos.y) < NODE_ARRIVE) p.i++
  if (p.i >= p.nodes.length) {
    // Route walked out. A FULL route ended on the goal tile — close the last
    // stretch straight. A PARTIAL (best-effort) route ended as near as the map
    // allows — hold here; the next window re-checks whether the world changed.
    const end = p.nodes[p.nodes.length - 1]
    if (Math.floor(end.x) === Math.floor(gx) && Math.floor(end.y) === Math.floor(gy)) {
      ai.path = undefined
      steerStraight()
      return 'moving'
    }
    return 'blocked'
  }
  const node = p.nodes[p.i]
  // A closed door on the node ahead: open it the moment it is in arm's reach —
  // the walker never phases through; it breaches, visibly, then walks in.
  const nKey = Math.floor(node.y) * lw + Math.floor(node.x)
  if (ctx.closedDoors.has(nKey) && vlen(node.x - e.pos.x, node.y - e.pos.y) <= DOOR_OPEN_RANGE) {
    const d = ctx.doorByTile.get(nKey)
    if (d?.door) {
      d.door.open = true
      ctx.closedDoors.delete(nKey)
      w.events.push({ type: 'doorToggle', entityId: d.id, open: true })
    }
  }
  const ndx = node.x - e.pos.x
  const ndy = node.y - e.pos.y
  const nd = vlen(ndx, ndy) || 1
  e.intent.x = (ndx / nd) * pace
  e.intent.y = (ndy / nd) * pace
  e.facing = atan2(ndy, ndx)
  return 'moving'
}

/** `moveToward` for errands (strolls, posts, seats, things to fetch): the same
 * walk, by somebody who notices they are getting nowhere. The body says when it is
 * held up (movement.ts); from then on steps are counted, not time, so one held
 * still by a blow or a gas cloud loses none of its patience. */
const walkTo: typeof moveToward = (w, e, ctx, gx, gy, pace, bestEffort, strictLine) => {
  const ai = e.ai!
  if (ai.stuck && vlen(e.pos.x - ai.stuck.x, e.pos.y - ai.stuck.y) > STALL_DIST) ai.stuck = undefined
  const n = ai.stuck ? ++ai.stuck.n : 0
  const res = n > GIVE_UP_STEPS ? 'blocked' : moveToward(w, e, ctx, gx, gy, pace, bestEffort, strictLine || n > SNAG_STEPS)
  if (res !== 'moving') ai.stuck = undefined
  return res
}

/** Does a body of radius `r` sweep from (x0,y0) to (x1,y1) without its circle
 * touching a blocked tile? Samples the path every quarter tile and tests the
 * circle's eight rim points. The three-line check above threads a doorway the
 * body then clips on its frame corner (a sapper was measured wedged on one for
 * the whole clip: centre line through the open door tile, rim over the jamb).
 * Used for the group layer's tactical moves, and by any errand that has stopped
 * getting anywhere (`strictLine`); every other walker keeps its exact steering. */
const RIM: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [0.7071, 0.7071],
  [-0.7071, 0.7071],
  [0.7071, -0.7071],
  [-0.7071, -0.7071],
]
const sweptClear = (
  w: World,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  r: number,
  doorBlocked: (tx: number, ty: number) => boolean,
): boolean => {
  const dist = vlen(x1 - x0, y1 - y0)
  const steps = Math.max(1, Math.ceil(dist / 0.25))
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const cx = x0 + (x1 - x0) * t
    const cy = y0 + (y1 - y0) * t
    for (const [ox, oy] of RIM) {
      const tx = Math.floor(cx + ox * r)
      const ty = Math.floor(cy + oy * r)
      if (isSolidTile(w.level, tx, ty) || doorBlocked(tx, ty)) return false
    }
  }
  return true
}

/** The 8 compass directions (unit vectors), fixed order = deterministic ties. */
const COMPASS: readonly (readonly [number, number])[] = [
  [1, 0],
  [0.7071, 0.7071],
  [0, 1],
  [-0.7071, 0.7071],
  [-1, 0],
  [-0.7071, -0.7071],
  [0, -1],
  [0.7071, -0.7071],
]

/** Best open direction to run given the desired away-vector (ax,ay): the raw
 * direction when the tile ahead is open, else the open compass direction most
 * aligned with it (strictly-greater dot, fixed order — deterministic). A body
 * boxed in on all sides keeps its raw heading (nothing better exists). */
const openFleeDir = (w: World, ctx: DoorCtx, e: Entity, ax: number, ay: number): { x: number; y: number } => {
  const lw = w.level.w
  const blocked = (tx: number, ty: number): boolean => {
    const k = ty * lw + tx
    return isSolidTile(w.level, tx, ty) || ctx.closedDoors.has(k) || ctx.lockedDoors.has(k)
  }
  // Is the way out along (vx,vy) actually clear?
  //
  // This used to sample the SINGLE point `pos + v * FLEE_PROBE`, which was wrong
  // in two directions at once and is what wedged fleeing bodies in corners:
  //
  //   * On a diagonal, FLEE_PROBE (1.2) projects to 0.7071 * 1.2 = 0.849 tiles —
  //     LESS than one tile. From anywhere in the first ~15% of a tile the probe
  //     landed back inside the body's OWN tile, read it as open, and reported a
  //     wall as an escape route. The body then walked into that wall, moved zero,
  //     and re-picked the identical direction on the next tick, forever. Because
  //     it depended on sub-tile position it struck "often", not always.
  //   * Conversely, sampling only the FAR point could skip a solid tile lying
  //     between here and there, tunnelling through a thin wall.
  //
  // So walk the ray instead and test every DISTINCT tile it crosses, starting
  // past the body's own radius (its own tile is trivially open and tells us
  // nothing). Small fixed step, integer tile compares, no allocation — and fully
  // deterministic, which the sim requires.
  const open = (vx: number, vy: number): boolean => {
    const from = Math.min(e.radius, FLEE_PROBE * 0.5)
    let lastTx = Math.floor(e.pos.x)
    let lastTy = Math.floor(e.pos.y)
    for (let d = from; d <= FLEE_PROBE + 1e-6; d += FLEE_PROBE_STEP) {
      const tx = Math.floor(e.pos.x + vx * d)
      const ty = Math.floor(e.pos.y + vy * d)
      if (tx === lastTx && ty === lastTy) continue // same tile — nothing new to test
      if (blocked(tx, ty)) return false
      lastTx = tx
      lastTy = ty
    }
    // Never report a direction as open when the ray never actually left the
    // body's tile: that is the degenerate case above, and "no information" must
    // not read as "clear".
    return lastTx !== Math.floor(e.pos.x) || lastTy !== Math.floor(e.pos.y)
  }
  if (open(ax, ay)) return { x: ax, y: ay }
  let best: { x: number; y: number } | undefined
  let bestDot = -Infinity
  for (const [cx, cy] of COMPASS) {
    if (!open(cx, cy)) continue
    const dot = cx * ax + cy * ay
    if (dot > bestDot) {
      bestDot = dot
      best = { x: cx, y: cy }
    }
  }
  return best ?? { x: ax, y: ay }
}

/** How far ahead a gunner looks before it puts a foot down. */
const FOOTING = 0.3
/** Ticks a gunner holds a step it has chosen, and one that turns it round. A body
 * that may think again every tick shakes. */
const STEP_BEAT = 12
const TURN_BEAT = 30
/** How fast a gunner paces while it shoots, of its walking speed. */
const PACE = 0.35

type Step = NonNullable<AiState['step']>

const sideOf = (e: Entity): number => e.ai!.step?.side ?? (e.id % 2 === 0 ? 1 : -1)

/** Can this gunner step that way and still see its mark? One that steps out of its
 * own sight only steps back in to look, thirty times a second. */
const footing = (w: World, ctx: DoorCtx, e: Entity, mark: Entity, vx: number, vy: number): boolean => {
  const lw = w.level.w
  const shut = (tx: number, ty: number): boolean => ctx.closedDoors.has(ty * lw + tx) || ctx.lockedDoors.has(ty * lw + tx)
  const len = vlen(vx, vy) || 1
  const x = e.pos.x + (vx / len) * FOOTING
  const y = e.pos.y + (vy / len) * FOOTING
  return (
    circleFits(x, y, e.radius, (tx, ty) => isSolidTile(w.level, tx, ty) || shut(tx, ty)) &&
    vlen(mark.pos.x - x, mark.pos.y - y) <= sightTo(w, e, mark) &&
    hasLineOfSight(w.level, x, y, mark.pos.x, mark.pos.y, shut)
  )
}

/** The way across the line of fire, to one side of it or the other, or slantwise and
 * a little nearer. (ax, ay) points away from the mark. */
const across = (side: number, slant: boolean, ax: number, ay: number): { x: number; y: number } => {
  const pace = slant ? PACE * Math.SQRT1_2 : PACE
  const near = slant ? 1 : 0
  return { x: (ay * side - ax * near) * pace, y: (-ax * side - ay * near) * pace }
}

/** A gunner's sidestep while it shoots, to the side its id gives it until something
 * turns it round. At a wall it goes on along it on the slant while there is `room` to
 * come nearer, then turns; with nowhere to go it stands. It keeps the side and not the
 * line: a line held while the mark falls behind would walk it slowly out of range. */
const paceStep = (w: World, ctx: DoorCtx, e: Entity, mark: Entity, ax: number, ay: number, room: boolean): Step => {
  const side = sideOf(e)
  for (const s of [side, -side])
    for (const slant of room ? [false, true] : [false]) {
      const way = across(s, slant, ax, ay)
      if (!footing(w, ctx, e, mark, way.x, way.y)) continue
      return { gait: slant ? 'slant' : 'pace', side: s, until: w.tick + (s === side ? STEP_BEAT : TURN_BEAT) }
    }
  return { gait: 'stand', side, until: w.tick + STEP_BEAT }
}

/** A gunner with somebody in its face backs straight off, or along the wall behind
 * it if there is one. In a corner it stands and shoots: it never backs INTO you. */
const backStep = (w: World, ctx: DoorCtx, e: Entity, mark: Entity, ax: number, ay: number): Step => {
  const held = { gait: 'back', side: sideOf(e), until: w.tick + STEP_BEAT } as const
  if (footing(w, ctx, e, mark, ax, ay)) return { ...held, x: ax, y: ay }
  let best = { x: 0, y: 0 }
  let bestDot = -0.1
  for (const [x, y] of COMPASS) {
    const dot = x * ax + y * ay
    if (dot <= bestDot || !footing(w, ctx, e, mark, x, y)) continue
    best = { x, y }
    bestDot = dot
  }
  return { ...held, ...best }
}

const steer = (w: World, e: Entity, ctx: DoorCtx): void => {
  const ai = e.ai!
  e.intent.x = 0
  e.intent.y = 0

  // The deliberate pause: a body mid-scan PLANTS and sweeps its facing — the
  // "arrive, look around, move on" beat. Any urgent mode cancels it instantly,
  // so responsiveness to a real threat is unchanged.
  if (ai.scanUntil !== undefined) {
    if (w.tick < ai.scanUntil && ai.mode !== 'aggro' && ai.mode !== 'flee' && ai.mode !== 'seek' && ai.mode !== 'perform') {
      if ((ai.scanUntil - w.tick) % SCAN_STEP === 0) e.facing += SCAN_TURN
      return
    }
    ai.scanUntil = undefined
  }

  if (ai.mode === 'aggro') {
    const target = ai.targetId !== undefined ? w.byId.get(ai.targetId) : undefined
    // Steer at the live position only while it is actually PERCEIVED (range +
    // LOS) — an unseen target is tracked via its last-known spot, never psychically.
    const seen = target && !target.dead && perceives(w, e, target)
    const goal = seen ? target.pos : ai.lastKnownTargetPos
    if (!goal) return
    const dx = goal.x - e.pos.x
    const dy = goal.y - e.pos.y
    const dist = vlen(dx, dy)
    const weapon = WEAPONS[e.combat?.weapon ?? 'fists']
    const pattern = attackPattern(e)

    if (weapon.kind === 'ranged') {
      // Engage only a PERCEIVED target — `dist` is to the live position exactly
      // when `seen`, so range checks and trigger pulls always agree.
      if (seen && dist <= weapon.range * 0.8) {
        e.facing = atan2(dy, dx) + (w.rng.next() - 0.5) * 0.15 // imperfect aim
        if (e.combat && e.combat.cooldown <= 0 && drawn(w, e)) {
          // THE shared fire path — mods/elements/pellets apply to NPCs too.
          fireWeapon(w, e)
          e.combat.cooldown += w.rng.int(0, 10) // stagger volleys so they don't fire in lockstep
        }
        // Keep spacing: back off if crowded to melee range, else strafe a little
        // so a firing line doesn't clump.
        const crowded = dist < weapon.range * 0.4
        const off = dist || 1 // on top of it there is no "away"; the crowd rule parts them
        const [ax, ay] = [-dx / off, -dy / off]
        let step = ai.step
        if (!step || w.tick >= step.until || (crowded && step.gait !== 'back')) {
          step = crowded ? backStep(w, ctx, e, target, ax, ay) : paceStep(w, ctx, e, target, ax, ay, dist > weapon.range * 0.4 + 1)
          ai.step = step
        }
        const pacing = step.gait === 'pace' || step.gait === 'slant'
        const way = pacing ? across(step.side, step.gait === 'slant', ax, ay) : { x: step.x ?? 0, y: step.y ?? 0 }
        if (footing(w, ctx, e, target, way.x, way.y)) {
          e.intent.x = way.x
          e.intent.y = way.y
        }
        return
      }
    } else if (seen && dist <= (pattern ? windupRange(pattern, weapon.range, target.radius) : weapon.range + target.radius)) {
      e.facing = atan2(dy, dx)
      if (e.combat && e.combat.cooldown <= 0 && drawn(w, e)) {
        if (pattern) startAttack(w, e, pattern)
        else fireWeapon(w, e) // shared melee swing
      }
      return
    }
    if (seen) {
      ai.progress = undefined // live pursuit — stall bookkeeping is for cold trails
    } else if (!ai.progress || vlen(e.pos.x - ai.progress.x, e.pos.y - ai.progress.y) > STALL_DIST) {
      ai.progress = { x: e.pos.x, y: e.pos.y, tick: w.tick } // moved — mark fresh progress
    } else if (w.tick - ai.progress.tick > STALL_TICKS) {
      // Wedged against geometry chasing a memory: declare the trail cold so the
      // behavior can move on (a hunter opens its sweep, basic gives up).
      ai.lastKnownTargetPos = undefined
      ai.progress = undefined
      ai.commit = undefined
      return
    }
    if (dist > 0.2) {
      const res = moveToward(w, e, ctx, goal.x, goal.y, 1)
      if (res === 'blocked') {
        if (seen) {
          // A locked door between us and a target we can SEE: hold and face it
          // (the stare-down) — combat engages the moment range/LOS allow.
          e.facing = atan2(dy, dx)
        } else {
          // No route to a remembered position — declare the trail cold NOW
          // instead of grinding at a wall until the stall timer fires.
          ai.lastKnownTargetPos = undefined
          ai.progress = undefined
          ai.commit = undefined
        }
      }
    } else {
      // Reached last known position with no target in sight
      ai.lastKnownTargetPos = undefined
      ai.progress = undefined
      ai.commit = undefined
    }
    return
  }

  if (ai.mode === 'flee') {
    const threat = ai.targetId !== undefined ? w.byId.get(ai.targetId) : undefined
    // Run from the threat entity if there is one, else from the fear-pulse point
    // (#65 stampede) — the crew flees off-screen danger it never directly saw.
    const from = threat ? threat.pos : ai.fleeFrom
    if (!from) return
    const dx = e.pos.x - from.x
    const dy = e.pos.y - from.y
    const dist = vlen(dx, dy) || 1
    // Well clear of the thing it ran from (fleeMemory's own limit): the flight
    // is done, so the commitment to it ends and the next think moves on.
    if (threat && dist > ai.sightRange * 2) ai.commit = undefined
    // Flight has no destination to route to — steer the away-vector, deflected
    // to the openest compass direction when a wall looms, so a panicked body
    // streams along walls and out of doorless corners instead of grinding.
    // Last-resort stall guard. The probe above stops the common wedge, but a
    // body can still be genuinely trapped — a sealed alcove, or the very thing
    // it is running from standing in the only gap (the probe reads TILES, and a
    // chaser's body is not a tile). Mirrors the cold-trail bookkeeping the
    // aggro branch has always had; flight previously had NO equivalent, so
    // nothing anywhere caught a fleeing body that never moved.
    if (!ai.progress || vlen(e.pos.x - ai.progress.x, e.pos.y - ai.progress.y) > STALL_DIST) {
      ai.progress = { x: e.pos.x, y: e.pos.y, tick: w.tick }
    } else if (w.tick - ai.progress.tick > FLEE_STALL_TICKS) {
      // Cornered with nowhere to run. Drop the panic and re-arbitrate: a
      // trapped animal should turn and fight, or give up and calm down —
      // either is better than jogging into a wall until the player leaves.
      ai.progress = undefined
      ai.fleeFrom = undefined
      ai.mode = 'idle'
      ai.thinkAt = w.tick
      ai.commit = undefined
      e.intent.x = 0
      e.intent.y = 0
      return
    }
    const dir = openFleeDir(w, ctx, e, dx / dist, dy / dist)
    e.intent.x = dir.x
    e.intent.y = dir.y
    e.facing = atan2(dir.y, dir.x)
    return
  }

  if (ai.mode === 'seek') {
    const target = ai.targetId !== undefined ? w.byId.get(ai.targetId) : undefined
    if (!target || target.dead) {
      // The sought entity vanished mid-seek: an alerter falls back to fleeing
      // its scarer; anyone else re-decides from scratch.
      ai.targetId = undefined
      if (ai.goal === ALERT && ai.fearId !== undefined && w.byId.get(ai.fearId)) {
        ai.mode = 'flee'
        ai.targetId = ai.fearId
      } else {
        ai.mode = 'idle'
      }
      ai.thinkAt = w.tick
      ai.commit = undefined
      return
    }
    const dx = target.pos.x - e.pos.x
    const dy = target.pos.y - e.pos.y
    const dist = vlen(dx, dy)
    if (ai.goal === ALERT && dist <= ALERT_REACH) return performAlert(w, e, target)
    if (ai.goal === SCAVENGE && dist <= SCAVENGE_REACH) return collectPickup(w, e, target)
    if (dist > 0.2) {
      const pace = ai.goal === ALERT ? 1 : 0.8 // panicked sprint vs a busy trot
      const res = walkTo(w, e, ctx, target.pos.x, target.pos.y, pace)
      if (res === 'blocked') {
        // The errand's subject is unroutable (sealed off). An alerter writes
        // the report off as delivered (so it stops re-choosing this guard) and
        // falls back to plain flight; anyone else just re-decides.
        if (ai.goal === ALERT && ai.fearId !== undefined) {
          ai.alerted = ai.fearId
          ai.mode = 'flee'
          ai.targetId = ai.fearId
        } else {
          ai.targetId = undefined
          ai.mode = 'idle'
        }
        ai.thinkAt = w.tick
        ai.commit = undefined
      }
    }
    return
  }

  if (ai.mode === 'perform') {
    // Walk to the claimed seat, then sit facing what it is for. A seat that is
    // gone or cannot be reached is given up.
    const claim = ai.activity
    const at = claim ? seatPoint(w, claim) : undefined
    if (!claim || !at) {
      if (claim) releaseSeat(w, e)
      else ai.mode = 'idle'
      return
    }
    if (vlen(at.x - e.pos.x, at.y - e.pos.y) > SEAT_ARRIVE) {
      if (walkTo(w, e, ctx, at.x, at.y, 0.6, true) === 'blocked') releaseSeat(w, e)
      return
    }
    ai.stuck = undefined
    sitDown(w, e)
    return
  }

  if ((ai.mode === 'wander' || ai.mode === 'patrol') && ai.waypoint) {
    const dx = ai.waypoint.x - e.pos.x
    const dy = ai.waypoint.y - e.pos.y
    const dist = vlen(dx, dy)
    if (dist < 0.4) {
      ai.waypoint = undefined
      ai.mode = 'idle'
      ai.commit = undefined
      ai.path = undefined
      ai.stuck = undefined
      // Arrived on purpose → pause and look around before the next errand.
      // Squad positioning (formation slots, flank runs) skips the beat: those
      // arrivals are tactical placement, and a fidgeting stack reads wrong.
      if (!TACTICAL.has(ai.goal ?? '')) ai.scanUntil = w.tick + SCAN_TICKS
      return
    }
    // A beat is brisker than an amble; a group-layer move is a run. (Squad
    // formation/flank keep their historical amble — only the new codes run.)
    const pace = ai.mode === 'patrol' ? 0.85 : isGroupMove(ai.goal) ? 1 : 0.6
    // Waypoint errands run BEST-EFFORT: a garrison whose core is sealed masses
    // on its locked door (the nearest reachable approach) instead of shrugging.
    const res = walkTo(w, e, ctx, ai.waypoint.x, ai.waypoint.y, pace, true, isGroupMove(ai.goal))
    if (res === 'blocked') {
      // As close as the map allows (or nowhere to go at all): settle here and
      // re-decide instead of wall-grinding or oscillating.
      ai.waypoint = undefined
      ai.mode = 'idle'
      ai.commit = undefined
    }
  }
}
