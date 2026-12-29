// Pluggable NPC behaviors — utility AI over a data-driven registry.
//
// ARCHITECTURE. An NPC's brain is a COMPONENT, not code wired to its archetype:
// `ai.behavior` is a registry id (plus optional `ai.params`, e.g. patrol
// waypoints), and every mutable decision datum (target, waypoint, search sweep,
// stash, last consideration scores) lives ON the entity — so a snapshot taken
// mid-decision serializes and replays byte-identically.
//
// A BEHAVIOR is just an ordered list of CONSIDERATION ids. Each consideration is
// one pure-ish scoring function (it may only touch the world RNG and its own
// entity's ai state) that proposes candidate goals with a (tier, score) pair:
//
//   tier 3 PANIC    — overriding self-preservation (keep fleeing, raise the alarm)
//   tier 2 THREAT   — a perceived enemy: fight or flee it
//   tier 1 MEMORY   — a remembered-but-unseen target: pursue / keep fleeing / sweep
//   tier 0 AMBIENT  — everything is calm: patrol, scavenge, investigate, wander
//
// `decide` takes the highest tier's best scorer (strictly-greater, in
// consideration order, candidates in returned order — fully deterministic, no
// rand in arbitration itself). The tier ladder is what makes behaviors genuinely
// mix-and-match: dropping `patrol` into a list can never override combat, because
// combat candidates live on a higher tier. Composing the default list reproduces
// the pre-registry arbitration exactly (see `basic`).
//
// Adding a behavior = registering one entry here (or one new consideration
// function) and putting its id on entities. Unknown ids fall back to `basic`, so
// a stale snapshot or a typo can never crash the sim.
//
// LEGIBILITY. Every think writes `ai.lastScores` (per-consideration top score),
// `ai.goal`/`ai.goalSince` record what was chosen and when, and notable
// transitions emit an `aiGoal` world event — so "why did this NPC do that?" is
// answerable from the entity's own JSON (debug verbs `ai`, `behaviors`).

import { NPCS } from '../data/npcs'
import { sameStorey } from '../stairs'
import type { Entity } from '../entity'
import { bunkerLaneKeys, isSolidTile, type Building, rectCenter, rectContains } from '../levelgen/level'
import { anyPowerCut, stationAlerted, type FearPulse, type World } from '../world'
import {
  ENGAGE_RANGE,
  INVESTIGATE_SCORE,
  LEASH,
  battleScore,
  canSeeEntity,
  fleeScore,
  hateToward,
  nearestNoise,
  perceives,
  type Goal,
} from './goals'
import {
  HEAL_RANGE,
  LOB_HOLD_MAX,
  LOB_HOLD_MIN,
  LOB_IDEAL,
  centroid,
  groupOf,
  livePlayers,
  membersOf,
  ringSlot,
  roleOf,
} from './groups'
import { infectionActive } from './infection'
import { activityKinds, findSite, seatPoint } from './activities'
import { spawnObject } from './objects'
import { determineRel, dispositionToward, initialFactionHate } from './relationships'
import { strongestStimulus } from './stimulus'
import { isPanicking } from './statusFx'
import { vlen } from '../simMath'
import { cos, sin } from '../simTrig'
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
  WANDER,
  WANDER_SCORE,
} from './goalCodes'
export {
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
} from './goalCodes'

// ── Goal codes owned by the registry behaviors ─────────────────────────────
// Squad choreography (see the `squad` behavior below).

// ── Decision tiers (see header) ────────────────────────────────────────────
export const TIER_AMBIENT = 0
export const TIER_MEMORY = 1
export const TIER_THREAT = 2
export const TIER_PANIC = 3

// ── STATION ALERT tuning (see the `manhunt` consideration below) ───────────
/** Multiple of sightRange a chase is kept up for while the station is on ALERT,
 * replacing the ordinary `LEASH` (1.5). Floor-sized on purpose: the point of the
 * alert is that there is nowhere on this floor you are not being chased to.
 * Deliberately a leash EXTENSION rather than a leash removal, so the value stays
 * a single legible dial and a hunter still eventually gives up on a target that
 * has left the floor entirely. */
export const ALERT_LEASH = 64
/** Multiplier on the BATTLE drive (never on flee) while the station is on ALERT.
 * 1.6 is tuned to move the battle/flee crossover from ~1/3 max hp down to ~1/5:
 * hunters press a fight they would otherwise break off, without making them
 * literally unable to flee (a badly outmatched NPC still runs, which keeps the
 * finale readable rather than a suicide wave). */
export const ALERT_BATTLE_MULT = 1.6

/** One candidate goal a consideration puts forward. */
export interface Candidate extends Goal {
  score: number
  tier: number
}

export type Consideration = (w: World, e: Entity) => Candidate[]

const dist2d = (ax: number, ay: number, bx: number, by: number): number => vlen(ax - bx, ay - by)

/** #63 — is `target` an enemy `e` should fight/flee? The one hostility predicate
 * the `threat` scan uses. Players keep the exact pre-#63 rule. NPC-vs-NPC (ON by
 * default; `w.aiFlags.npcVsNpc === false` restores the players-only scan) reads
 * a stored opinion first, then the FACTION MATRIX (`initialFactionHate`), so
 * sworn enemies (warden↔rootcult) are mutually Hostile, same-faction stays Friendly,
 * and unrelated factions ignore each other — the crew, the wardens, and the rootcults
 * tear into each OTHER, not just the players. Pure lookups, ascending-id caller. */
const isHostileTarget = (w: World, e: Entity, target: Entity): boolean => {
  const ai = e.ai!
  // #64 — the Infected and the uninfected are mutual enemies regardless of
  // faction: a body is either host or prey. Overrides faction/player rules.
  if (infectionActive(w) && (e.infected || target.infected)) {
    return e.infected ? !target.infected : !!target.infected
  }
  if (target.playerCtl) {
    if (target.dead || target.playerCtl.downed) return false
    // Derelict Units (robots) sleep through a peaceful station, but a power cut
    // wakes them into open hostility — the standing cost of the power-cut path.
    return (
      w.hostile ||
      dispositionToward(e, target.id) === 'Hostile' ||
      (ai.faction === 'warden' && w.alarm >= 2) ||
      (!!ai.wakeOn?.includes('power-cut') && anyPowerCut(w))
    )
  }
  if (w.aiFlags?.npcVsNpc === false || !target.ai || target === e) return false
  // A stored grudge (a witnessed misdeed, retaliation) wins; else the opening
  // faction stance decides — this is what wakes the dormant sworn-enemy matrix.
  const stored = ai.rel?.[target.id]
  if (stored) return stored.code === 'Hostile'
  return determineRel(initialFactionHate(ai.faction, target.ai.faction)) === 'Hostile'
}

/** Once fighting a target, it stays a fight (not a chase) until it is this much
 * past ENGAGE_RANGE. Both codes steer the same, but a target pacing along the
 * range line flipped the goal back and forth every think. */
const ENGAGE_MARGIN = 3

/** BATTLE inside engage range, PURSUE beyond it, with the edge pushed out for
 * the target `e` is already fighting. */
const engageCode = (e: Entity, targetId: number, dist: number): string => {
  const fighting = e.ai!.goal === BATTLE && e.ai!.targetId === targetId
  return dist <= ENGAGE_RANGE + (fighting ? ENGAGE_MARGIN : 0) ? BATTLE : PURSUE
}

// ── Threat: fight-or-flight against every perceived enemy ──────────────────
// The candidates must STRICTLY beat the wander baseline to register, exactly as
// the pre-registry arbitration compared them against `WANDER_SCORE`.
const threat: Consideration = (w, e) => {
  const hp = e.health?.hp ?? 1
  const max = e.health?.max ?? 1
  const out: Candidate[] = []
  // STATION ALERT: the floor is hunting. Scale the FIGHT drive only — flee is
  // left untouched — so the battle/flee crossover (normally ~hp = max/3) moves
  // down and a wounded hunter presses in instead of breaking off. This is the
  // "committed" half of committed pursuit, and it is a pure reweighting of the
  // existing score: no new goal, no bypass of arbitration, and a genuinely
  // outmatched NPC can still flee.
  const press = stationAlerted(w) ? ALERT_BATTLE_MULT : 1
  // #63: score any Hostile entity, not only players. The player-only scan is
  // the fast path when NPC-vs-NPC is forced off. Perf: naive O(N²) over the
  // cast — fine at current NPC counts; bucket the wide scan if deeper floors
  // grow the population (noted on the issue).
  const pool = w.aiFlags?.npcVsNpc === false ? w.entities.filter((x) => x.playerCtl) : w.entities
  for (const p of pool) {
    if (p === e || p.dead || !p.health) continue
    if (!isHostileTarget(w, e, p)) continue
    const dist = Math.max(1, dist2d(p.pos.x, p.pos.y, e.pos.x, e.pos.y))
    if (!perceives(w, e, p)) continue // must actually perceive it (range + LOS, cloak-aware)
    const hate = hateToward(w, e, p.id)
    const aggress = battleScore(hate, hp, dist) * press
    if (aggress > WANDER_SCORE)
      out.push({ code: engageCode(e, p.id, dist), score: aggress, tier: TIER_THREAT, target: p.id })
    const flee = fleeScore(hate, hp, max, dist)
    if (flee > WANDER_SCORE) out.push({ code: FLEE, score: flee, tier: TIER_THREAT, target: p.id })
  }
  return out
}

// ── Panic / fear: a scared NPC keeps running until it is well clear ────────
// `panic` is the pre-registry rule: only archetypes marked `fleesOnDamage`
// (civilian/scientist) lock into flight. `fear` is the ungated variant for
// behaviors that should cower regardless of archetype (skittish, scavenger).
const fearCandidates = (w: World, e: Entity, archetypeGated: boolean): Candidate[] => {
  const ai = e.ai!
  if (archetypeGated && !NPCS[e.archetype]?.fleesOnDamage) return []
  if (ai.mode !== 'flee' || ai.targetId === undefined) return []
  const threatE = w.byId.get(ai.targetId)
  if (!threatE || threatE.dead) return []
  if (dist2d(threatE.pos.x, threatE.pos.y, e.pos.x, e.pos.y) > ai.sightRange * 2) return []
  return [{ code: FLEE, score: 1, tier: TIER_PANIC, target: ai.targetId }]
}
const panic: Consideration = (w, e) => fearCandidates(w, e, true)
const fear: Consideration = (w, e) => fearCandidates(w, e, false)

// ── #65 Contagious fear: a scream travels. A timid crew member within range of
// a fear pulse (a fleeing/dying body's terror) stampedes AWAY from it — even
// with no first-hand sight of the threat — so panic rolls down a corridor as a
// wave. Scored just BELOW first-hand panic, so a real, seen threat still wins;
// gated to `fleesOnDamage` crew, so hardened factions don't stampede. ──────────
const FEAR_RADIUS = 5
const CONTAGIOUS_FEAR_SCORE = 0.8 // < first-hand panic (1)

const contagiousFear: Consideration = (w, e) => {
  if (!NPCS[e.archetype]?.fleesOnDamage) return []
  let best: FearPulse | undefined
  let bestD = FEAR_RADIUS
  for (const f of w.fear) {
    if (f.sourceId === e.id) continue // never catch your own scream
    if (f.born === w.tick) continue // a pulse is only caught on a LATER tick (rolling wave, not a flash)
    const d = dist2d(f.x, f.y, e.pos.x, e.pos.y)
    if (d > bestD) continue
    bestD = d
    best = f
  }
  if (!best) return []
  return [{ code: FLEE, score: CONTAGIOUS_FEAR_SCORE, tier: TIER_PANIC, at: { x: best.x, y: best.y } }]
}

// ── Memory: a remembered-but-unseen target is worth acting on ──────────────
const MEMORY_SCORE = WANDER_SCORE + 0.5

const pursueMemory: Consideration = (w, e) => {
  const ai = e.ai!
  if (ai.targetId === undefined || !ai.lastKnownTargetPos) return []
  const t = w.byId.get(ai.targetId)
  // STATION ALERT slips the leash. Normally a chase is abandoned once the quarry
  // is beyond `sightRange * LEASH` (~15 tiles) — which is precisely why the
  // pre-existing floor-wide aggro evaporated on the very next think for anyone
  // across the map. On alert the leash becomes floor-sized, so a chase that
  // starts is a chase that is seen through.
  const leash = ai.sightRange * (stationAlerted(w) ? ALERT_LEASH : LEASH)
  if (!t || t.dead || dist2d(t.pos.x, t.pos.y, e.pos.x, e.pos.y) > leash) return []
  // A quarry that took the stairs is gone from this storey (Phase 1: NPCs never
  // climb). The chase ends; the ordinary cold-trail search takes over.
  if (!sameStorey(t.pos.x, e.pos.x)) return []
  return [{ code: PURSUE, score: MEMORY_SCORE, tier: TIER_MEMORY, target: ai.targetId }]
}

// ── STATION ALERT: the manhunt ─────────────────────────────────────────────
// The objective is done, the doors are open, and the station is calling out the
// intruder's position over the PA (missions.broadcastAlert refreshes
// `mission.alertMark` every ALERT_BROADCAST_TICKS). This consideration is how a
// hunter ACTS on that broadcast: it proposes walking to the called-out point.
//
// It is a consideration like any other, not a chase hack bolted onto the side:
//   • it only PROPOSES a candidate — `decide` still arbitrates it against
//     everything else the NPC wants, with the usual hysteresis;
//   • it sits at TIER_MEMORY, so any PERCEIVED threat (TIER_THREAT) and any
//     panic (TIER_PANIC) still outrank it — a hunter that actually sees the
//     player fights them, and a terrified civilian still runs;
//   • it beats the ambient tier, which is the whole point: garrisoning your
//     wing, working your room, walking your patrol beat and idle wandering all
//     stop mattering when the station is being robbed.
//
// Scored just above the other MEMORY-tier drives so a live remembered trail
// (pursueMemory/hunt, which are better information) still wins over a
// second-hand broadcast.
/** Must clear the highest INCUMBENT memory-tier score a hunter can be sitting
 * on, because `decide` hands the standing goal a `HYSTERESIS_MARGIN` bonus: a
 * hunter already sweeping (`hunt`'s SEARCH, 1.4) compares at 1.4 * 1.25 = 1.75,
 * so a broadcast scored at 1.7 would lose and the crew would keep searching an
 * empty room while the station screamed at them. 1.9 clears that, and still
 * sits UNDER squad formation-keeping (2.0), so a squad answers the call as a
 * unit behind its lead instead of dissolving into individual runners. */
const MANHUNT_SCORE = MEMORY_SCORE + 0.4
/** Below this distance to the broadcast mark the call adds nothing — the hunter
 * is already there and should be looking around, not re-walking to the spot. */
const MANHUNT_ARRIVE = 1.5

const manhunt: Consideration = (w, e) => {
  if (!stationAlerted(w)) return []
  const mark = w.mission.alertMark
  const focusId = w.mission.alertFocusId
  if (!mark || focusId === undefined) return []
  const focus = w.byId.get(focusId)
  if (!focus || focus.dead) return []
  // Allies of the intruder don't hunt them, and the intruder doesn't hunt itself.
  if (e.playerCtl) return []
  if (dist2d(mark.x, mark.y, e.pos.x, e.pos.y) < MANHUNT_ARRIVE) return []
  return [{ code: PURSUE, score: MANHUNT_SCORE, tier: TIER_MEMORY, target: focusId, at: { x: mark.x, y: mark.y } }]
}

/** Above every other drive of its tier, the lead's hold at a door (`HOLD_SCORE`)
 * included: whoever still runs hears no orders. A sixth of its health left and round
 * the corner, a body that answered the station's call or its squad's walked back to
 * the corner, saw the player, ran, and was called again, for as long as it lived. */
const FLEE_MEMORY_SCORE = 6

/** Whether `e` is out of sight of what it runs from and not yet well clear of it. */
const stillRuns = (w: World, e: Entity): boolean => {
  const ai = e.ai!
  if (ai.mode !== 'flee' || ai.targetId === undefined) return false
  const t = w.byId.get(ai.targetId)
  return !!t && !t.dead && dist2d(t.pos.x, t.pos.y, e.pos.x, e.pos.y) <= ai.sightRange * 2
}

// A frightened NPC (e.g. a civilian who saw a misdeed) keeps fleeing its scarer
// until it's well clear, even with no hostile disposition to score.
const fleeMemory: Consideration = (w, e) =>
  stillRuns(w, e) ? [{ code: FLEE, score: FLEE_MEMORY_SCORE, tier: TIER_MEMORY, target: e.ai!.targetId }] : []

// ── #66 Draw field: a hive member with no direct target drifts toward the
// STRONGEST nearby stimulus (loudest noise / brightest bloom / fire) — so a
// swarm pools on a shared focus and can be baited off the players. A flocking
// bias at MEMORY tier: it beats wander/investigate but any perceived target
// (threat/infest, THREAT tier) still overrides it. ────────────────────────────
const DRAW_RANGE = 16
const DRAW_SCORE = WANDER_SCORE + 0.6

const drawnToStimulus: Consideration = (w, e) => {
  const s = strongestStimulus(w, e.pos.x, e.pos.y, DRAW_RANGE)
  if (!s) return []
  return [{ code: DRAWN, score: DRAW_SCORE, tier: TIER_MEMORY, at: { x: s.x, y: s.y } }]
}

// ── Investigate: a heard disturbance with nothing scarier around ───────────
const investigate: Consideration = (w, e) => {
  const noise = nearestNoise(w, e)
  if (!noise) return []
  return [{ code: INVESTIGATE, score: INVESTIGATE_SCORE, tier: TIER_AMBIENT, at: noise }]
}

// ── Wander: the ambient baseline every behavior falls back to ──────────────
const wander: Consideration = () => [{ code: WANDER, score: WANDER_SCORE, tier: TIER_AMBIENT }]

// ── Patrol: walk a fixed waypoint loop (params.waypoints) ──────────────────
const PATROL_SCORE = 2
/** Close enough to a patrol waypoint to move on to the next leg. */
const PATROL_ARRIVE = 0.6
/** Corner beat: reaching a waypoint, the patroller plants and sweeps its
 * facing for this long before walking the next leg — the deliberate "check the
 * corner" pause (steer's scan gate reads `ai.scanUntil`). */
const PATROL_PAUSE = 24

const patrol: Consideration = (w, e) => {
  const ai = e.ai!
  const wps = ai.params?.waypoints
  if (!wps || wps.length === 0) return []
  let i = (ai.patrolIndex ?? 0) % wps.length
  // Arrived → pause to scan the corner, then advance to the next leg (mutable
  // AI state, on the entity).
  if (dist2d(wps[i].x, wps[i].y, e.pos.x, e.pos.y) < PATROL_ARRIVE) {
    i = (i + 1) % wps.length
    ai.patrolIndex = i
    ai.scanUntil = w.tick + PATROL_PAUSE
  }
  return [{ code: PATROL, score: PATROL_SCORE, tier: TIER_AMBIENT, at: { x: wps[i].x, y: wps[i].y } }]
}

// ── Hunt: relentless pursuit + an area sweep when the trail goes cold ──────
const HUNT_PURSUE_SCORE = WANDER_SCORE + 0.6
const HUNT_SEARCH_SCORE = WANDER_SCORE + 0.4
/** Sweep points checked around the spot where the trail went cold. */
const HUNT_SWEEPS = 3
/** Radius (tiles) of the sweep around the cold-trail anchor. */
const HUNT_SWEEP_RADIUS = 3
/** Ticks before an unreachable sweep point is abandoned (~2s at 30tps). */
const HUNT_SWEEP_TIMEOUT = 60
/** Close enough to a sweep point to call it checked. */
const HUNT_ARRIVE = 0.7

const hunt: Consideration = (w, e) => {
  const ai = e.ai!
  if (ai.targetId === undefined) {
    ai.search = undefined
    return []
  }
  const quarry = w.byId.get(ai.targetId)
  if (!quarry || quarry.dead) {
    // The quarry despawned mid-hunt: nothing to search for.
    ai.search = undefined
    ai.targetId = undefined
    ai.lastKnownTargetPos = undefined
    return []
  }
  // A remembered position is pursued relentlessly — no leash (contrast pursueMemory).
  if (ai.lastKnownTargetPos) {
    ai.search = undefined
    return [{ code: PURSUE, score: HUNT_PURSUE_SCORE, tier: TIER_MEMORY, target: ai.targetId }]
  }
  // The trail went cold at our feet (steer cleared lastKnownTargetPos on
  // arrival) → open a sweep around this spot.
  if (ai.mode === 'aggro' && !ai.search) {
    ai.search = { cx: e.pos.x, cy: e.pos.y, x: e.pos.x, y: e.pos.y, left: HUNT_SWEEPS, until: w.tick }
  }
  const s = ai.search
  if (!s) return []
  // Point checked (or unreachable past its timeout) → roll the next one off the
  // world RNG; sweeps exhausted → give up the hunt entirely.
  if (dist2d(s.x, s.y, e.pos.x, e.pos.y) < HUNT_ARRIVE || w.tick >= s.until) {
    s.left--
    if (s.left <= 0) {
      ai.search = undefined
      ai.targetId = undefined
      return []
    }
    s.x = s.cx + w.rng.int(-HUNT_SWEEP_RADIUS, HUNT_SWEEP_RADIUS)
    s.y = s.cy + w.rng.int(-HUNT_SWEEP_RADIUS, HUNT_SWEEP_RADIUS)
    s.until = w.tick + HUNT_SWEEP_TIMEOUT
  }
  return [{ code: SEARCH, score: HUNT_SEARCH_SCORE, tier: TIER_MEMORY, at: { x: s.x, y: s.y } }]
}

// ── Alert: a scared NPC runs to the nearest guard and raises the alarm ─────
const ALERT_SCORE = 2
/** How far away a guard can be and still be worth running to. */
export const ALERT_RANGE = 14

const alertGuards: Consideration = (w, e) => {
  const ai = e.ai!
  // Who scared us: mid-alert the threat is `fearId` (targetId is the guard);
  // otherwise it's the entity being fled from.
  const threatId = ai.goal === ALERT ? ai.fearId : ai.mode === 'flee' ? ai.targetId : undefined
  if (threatId === undefined || ai.alerted === threatId) return []
  const threatE = w.byId.get(threatId)
  if (!threatE || threatE.dead) return []
  let guard: Entity | undefined
  let bestD = Infinity
  for (const g of w.entities) {
    if (g === e || g.dead || !g.ai || g.ai.faction !== 'warden') continue
    const d = dist2d(g.pos.x, g.pos.y, e.pos.x, e.pos.y)
    if (d > ALERT_RANGE || d >= bestD) continue
    bestD = d
    guard = g
  }
  if (!guard) return []
  return [{ code: ALERT, score: ALERT_SCORE, tier: TIER_PANIC, target: guard.id, subject: threatId }]
}

// ── Scavenge: drawn to loose items it can see ──────────────────────────────
const SCAVENGE_SCORE = 2

const scavenge: Consideration = (w, e) => {
  const ai = e.ai!
  let best: Entity | undefined
  let bestD = Infinity
  for (const p of w.entities) {
    if (p.dead || !p.pickup) continue
    // Never loot the mission objective or a weapon-mod gem — those belong to the
    // players' run, and a scavenged canister would soft-lock the floor.
    if (p.id === w.mission.targetEntityId || p.archetype.startsWith('mod.')) continue
    const d = dist2d(p.pos.x, p.pos.y, e.pos.x, e.pos.y)
    if (d > ai.sightRange || d >= bestD) continue
    if (!canSeeEntity(w, e, p)) continue
    bestD = d
    best = p
  }
  if (!best) return []
  return [{ code: SCAVENGE, score: SCAVENGE_SCORE, tier: TIER_AMBIENT, target: best.id }]
}

// ── #77 Territory: NPCs derive goals from the station module they belong to ──
// A zoned NPC (populate stamps `ai.zone`) doesn't wander the whole map: it holds
// its own building (`workMyRoom`), and — if it belongs to the objective wing —
// masses on the objective room as a garrison (`garrison`) and turns on any
// intruder that breaches its turf (`defendMyWing`). Unzoned NPCs (causeway life,
// test/scenario spawns) fall through untouched. All pure lookups over the level
// geometry + ascending-id scans; no `Date`/`Math.random`.

/** A resident holds its room over aimless wander (beats WANDER, loses to
 * investigate/patrol so a real disturbance or beat still wins). */
const WORK_SCORE = WANDER_SCORE + 0.3
/** The objective wing's garrison pools on the core — above patrol, so the guards
 * assigned a beat still converge on the room the players must breach. */
const GARRISON_SCORE = 2.5
/** Defending the wing is a THREAT-tier escalation, a hair above the wander floor
 * so it always registers; it rides the same aggro path as `threat`. */
const DEFEND_SCORE = WANDER_SCORE + 2

const buildingOf = (w: World, e: Entity): Building | undefined => {
  const z = e.ai?.zone
  if (!z) return undefined
  return w.level.buildings[z.building]
}

// A resident with no threat holds station in its OWN building — steers back to
// its home room when it drifts out, then settles at its post. Legible "this NPC
// belongs here" behaviour instead of map-wide wander.
const workMyRoom: Consideration = (w, e) => {
  if (!buildingOf(w, e)) return []
  const home = e.ai!.home
  return [{ code: WORK, score: WORK_SCORE, tier: TIER_AMBIENT, at: { x: home.x, y: home.y } }]
}

// The objective building's residents form a GARRISON: absent an intruder they
// converge on and hold the objective room — guards massing on the wing the
// players must breach, instead of scattering to their own posts.
const garrison: Consideration = (w, e) => {
  const z = e.ai?.zone
  if (!z || w.mission.targetBuilding !== z.building) return []
  const b = w.level.buildings[z.building]
  const room = b?.objectiveRoom ?? b?.rect
  if (!room) return []
  return [{ code: GARRISON, score: GARRISON_SCORE, tier: TIER_AMBIENT, at: rectCenter(room) }]
}

// A fighting resident escalates on any intruder INSIDE its wing — a localized
// garrison response, not the whole-floor alarm flash. The timid (fleesOnDamage
// workers) don't charge; they rely on flee/panic.
const defendMyWing: Consideration = (w, e) => {
  const b = buildingOf(w, e)
  if (!b || NPCS[e.archetype]?.fleesOnDamage) return []
  const out: Candidate[] = []
  for (const p of w.entities) {
    if (p === e || p.dead || !p.health) continue
    const intruder = p.playerCtl ? !p.playerCtl.downed : isHostileTarget(w, e, p)
    if (!intruder) continue
    if (!rectContains(b.rect, Math.floor(p.pos.x), Math.floor(p.pos.y))) continue
    if (!perceives(w, e, p)) continue
    const dist = Math.max(1, dist2d(p.pos.x, p.pos.y, e.pos.x, e.pos.y))
    out.push({ code: engageCode(e, p.id, dist), score: DEFEND_SCORE, tier: TIER_THREAT, target: p.id })
  }
  return out
}

// ── Squad tactics: 2-4 linked NPCs (`ai.squad = {id, role}`) move as a UNIT ──
// The Rainbow-Six read: followers hold formation on the lead's shoulderline,
// the pack stacks both sides of a closed door before entry (the lead holds
// until everyone is on the frame, then breaches — steering opens the door on
// contact — and the others sweep in behind), and the flank-role member swings
// around to the far side of whatever the lead is engaging. All state is the
// two ids on `ai.squad` plus each member's ordinary ai fields — a mid-stack
// snapshot serializes and replays byte-identically. Deterministic: ascending-id
// scans, geometry-only slot math, no rng.

/** Followers' formation drive sits at MEMORY tier just above the hunt scores,
 * so a follower sticks with its lead over freelancing after a cold trail —
 * but any PERCEIVED enemy (threat tier) still snaps it into the fight. */
const FORM_SCORE = 2
/** Taking a door-frame slot outranks plain formation. */
const STACKUP_SCORE = 2.6
/** The lead's hold-at-the-door outranks its own pursuit/search memories. */
const HOLD_SCORE = 5
/** A mate within this range of the door counts as stacked on the frame. */
const STACK_RANGE = 2.6
/** The lead triggers a stack when a closed door is within this range. */
const DOOR_NEAR = 2.2
/** Close enough to the target that the flanker just fights (threat takes over). */
const FLANK_ARRIVE = 2.2
/** How far past the target the flank point sits (arrive BEHIND it). */
const FLANK_STANDOFF = 2.5

/** Every live member of `e`'s squad, in entity (ascending-id) order. */
const liveSquad = (w: World, e: Entity): Entity[] => {
  const id = e.ai?.squad?.id
  if (id === undefined) return []
  return w.entities.filter((m) => !m.dead && m.ai?.squad?.id === id)
}

/** The squad's acting leader: the member with role 'lead', else the first
 * (lowest-id) survivor — promotion is deterministic and needs no stored state. */
const actingLeader = (members: Entity[]): Entity | undefined =>
  members.find((m) => m.ai!.squad!.role === 'lead') ?? members[0]

/** Nearest closed, UNLOCKED door entity within `range` of `e` (a locked door
 * cannot be breached by a squad, so it never triggers a stack). */
const nearestClosedDoor = (w: World, e: Entity, range: number): Entity | undefined => {
  let best: Entity | undefined
  let bestD = range
  for (const d of w.entities) {
    if (!d.door || d.door.open || d.door.locked || d.door.overgrown || d.dead) continue
    const dd = dist2d(d.pos.x, d.pos.y, e.pos.x, e.pos.y)
    if (dd > bestD) continue
    bestD = dd
    best = d
  }
  return best
}

/** The door-frame slot for a role: one step back toward the lead's side of the
 * doorway, one step along the frame — flank takes one side, rear the other.
 * Degrades to the tile straight back when the frame tile is solid (corridors). */
const stackSlot = (w: World, lead: Entity, door: Entity, role: 'flank' | 'rear'): { x: number; y: number } => {
  const dx = Math.floor(door.pos.x)
  const dy = Math.floor(door.pos.y)
  // Passage axis: the doorway's open neighbours run along it; the frame is the
  // other axis. (A doorway in a vertical wall has open tiles east/west.)
  const horiz = !isSolidTile(w.level, dx + 1, dy) && !isSolidTile(w.level, dx - 1, dy)
  const side = (horiz ? Math.sign(lead.pos.x - door.pos.x) : Math.sign(lead.pos.y - door.pos.y)) || 1
  const off = role === 'flank' ? 1 : -1
  const sx = horiz ? dx + side : dx + off
  const sy = horiz ? dy + off : dy + side
  if (!isSolidTile(w.level, sx, sy)) return { x: sx + 0.5, y: sy + 0.5 }
  return { x: (horiz ? dx + side : dx) + 0.5, y: (horiz ? dy : dy + side) + 0.5 }
}

// The LEAD's half of the door choreography: about to pass a closed door with a
// mate still off the frame → HOLD (plant, face the door) until the stack forms.
// MEMORY tier: it outranks the lead's own pursuit of an unseen target (that is
// the point — breach together), but a PERCEIVED enemy still preempts the hold.
const squadStack: Consideration = (w, e) => {
  if (!e.ai!.squad) return []
  const members = liveSquad(w, e)
  if (members.length < 2 || actingLeader(members) !== e) return []
  const door = nearestClosedDoor(w, e, DOOR_NEAR)
  if (!door) return []
  const laggard = members.some((m) => m !== e && dist2d(m.pos.x, m.pos.y, door.pos.x, door.pos.y) > STACK_RANGE)
  if (!laggard) return [] // everyone's on the frame — proceed and breach
  return [{ code: STACK, score: HOLD_SCORE, tier: TIER_MEMORY, at: { x: door.pos.x, y: door.pos.y } }]
}

// A FOLLOWER's marching order: its stack slot while the lead holds at a door,
// else its formation slot off the lead's shoulderline (flank left, rear behind).
const squadFollow: Consideration = (w, e) => {
  const sq = e.ai!.squad
  if (!sq) return []
  const members = liveSquad(w, e)
  const lead = actingLeader(members)
  if (!lead || lead === e) return []
  const role = sq.role === 'flank' ? 'flank' : 'rear'
  if (lead.ai!.goal === STACK) {
    const door = nearestClosedDoor(w, lead, DOOR_NEAR)
    if (door) return [{ code: FORMUP, score: STACKUP_SCORE, tier: TIER_MEMORY, at: stackSlot(w, lead, door, role) }]
  }
  const fx = cos(lead.facing)
  const fy = sin(lead.facing)
  const at =
    role === 'flank'
      ? { x: lead.pos.x - fx * 1.1 - fy * 1.4, y: lead.pos.y - fy * 1.1 + fx * 1.4 }
      : { x: lead.pos.x - fx * 2.2, y: lead.pos.y - fy * 2.2 }
  return [{ code: FORMUP, score: FORM_SCORE, tier: TIER_MEMORY, at }]
}

// The FLANK member swings to the far side of whatever the lead is engaging:
// while it is on the lead's side and outside arm's reach, it routes to a point
// BEHIND the target instead of charging the near face. Scored a hair above its
// own threat-candidate for the same target, so the approach is the flank route;
// the moment it is close or behind, the conditions fail and `threat` fights.
const squadFlank: Consideration = (w, e) => {
  const sq = e.ai!.squad
  if (!sq || sq.role !== 'flank' || stillRuns(w, e)) return []
  const lead = actingLeader(liveSquad(w, e))
  if (!lead || lead === e || lead.ai!.mode !== 'aggro' || lead.ai!.targetId === undefined) return []
  const t = w.byId.get(lead.ai!.targetId)
  if (!t || t.dead || !t.health) return []
  const dist = dist2d(t.pos.x, t.pos.y, e.pos.x, e.pos.y)
  if (dist <= FLANK_ARRIVE) return []
  const sxv = e.pos.x - t.pos.x
  const syv = e.pos.y - t.pos.y
  const lxv = lead.pos.x - t.pos.x
  const lyv = lead.pos.y - t.pos.y
  if (sxv * lxv + syv * lyv <= 0) return [] // already opposite the lead
  const ld = vlen(lxv, lyv) || 1
  const at = { x: t.pos.x - (lxv / ld) * FLANK_STANDOFF, y: t.pos.y - (lyv / ld) * FLANK_STANDOFF }
  const score = battleScore(hateToward(w, e, t.id), e.health?.hp ?? 1, Math.max(1, dist)) + 1
  return [{ code: FLANK, score, tier: TIER_THREAT, target: t.id, at }]
}

// ── Barricader: a defender that PLUGS its wing's chokepoints ────────────────
// Walks to the tile just INSIDE each of its building's doorways and builds a
// destructible `barricade` object there (data/objects.ts): a soft junk barrier
// that shoves like furniture and shoots like a crate. HARD SAFETY RULES, all
// structural: never ON a door tile (only the adjacent-inside tile, so players
// can always destroy through), never on the bunker's promised-open patrol
// lane (bunkerLaneKeys — the same contract furniture honors), capped per
// building, and — because a barricade is an ENTITY, never a solid tile — BFS
// reachability over `level.solid` is untouched by construction.
/** Above garrison (2.5): plug the doors first, THEN mass on the core. */
const FORTIFY_SCORE = 2.6
/** Hard ceiling on live barricades per building. */
export const BARRICADE_CAP = 3
/** Close enough to the chosen tile to stand the barricade up. */
const BUILD_REACH = 0.9

const ORTHO = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const

/** The next barricade site for `b`: for each door in order, the first ORTHO
 * neighbour tile that is inside the building, walkable, off the patrol lane,
 * not the spawn/exit tile, and not already holding a door or barricade. Tile
 * coords, or null when every chokepoint is plugged (or unpluggable). Pure
 * lookups in fixed order — deterministic. Exported for its own tests. */
export const barricadeSpotFor = (w: World, b: Building): { x: number; y: number } | null => {
  const lw = w.level.w
  const lane = bunkerLaneKeys(b, lw)
  const spawnTx = Math.floor(w.level.spawn.x)
  const spawnTy = Math.floor(w.level.spawn.y)
  const exitTx = Math.floor(w.level.exit.x)
  const exitTy = Math.floor(w.level.exit.y)
  const occupied = (tx: number, ty: number): boolean =>
    w.entities.some(
      (x) =>
        !x.dead && (x.door !== undefined || x.archetype === 'barricade') && Math.floor(x.pos.x) === tx && Math.floor(x.pos.y) === ty,
    )
  for (const d of b.doors) {
    for (const [dx, dy] of ORTHO) {
      const tx = d.x + dx
      const ty = d.y + dy
      if (!rectContains(b.rect, tx, ty)) continue // the INSIDE tile only
      if (isSolidTile(w.level, tx, ty)) continue
      if (lane.has(ty * lw + tx)) continue // the patrol lane stays promised-open
      if (tx === spawnTx && ty === spawnTy) continue
      if (tx === exitTx && ty === exitTy) continue
      if (occupied(tx, ty)) continue
      return { x: tx, y: ty }
    }
  }
  return null
}

const fortify: Consideration = (w, e) => {
  const b = buildingOf(w, e)
  if (!b) return []
  let count = 0
  for (const x of w.entities) {
    if (x.archetype === 'barricade' && !x.dead && rectContains(b.rect, Math.floor(x.pos.x), Math.floor(x.pos.y))) count++
  }
  if (count >= BARRICADE_CAP) return []
  const spot = barricadeSpotFor(w, b)
  if (!spot) return []
  // Standing on the site → build it (one per think); else walk to it.
  if (dist2d(spot.x + 0.5, spot.y + 0.5, e.pos.x, e.pos.y) <= BUILD_REACH) {
    const obj = spawnObject(w, 'barricade', spot.x, spot.y)
    w.events.push({ type: 'barricade', entityId: obj.id, byId: e.id, x: spot.x + 0.5, y: spot.y + 0.5 })
    return []
  }
  return [{ code: FORTIFY, score: FORTIFY_SCORE, tier: TIER_AMBIENT, at: { x: spot.x + 0.5, y: spot.y + 0.5 } }]
}

// ── Lurker: the corner ambusher's pounce ────────────────────────────────────
// Once its dormancy trips (dormancy.ts: proximity / its door opening / a hit),
// the lurker BURSTS at the nearest perceivable player with total commitment —
// PANIC tier, so nothing (not even being wounded) breaks the charge off. The
// jump-scare only works if it never hesitates. Its `guard` flag keeps a woken
// lurker that loses its prey parked in its corner instead of ambling away.
const POUNCE_RANGE = 7
const POUNCE_SCORE = 15

const pounce: Consideration = (w, e) => {
  if (e.ai!.dormant) return []
  let best: Entity | undefined
  let bestD = POUNCE_RANGE
  for (const p of w.entities) {
    if (!p.playerCtl || p.dead || p.playerCtl.downed) continue
    const d = dist2d(p.pos.x, p.pos.y, e.pos.x, e.pos.y)
    if (d > bestD) continue
    if (!perceives(w, e, p)) continue
    bestD = d
    best = p
  }
  if (!best) return []
  return [{ code: bestD <= ENGAGE_RANGE ? BATTLE : PURSUE, score: POUNCE_SCORE, tier: TIER_PANIC, target: best.id }]
}

// ── #64 Infest: the mindless Infected host — shamble at the nearest clean
// body, never flee, never reason. Only fires on an `infected` entity. ─────────
const INFEST_SCORE = 5

const infest: Consideration = (w, e) => {
  if (!e.infected) return []
  let best: Entity | undefined
  let bestD = Infinity
  for (const p of w.entities) {
    if (p.dead || !p.health || p.infected) continue
    if (!p.playerCtl && !p.ai) continue // a living body to hunt
    if (!perceives(w, e, p)) continue
    const d = dist2d(p.pos.x, p.pos.y, e.pos.x, e.pos.y)
    if (d < bestD) {
      bestD = d
      best = p
    }
  }
  if (!best) return []
  return [{ code: bestD <= ENGAGE_RANGE ? BATTLE : PURSUE, score: INFEST_SCORE, tier: TIER_THREAT, target: best.id }]
}

// ── #67 Predator ecology: a scavenger hunts the WEAKEST thing it sees and shies
// from a healthy pack. Prey = any living body of a DIFFERENT faction (players
// have none → always prey); its own kind (same faction) is the pack, never
// hunted, so a brood stays coherent while culling the wounded of every side. ───
const STALK_SCORE = 4
const PACK_K = 3 // this many healthy enemies within reach → disengage
const PACK_RADIUS = 6
const HEALTHY_FRAC = 0.6 // "healthy" = hp at/above this fraction of max

const isPrey = (e: Entity, p: Entity): boolean =>
  p !== e && !p.dead && !!p.health && (!!p.playerCtl || !!p.ai) && p.ai?.faction !== e.ai!.faction

/** A predator that broke off from a pack does not come back in until the pack
 * is this much farther than the range that made it break off. Without the gap
 * the two rules share one edge, and flight (out) and the stalk (back in) carried
 * it across that edge every think: flee, battle, flee. */
const PACK_MARGIN = 4

/** Healthy enemies of `e` within `radius`, and the nearest of them. */
const healthyPack = (w: World, e: Entity, radius: number): { count: number; nearest?: Entity } => {
  let count = 0
  let nearest: Entity | undefined
  let nd = Infinity
  for (const p of w.entities) {
    if (!isPrey(e, p)) continue
    const d = dist2d(p.pos.x, p.pos.y, e.pos.x, e.pos.y)
    if (d > radius || p.health!.hp < p.health!.max * HEALTHY_FRAC) continue
    count++
    if (d < nd) {
      nd = d
      nearest = p
    }
  }
  return { count, nearest }
}

// Prefer the lowest-HP perceived body — the wounded get finished. Never while a
// healthy pack is near enough that closing in would trip packAvoid again.
const stalkWeakest: Consideration = (w, e) => {
  if (healthyPack(w, e, PACK_RADIUS + PACK_MARGIN).count >= PACK_K) return []
  let best: Entity | undefined
  let bestHp = Infinity
  for (const p of w.entities) {
    if (!isPrey(e, p) || !perceives(w, e, p)) continue
    if (p.health!.hp < bestHp) {
      bestHp = p.health!.hp
      best = p
    }
  }
  if (!best) return []
  const dist = Math.max(1, dist2d(best.pos.x, best.pos.y, e.pos.x, e.pos.y))
  return [{ code: engageCode(e, best.id, dist), score: STALK_SCORE, tier: TIER_THREAT, target: best.id }]
}

// Outnumbered by HEALTHY enemies → break off and reposition (PANIC tier, so it
// overrides the stalk: a predator won't wade into a losing fight).
const packAvoid: Consideration = (w, e) => {
  const { count, nearest } = healthyPack(w, e, PACK_RADIUS)
  return count >= PACK_K && nearest ? [{ code: FLEE, score: 1, tier: TIER_PANIC, target: nearest.id }] : []
}

// ── #69 Mireclaw Alpha: a PHASED apex predator (composes spore/hive/dormancy).
// Movement/targeting is gated on its own HP; the world-mutating side (summoning
// brood, regenerating in the cloud, the enrage speed burst) lives in
// systems/mireclaw.ts. Phase 1 (healthy) just pressures via `threat`/`hunt`. ───
/** Below this HP fraction the boss retreats to the spore cloud to regenerate. */
export const MIRECLAW_RETREAT_FRAC = 0.5
/** Below this HP fraction it ENRAGES — drops all self-preservation, goes faster. */
export const MIRECLAW_ENRAGE_FRAC = 0.2

const nearestPlayer = (w: World, e: Entity): Entity | undefined => {
  let best: Entity | undefined
  let bestD = Infinity
  for (const p of w.entities) {
    if (!p.playerCtl || p.dead || p.playerCtl.downed) continue
    const d = dist2d(p.pos.x, p.pos.y, e.pos.x, e.pos.y)
    if (d < bestD) {
      bestD = d
      best = p
    }
  }
  return best
}

const nearestSpore = (w: World, e: Entity): Entity | undefined => {
  let best: Entity | undefined
  let bestD = Infinity
  for (const s of w.entities) {
    if (!s.spore || s.dead) continue
    const d = dist2d(s.pos.x, s.pos.y, e.pos.x, e.pos.y)
    if (d < bestD) {
      bestD = d
      best = s
    }
  }
  return best
}

// Phase 3: below the enrage line the boss abandons self-preservation and charges
// the nearest player at PANIC tier — outscoring any flee, so it NEVER breaks off.
const enrage: Consideration = (w, e) => {
  const hp = e.health?.hp ?? 1
  const max = e.health?.max ?? 1
  if (hp > max * MIRECLAW_ENRAGE_FRAC) return []
  const p = nearestPlayer(w, e)
  if (!p) return []
  const dist = Math.max(1, dist2d(p.pos.x, p.pos.y, e.pos.x, e.pos.y))
  return [{ code: engageCode(e, p.id, dist), score: 20, tier: TIER_PANIC, target: p.id }]
}

// Phase 2: wounded (but not yet enraged) → retreat to the nearest spore cloud and
// hold there to regenerate (systems/mireclaw.ts heals it). PANIC tier suppresses
// the flee a wounded body would otherwise pick, and steers to the cloud instead.
const retreatToSpore: Consideration = (w, e) => {
  const hp = e.health?.hp ?? 1
  const max = e.health?.max ?? 1
  if (hp > max * MIRECLAW_RETREAT_FRAC || hp <= max * MIRECLAW_ENRAGE_FRAC) return []
  const spore = nearestSpore(w, e)
  if (!spore) return [] // no cloud to hide in → fall through to threat/hunt
  return [{ code: RETREAT, score: 6, tier: TIER_PANIC, at: { x: spore.pos.x, y: spore.pos.y } }]
}

// ── The group layer's brains (systems/groups.ts owns the shared state) ──────
// Every consideration below READS a group — phase, target, rally point, the
// raid's intel mark — and proposes a goal for this one member. None of them
// mutates the group: phase changes, heals, shells and charges all happen in
// the group system, so arbitration stays a pure scoring pass like the rest.

/** Gathering at the staging point: above every hunt/formation memory, so a
 * staging raider walks to the muster instead of freelancing — but at MEMORY
 * tier, so a raider that actually SEES a player still fights (and the group
 * system turns that sighting into the whole raid attacking). */
const STAGE_SCORE = 3
/** Siege escort / sapper escort holding station on its specialist. */
const ESCORT_SCORE = 2.6
/** The raid's shared intel on its target: above hunt (1.6), the station-alert
 * manhunt (1.9) and formation (2) — a raid answers its own orders first. */
const RAID_PURSUE_SCORE = 2.2
/** Specialist jobs that must not be abandoned for a fistfight (PANIC tier). */
const JOB_SCORE = 6
/** Routing beats everything a raider wants except nothing: it is over. */
const ROUT_SCORE = 8
const FALLBACK_SCORE = 3
/** A medic tending the wounded outranks its own (non-existent) fight. */
const TEND_SCORE = 6
const HANG_BACK_SCORE = 2.4
/** Taking a ring slot — PANIC tier so nothing short of rage breaks the circle. */
const RING_SCORE = 12
const RAGE_SCORE = 20
/** How far behind the line a medic with nobody to patch hangs back. */
const MEDIC_HANG_BACK = 3
/** How far a sapper backs off its planted charge. */
const SAPPER_CLEAR = 3.5

const here = (e: Entity): { x: number; y: number } => ({ x: e.pos.x, y: e.pos.y })

/** The walkable tile beside `door` nearest `e` — the side of the frame `e` is on. */
const doorFace = (w: World, door: Entity, e: Entity): { x: number; y: number } => {
  const dx = Math.floor(door.pos.x)
  const dy = Math.floor(door.pos.y)
  let best = { x: door.pos.x, y: door.pos.y }
  let bd = Infinity
  for (const [ox, oy] of ORTHO) {
    if (isSolidTile(w.level, dx + ox, dy + oy)) continue
    const c = { x: dx + ox + 0.5, y: dy + oy + 0.5 }
    const d = dist2d(c.x, c.y, e.pos.x, e.pos.y)
    if (d < bd) {
      bd = d
      best = c
    }
  }
  return best
}

/** Unit vector from b to a (or +x when they coincide). */
const away = (a: { x: number; y: number }, b: { x: number; y: number }): { x: number; y: number } => {
  const dx = a.x - b.x
  const dy = a.y - b.y
  const d = vlen(dx, dy)
  return d > 1e-6 ? { x: dx / d, y: dy / d } : { x: 1, y: 0 }
}

// A ROUTED raid runs from the nearest player. PANIC tier: the nerve is gone.
const rout: Consideration = (w, e) => {
  const g = groupOf(w, e)
  if (!g || g.phase !== 'routed') return []
  let best: Entity | undefined
  let bd = Infinity
  for (const p of livePlayers(w)) {
    const d = dist2d(p.pos.x, p.pos.y, e.pos.x, e.pos.y)
    if (d < bd) {
      bd = d
      best = p
    }
  }
  if (!best) return []
  return [{ code: FLEE, score: ROUT_SCORE, tier: TIER_PANIC, target: best.id }]
}

// A wounded raider (latched `ai.healing`, set by the group system while a medic
// lives) falls back to the medic and holds beside it until patched up.
const fallBack: Consideration = (w, e) => {
  if (!e.ai!.healing) return []
  const g = groupOf(w, e)
  if (!g) return []
  const medic = membersOf(w, g.id).find((m) => m !== e && roleOf(m) === 'medic')
  if (!medic) return []
  const d = dist2d(medic.pos.x, medic.pos.y, e.pos.x, e.pos.y)
  const at = d <= HEAL_RANGE * 0.6 ? here(e) : here(medic)
  return [{ code: FALLBACK, score: FALLBACK_SCORE, tier: TIER_PANIC, at }]
}

// The raid's ORDERS for an ordinary member, by phase: gather at the staging
// point; guard the siege gun; follow the sapper to its door (the sapper itself
// walks to the door, plants, and clears the blast); or, once the assault is
// on, close on the raid's intel mark on its target.
const raidOrders: Consideration = (w, e) => {
  const g = groupOf(w, e)
  if (!g || g.kind !== 'raid' || g.phase === 'routed' || e.ai!.healing) return []
  const role = roleOf(e)
  const members = membersOf(w, g.id)
  if (g.phase === 'staging') {
    const k = Math.max(0, members.indexOf(e))
    const ang = (2 * Math.PI * k) / Math.max(1, members.length)
    const r = k === 0 ? 0 : 1.4
    const at = { x: g.rally.x + cos(ang) * r, y: g.rally.y + sin(ang) * r }
    return [{ code: STAGE, score: STAGE_SCORE, tier: TIER_MEMORY, at }]
  }
  if (g.phase === 'siege') {
    if (role === 'artillery') return []
    const gun = members.find((m) => roleOf(m) === 'artillery')
    if (!gun) return []
    const k = Math.max(0, members.indexOf(e))
    const ang = (2 * Math.PI * k) / Math.max(1, members.length)
    const at = { x: gun.pos.x + cos(ang) * 2, y: gun.pos.y + sin(ang) * 2 }
    return [{ code: GUARD, score: ESCORT_SCORE, tier: TIER_MEMORY, at }]
  }
  if (g.phase === 'sapping') {
    const door = g.doorId !== undefined ? w.byId.get(g.doorId) : undefined
    const sapper = members.find((m) => roleOf(m) === 'sapper')
    if (role === 'sapper') {
      if (!door) return []
      // Walk up to the frame from OUR side: the last route tile before the door
      // (the group layer recorded it). Nearest-by-distance is not "our side" — a
      // sealed room's inside face is often the closer one, and routing to it
      // wedged the sapper against the very door it had come to blow.
      const face = g.face ?? doorFace(w, door, e)
      if (g.chargeAt === undefined) return [{ code: BREACH, score: JOB_SCORE, tier: TIER_PANIC, at: face }]
      // Fuse burning: back straight off the frame, clear of the blast.
      const u = away(face, door.pos)
      return [{ code: BREACH, score: JOB_SCORE, tier: TIER_PANIC, at: { x: face.x + u.x * SAPPER_CLEAR, y: face.y + u.y * SAPPER_CLEAR } }]
    }
    if (!sapper) return []
    // Stack up BEHIND the sapper (on the far side from its door), clear of the
    // blast, fanned sideways by member index. The fan is not cosmetic: slots
    // straight down the sapper's line put an escort mustered on the door side
    // head-on against the sapper walking the other way, and two bodies pushing
    // exactly along the line between them never slide past (pushApart only ever
    // separates along that line) — the sapper was measured wedged for 9 seconds.
    const ref = door ? door.pos : g.mark ?? sapper.pos
    const u = away(sapper.pos, ref)
    const back = g.chargeAt !== undefined ? SAPPER_CLEAR + 1.5 : 2
    const k = Math.max(0, members.indexOf(e))
    const lat = ((k % 3) - 1) * 1.4 || 0.7
    const at = { x: sapper.pos.x + u.x * back - u.y * lat, y: sapper.pos.y + u.y * back + u.x * lat }
    if (door && g.chargeAt !== undefined && dist2d(e.pos.x, e.pos.y, door.pos.x, door.pos.y) < SAPPER_CLEAR) {
      // Too close to a lit charge: clearing it is not optional.
      return [{ code: BREACH, score: JOB_SCORE, tier: TIER_PANIC, at }]
    }
    return [{ code: GUARD, score: ESCORT_SCORE, tier: TIER_MEMORY, at }]
  }
  // attack
  const mark = g.mark
  if (g.targetId === undefined || !mark) return []
  const t = w.byId.get(g.targetId)
  if (!t || t.dead) return []
  if (dist2d(mark.x, mark.y, e.pos.x, e.pos.y) < 1.5) return [] // on the mark: hunt/search take it from here
  return [{ code: PURSUE, score: RAID_PURSUE_SCORE, tier: TIER_MEMORY, target: t.id, at: { x: mark.x, y: mark.y } }]
}

// The SIEGE GUN keeps its distance: inside the firing band it plants (the group
// system does the firing), outside it walks the line to the ideal range — away
// from a player who closes in, toward one out of reach. PANIC tier so it never
// wades into a brawl; only when something is right on top of it does this step
// aside and let `threat` swing.
const siegeGun: Consideration = (w, e) => {
  const g = groupOf(w, e)
  if (!g || g.kind !== 'raid' || g.phase === 'routed' || !g.mark) return []
  const t = g.targetId !== undefined ? w.byId.get(g.targetId) : undefined
  if (t && !t.dead && dist2d(t.pos.x, t.pos.y, e.pos.x, e.pos.y) < 1.6) return [] // cornered: bite
  const d = dist2d(g.mark.x, g.mark.y, e.pos.x, e.pos.y)
  if (d >= LOB_HOLD_MIN && d <= LOB_HOLD_MAX) return [{ code: EMPLACE, score: JOB_SCORE, tier: TIER_PANIC, at: here(e) }]
  const u = away(e.pos, g.mark)
  return [{ code: EMPLACE, score: JOB_SCORE, tier: TIER_PANIC, at: { x: g.mark.x + u.x * LOB_IDEAL, y: g.mark.y + u.y * LOB_IDEAL } }]
}

// The MEDIC walks to whoever is hurt worst (the retreating first), and with
// nobody to patch hangs back behind the line, on the far side from the target.
const tend: Consideration = (w, e) => {
  const g = groupOf(w, e)
  if (!g || g.kind !== 'raid' || g.phase === 'routed') return []
  const members = membersOf(w, g.id)
  let best: Entity | undefined
  let bestKey = Infinity
  for (const m of members) {
    if (m === e || !m.health) continue
    const frac = m.health.hp / m.health.max
    if (frac >= 0.9) continue
    const key = frac - (m.ai!.healing ? 1 : 0) // the retreating come first
    if (key < bestKey) {
      bestKey = key
      best = m
    }
  }
  if (best) {
    // One falling back is coming TO the medic: hold and let it arrive, rather
    // than walking out to meet it at the front (where both get shot). The
    // retreat is the thing the player should see; the medic walks only to the
    // hurt who are still fighting.
    const d = dist2d(best.pos.x, best.pos.y, e.pos.x, e.pos.y)
    const hold = !!best.ai!.healing || d <= HEAL_RANGE * 0.7
    return [{ code: TEND, score: TEND_SCORE, tier: TIER_THREAT, at: hold ? here(e) : here(best) }]
  }
  if (g.phase === 'staging' || !g.mark) return [] // stage with everyone else
  const others = members.filter((m) => m !== e)
  if (others.length === 0) return []
  const c = centroid(others)
  const u = away(c, g.mark)
  return [{ code: TEND, score: HANG_BACK_SCORE, tier: TIER_MEMORY, at: { x: c.x + u.x * MEDIC_HANG_BACK, y: c.y + u.y * MEDIC_HANG_BACK } }]
}

// A MANHUNTER hound tracks the one who hurt its pack and goes straight in —
// no ring, no fear, no leash, for as long as the rage lasts.
const rage: Consideration = (w, e) => {
  const until = e.ai!.rageUntil
  if (until === undefined || w.tick >= until) return []
  const g = groupOf(w, e)
  const t = g?.targetId !== undefined ? w.byId.get(g.targetId) : undefined
  if (!t || t.dead || t.playerCtl?.downed) return []
  const d = dist2d(t.pos.x, t.pos.y, e.pos.x, e.pos.y)
  return [{ code: d <= ENGAGE_RANGE ? BATTLE : PURSUE, score: RAGE_SCORE, tier: TIER_PANIC, target: t.id, at: here(t) }]
}

// ENCIRCLEMENT: while the pack is circling, each hound takes its own slot on a
// ring round the prey instead of charging the near face; the group system
// closes the ring (everyone in place, or out of time) and `threat` takes over.
const encircle: Consideration = (w, e) => {
  const g = groupOf(w, e)
  if (!g || g.kind !== 'pack' || g.phase !== 'encircle' || g.targetId === undefined) return []
  const t = w.byId.get(g.targetId)
  if (!t || t.dead) return []
  const slot = ringSlot(w, g, membersOf(w, g.id), e, t)
  return [{ code: RING, score: RING_SCORE, tier: TIER_PANIC, target: t.id, at: slot }]
}

// A prowling pack keeps together: hounds trail the pack's first member, which
// ambles round the den (its `home`).
const packFollow: Consideration = (w, e) => {
  const g = groupOf(w, e)
  if (!g || g.kind !== 'pack' || g.phase !== 'prowl') return []
  const members = membersOf(w, g.id)
  const lead = members[0]
  if (!lead || lead === e) return []
  const k = members.indexOf(e)
  const ang = k * 2.1
  const at = { x: lead.pos.x + cos(ang) * 1.6, y: lead.pos.y + sin(ang) * 1.6 }
  return [{ code: FORMUP, score: FORM_SCORE, tier: TIER_MEMORY, at }]
}

// A TRACKER pack (a `hunted` floor) follows its prey's scent: it walks to the
// pack's periodic fix instead of prowling its den, and keeps doing so after it
// loses sight. Seeing the prey hands over to `threat`/`encircle` as usual.
const track: Consideration = (w, e) => {
  const g = groupOf(w, e)
  if (!g?.tracker || g.phase === 'encircle' || g.targetId === undefined || !g.mark) return []
  const t = w.byId.get(g.targetId)
  if (!t || t.dead) return []
  if (dist2d(g.mark.x, g.mark.y, e.pos.x, e.pos.y) < 1.5) return []
  return [{ code: PURSUE, score: RAID_PURSUE_SCORE, tier: TIER_MEMORY, target: t.id, at: { x: g.mark.x, y: g.mark.y } }]
}

// A ROOTED body (the hive spire) only lashes at what is within reach — it never
// chases, so it never routes a path it could not walk anyway.
const rooted: Consideration = (w, e) => {
  let best: Entity | undefined
  let bd = Infinity
  for (const p of w.entities) {
    if (p === e || p.dead || !p.health || !isHostileTarget(w, e, p)) continue
    const d = dist2d(p.pos.x, p.pos.y, e.pos.x, e.pos.y)
    if (d > 1.6 + p.radius || d >= bd) continue
    bd = d
    best = p
  }
  return best ? [{ code: BATTLE, score: 5, tier: TIER_THREAT, target: best.id }] : []
}

// ── Activities: a settler with nothing pressing takes a seat at a prop ─────
// (systems/activities.ts). Above garrison/work so an idle settler goes and
// does something. Held, with the incumbent margin, it outscores every other
// ambient goal, so a game is only broken by a threat (a higher tier) or by
// gunfire and blasts in earshot: a settler that hears one looks up from its
// cards, drops the claim and goes to see.
const ACTIVITY_SCORE = 2.8

const unwind: Consideration = (w, e) => {
  if (nearestNoise(w, e)) return []
  const claim = e.ai!.activity
  if (claim) {
    const at = seatPoint(w, claim)
    return at ? [{ code: claim.kind, score: ACTIVITY_SCORE, tier: TIER_AMBIENT, target: claim.site, subject: claim.seat, at }] : []
  }
  const kinds = activityKinds(w, e)
  if (kinds.length === 0) return []
  const pick = findSite(w, e, kinds)
  return pick ? [{ code: pick.kind, score: ACTIVITY_SCORE, tier: TIER_AMBIENT, target: pick.site, subject: pick.seat, at: pick.at }] : []
}

// ── The registries ─────────────────────────────────────────────────────────

export const CONSIDERATIONS: Record<string, Consideration> = {
  panic,
  fear,
  contagiousFear,
  threat,
  defendMyWing,
  squadFlank,
  squadStack,
  squadFollow,
  fortify,
  pounce,
  infest,
  packAvoid,
  stalkWeakest,
  enrage,
  retreatToSpore,
  rout,
  fallBack,
  raidOrders,
  siegeGun,
  tend,
  rage,
  encircle,
  packFollow,
  track,
  rooted,
  hunt,
  alertGuards,
  pursueMemory,
  fleeMemory,
  manhunt,
  investigate,
  drawnToStimulus,
  patrol,
  scavenge,
  garrison,
  workMyRoom,
  unwind,
  wander,
}

export interface BehaviorDef {
  /** One-line description for the `behaviors` debug verb. */
  about: string
  /** Ordered consideration ids — the order is the deterministic tie-break. */
  considerations: readonly string[]
}

export const DEFAULT_BEHAVIOR = 'basic'

export const BEHAVIORS: Record<string, BehaviorDef> = {
  basic: {
    about: 'fight, flee, catch panic, investigate, hold its turf, wander — the default townsfolk brain',
    considerations: ['panic', 'contagiousFear', 'threat', 'defendMyWing', 'pursueMemory', 'fleeMemory', 'manhunt', 'investigate', 'unwind', 'garrison', 'workMyRoom', 'wander'],
  },
  patrol: {
    about: 'walks a fixed beat; garrisons the objective wing; still fights and investigates',
    considerations: ['panic', 'threat', 'defendMyWing', 'pursueMemory', 'fleeMemory', 'manhunt', 'investigate', 'garrison', 'patrol', 'workMyRoom', 'wander'],
  },
  hunter: {
    about: 'presses a chase to last-known position, then sweeps the area; holds its turf when idle',
    considerations: ['threat', 'defendMyWing', 'hunt', 'fleeMemory', 'manhunt', 'investigate', 'garrison', 'workMyRoom', 'wander'],
  },
  skittish: {
    about: 'flees trouble, catches the crowd’s panic, runs to the nearest guard to raise the alarm, and plays cards, tinkers and rests when all is quiet',
    considerations: ['alertGuards', 'fear', 'contagiousFear', 'threat', 'pursueMemory', 'fleeMemory', 'investigate', 'unwind', 'garrison', 'workMyRoom', 'wander'],
  },
  scavenger: {
    about: 'drawn to loose items it can see; grabs them into its stash',
    considerations: ['fear', 'contagiousFear', 'threat', 'fleeMemory', 'scavenge', 'workMyRoom', 'wander'],
  },
  infected: {
    about: '#64/#66: a spore-turned host — hunts the nearest clean body, else drifts toward the hive stimulus',
    considerations: ['infest', 'drawnToStimulus', 'pursueMemory', 'wander'],
  },
  vermin: {
    about: '#66: spore-vermin — attacks what it sees, runs well clear of it when badly hurt, else swarms toward the loudest/brightest stimulus',
    considerations: ['threat', 'fleeMemory', 'drawnToStimulus', 'wander'],
  },
  predator: {
    about: '#67: a scavenger — culls the WEAKEST body in sight, flees a healthy pack, drifts to stimulus',
    considerations: ['packAvoid', 'stalkWeakest', 'drawnToStimulus', 'wander'],
  },
  mireclaw: {
    about: '#69 Mireclaw Alpha boss — phased: pressure & summon, retreat-to-spore-regen, then enrage',
    considerations: ['enrage', 'retreatToSpore', 'threat', 'hunt', 'wander'],
  },
  echo: {
    about: 'the Echo boss: comes straight for the nearest player and never breaks off (systems/echo.ts does the learning)',
    considerations: ['enrage', 'threat', 'hunt', 'wander'],
  },
  barricader: {
    about: 'a defender that plugs its wing’s doorways with junk barricades, then holds its turf',
    considerations: ['threat', 'defendMyWing', 'pursueMemory', 'fleeMemory', 'manhunt', 'investigate', 'fortify', 'garrison', 'workMyRoom', 'wander'],
  },
  lurker: {
    about: 'hides dormant in a dark corner; bursts at whoever trips it — proximity, its door opening, or a hit',
    considerations: ['pounce', 'threat', 'pursueMemory', 'wander'],
  },
  squad: {
    about: 'moves as a unit: forms on its lead, stacks both sides of a door, breaches together, flanks the lead’s target',
    // `garrison` steers the LEAD onto the objective core (followers only ever
    // see their MEMORY-tier marching orders), so a squadded wing still masses
    // on the room the players must breach — as a unit, behind its lead.
    considerations: ['threat', 'defendMyWing', 'squadFlank', 'hunt', 'fleeMemory', 'squadStack', 'squadFollow', 'manhunt', 'investigate', 'garrison', 'workMyRoom', 'wander'],
  },
  // ── The group layer (systems/groups.ts, docs/design/enemy-groups.md) ──
  raider: {
    about: 'a tide member: follows its raid’s orders (stage, guard, breach, assault), rallies to its leader, falls back to the medic when hurt, routs when the raid breaks',
    considerations: ['rout', 'fallBack', 'threat', 'raidOrders', 'hunt', 'fleeMemory', 'manhunt', 'investigate', 'wander'],
  },
  mender: {
    about: 'a raid’s medic: walks to the worst-wounded member and patches it, else hangs back behind the line; routs with the raid',
    considerations: ['rout', 'tend', 'raidOrders', 'wander'],
  },
  mortar: {
    about: 'a siege gun: keeps to its firing band from the raid’s target and lobs shells (fired by the group system); bites only when cornered',
    considerations: ['rout', 'siegeGun', 'threat', 'raidOrders', 'wander'],
  },
  hound: {
    about: 'pack fauna: prowls with its pack, ENCIRCLES prey before closing, and goes manhunter when any packmate is hurt; a hunted-floor tracker pack follows its prey’s scent',
    considerations: ['rage', 'encircle', 'threat', 'fleeMemory', 'track', 'packFollow', 'drawnToStimulus', 'wander'],
  },
  hive: {
    about: 'a rooted hive spire: lashes at whatever is in reach; its budding and spreading run in the group system',
    considerations: ['rooted', 'wander'],
  },
}

/** Resolve an entity's behavior, falling back to `basic` for a missing or
 * unknown id — a stale snapshot or typo degrades gracefully, never crashes. */
export const behaviorFor = (e: Entity): BehaviorDef =>
  BEHAVIORS[e.ai?.behavior ?? DEFAULT_BEHAVIOR] ?? BEHAVIORS[DEFAULT_BEHAVIOR]

export interface Decision {
  goal: Goal
  /** Per-consideration top score of this think — the "why" trail. */
  scores: Record<string, number>
  /** Tier of the winning candidate (what a commitment to it is guarded by). */
  tier: number
  /** The standing goal held: nothing outranked it while committed, so the
   * think changes nothing. `goal` is then only the incumbent's code. */
  held: boolean
  /** The goal runs on its own clock (a burning panic ends with its lockout),
   * so adopting it takes no commitment. */
  timed?: true
}

const round3 = (n: number): number => Math.round(n * 1000) / 1000

/** #62 — incumbent-goal hysteresis margin (a deadband). The goal an NPC ALREADY
 * holds (same code+target) gets its COMPARE score scaled up by this fraction, so
 * a rival goal must beat the standing one by a clear margin — not a hair — to
 * win. Kills the #59 battle<->flee reversal that a 1-hp spore-DOT/regen jitter
 * otherwise trips every think. Strictly WITHIN a tier: a higher TIER
 * (panic/threat over ambient) still preempts instantly, so responsiveness to a
 * real, new threat is unchanged. Shipped ON; A/B-disable via
 * `w.aiFlags.hysteresis === false`. `lastScores` stays RAW so the "why" trail is
 * honest — only arbitration sees the bonus. */
export const HYSTERESIS_MARGIN = 0.25

/**
 * Minimum ticks a goal holds once adopted. While it holds and its candidate is
 * no longer on offer, only a candidate on a HIGHER tier replaces it, so a
 * settler fleeing a scream keeps running and a fighter that blinks out of sight
 * does not drop the fight for a step. A goal still on offer competes as before,
 * through the margin above (a wounded fighter still turns to flee).
 *
 * The margin only guards a goal that is still on offer. These goals were
 * measured flipping because their candidate VANISHES: a fear pulse or a pack
 * radius is a hard edge, acting on the goal carries the body across it, and the
 * next think falls back to the ambient goal that walks it straight back in
 * (garrison→flee→garrison every 6 ticks). Holding the goal breaks that loop.
 *
 * Codes absent here never hold: wander is the floor, the squad and group layer
 * re-issue their orders every think and members must track them, and an
 * activity holds on score: its candidate stays on offer while the seat is held.
 */
const COMMIT_TICKS: Readonly<Record<string, number>> = {
  [FLEE]: 90,
  [BATTLE]: 45,
  [PURSUE]: 45,
  [SEARCH]: 45,
  [INVESTIGATE]: 60,
  [PATROL]: 60,
  [WORK]: 60,
  [GARRISON]: 60,
  [DRAWN]: 60,
  [SCAVENGE]: 60,
}

/** How long a goal adopted at `tier` holds. Flight only holds when panic
 * started it (a scream, a pack too strong to face): those are the vanishing
 * edges above. Flight from an enemy seen at the threat tier ends the way it
 * always did, by the behavior's own memory (fleeMemory), so a wounded fighter
 * that has lost the player goes back to looking around instead of running on
 * blind. Holding that flight made Castle Siege's garrison measurably harder. */
export const commitTicks = (code: string, tier: number): number =>
  code === FLEE && tier < TIER_PANIC ? 0 : (COMMIT_TICKS[code] ?? 0)

/** The tier a standing goal is protected up to this think, or undefined when
 * nothing holds it: its commitment ran out (or steering released it on
 * finishing the goal), or the entity it was about is gone. */
const holdTier = (w: World, e: Entity): number | undefined => {
  const ai = e.ai!
  const t = ai.targetId !== undefined ? w.byId.get(ai.targetId) : undefined
  if (ai.targetId !== undefined && (!t || t.dead)) return undefined
  const committed = ai.commit && w.tick < ai.commit.until ? ai.commit.tier : undefined
  return committed
}

/** Run one think: evaluate the entity's behavior and pick the winning goal.
 * Highest tier wins; within a tier, strictly-greater EFFECTIVE score (the
 * incumbent gets the hysteresis bonus) in consideration / candidate order —
 * byte-for-byte deterministic. A held incumbent then stands against any winner
 * that is not on a higher tier. */
export const decide = (w: World, e: Entity): Decision => {
  // A panicking (burning) body outranks every behavior: it just runs.
  const ai = e.ai
  if (ai?.panicFrom) {
    if (isPanicking(w, e)) return { goal: { code: FLEE, at: { ...ai.panicFrom } }, scores: { panic: 1 }, tier: TIER_PANIC, held: false, timed: true }
    ai.panicFrom = undefined
  }
  const def = behaviorFor(e)
  const hyst = w.aiFlags?.hysteresis !== false // shipped ON; only an explicit false disables
  const incumbentCode = e.ai?.goal
  const incumbentTarget = e.ai?.targetId
  const isIncumbent = (c: Candidate): boolean =>
    c.code === incumbentCode && (c.target ?? undefined) === (incumbentTarget ?? undefined)
  // Effective compare score: raw, but the standing goal gets the hysteresis bonus.
  const eff = (c: Candidate): number => (hyst && isIncumbent(c) ? c.score * (1 + HYSTERESIS_MARGIN) : c.score)
  let best: Candidate = { code: WANDER, score: WANDER_SCORE, tier: TIER_AMBIENT }
  let bestEff = eff(best)
  let offered = false
  const scores: Record<string, number> = {}
  for (const id of def.considerations) {
    const consider = CONSIDERATIONS[id]
    if (!consider) continue
    for (const c of consider(w, e)) {
      const top = scores[id]
      if (top === undefined || c.score > top) scores[id] = round3(c.score)
      if (isIncumbent(c)) offered = true
      const ce = eff(c)
      if (c.tier > best.tier || (c.tier === best.tier && ce > bestEff)) {
        best = c
        bestEff = ce
      }
    }
  }
  // A standing goal still on offer competes on score, margin and all. One whose
  // candidate vanished is held against lower tiers,
  // and against its own tier only while the challenger names no new target: a
  // fighter that lost sight of one player turns at once on another.
  if (ai && incumbentCode !== undefined && !isIncumbent(best) && !offered) {
    const guard = holdTier(w, e)
    const newTarget = best.target !== undefined && best.target !== incumbentTarget
    if (guard !== undefined && (best.tier < guard || (best.tier === guard && !newTarget))) return { goal: { code: incumbentCode }, scores, tier: guard, held: true }
  }
  const goal: Goal = { code: best.code }
  if (best.target !== undefined) goal.target = best.target
  if (best.at) goal.at = best.at
  if (best.subject !== undefined) goal.subject = best.subject
  return { goal, scores, tier: best.tier, held: false }
}

/** Single-shot arbitration for the entity's behavior (`basic` when unset) —
 * kept as the stable one-call surface for tests and tools. */
export const arbitrateGoal = (w: World, e: Entity): Goal => decide(w, e).goal
