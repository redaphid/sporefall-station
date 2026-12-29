import type { Entity } from './entity'
import type { FloorModifier } from './floorModifiers'
import { generateLevel } from './levelgen/generate'
import { isSolidTile, levelChecksum, type Level } from './levelgen/level'
import { mulberry32, type Rng } from './rng'
import { aiSystem } from './systems/ai'
import { awakeningSystem } from './systems/dormancy'
import { echoSystem } from './systems/echo'
import { mireclawSystem } from './systems/mireclaw'
import { combatSystem } from './systems/combat'
import { complexDirectorSystem, type DirectorState } from './systems/complexDirector'
import { groupSystem, type GroupsState } from './systems/groups'
import { elementSystem, fireSystem } from './systems/fire'
import { sporeSystem } from './systems/spore'
import { infectionActive, infectionSystem } from './systems/infection'
import { interactionSystem } from './systems/interaction'
import { missionSystem } from './systems/missions'
import { modifierSystem } from './systems/modifierSystem'
import { movementSystem } from './systems/movement'
import { rollSystem } from './systems/roll'
import { projectileSystem } from './systems/projectiles'
import { regenSystem } from './systems/regen'
import { statusSystem } from './systems/status'
import { statusFxSystem } from './systems/statusFx'
import { stairSystem } from './systems/stairs'
import { calmSystem, type Calm } from './systems/calm'
import { draftSystem } from './systems/draft'
import type { Annotation, EntityId, InputCmd, SimEvent, Vec2 } from './types'
import { sitOut, strikeOut, type Out } from './out'
import type { Went } from './went'

export interface MissionState {
  /** `steal`/`assassinate`/`reach` are the classic objectives. Sporefall adds:
   *  `contain`    — destroy the Spore Node (targetEntityId) before it BLOOMS;
   *                 the bloom is a soft-fail (room floods with spores), never a loss.
   *  `infiltrate` — reach & eliminate a target sealed behind a biolock (open it by
   *                 keycard, power-cut, or breach). Completes on target death. */
  template: 'steal' | 'assassinate' | 'reach' | 'contain' | 'infiltrate'
  targetEntityId?: EntityId
  targetBuilding?: number
  complete: boolean
  exitUnlocked: boolean
  description: string
  /** `contain` only: absolute tick the Spore Node blooms if still alive. Optional
   * so every other mission serializes byte-for-byte as before. */
  bloomTick?: number
  /** `contain` only: the bloom already fired (soft-fail latched, room flooded). */
  bloomed?: boolean
  /** The door entity DIRECTLY guarding the objective (boss room / objective room)
   * — its nearest gateway, tagged at mission-gen (`door.objectiveGate`). Unlocking
   * it by ANY means turns the whole floor hostile (see missions.maybeTriggerBossAggro).
   * Optional so `reach` (no target building) and pre-feature snapshots omit it. */
  objectiveDoorId?: EntityId
  /** Latch: the boss-door aggro escalation has already fired (once per floor).
   * Optional/omitted-when-false so old snapshots round-trip byte-for-byte. */
  bossAggroTriggered?: boolean
  /** STATION ALERT — the absolute tick the floor went to alert (objective met).
   * Presence IS the state: `undefined` = calm, a number = alerted for the rest of
   * the floor. An absolute tick (never a countdown) so a snapshot resumes the
   * escalation exactly where it left off. Optional/omitted when calm, so every
   * pre-feature snapshot round-trips byte-for-byte. */
  alertTick?: number
  /** STATION ALERT — the intruder the manhunt is hunting (the player who took the
   * prize). The `manhunt` consideration scores against this id. */
  alertFocusId?: EntityId
  /** STATION ALERT — the station's last BROADCAST fix on the intruder: a coarse,
   * periodically-refreshed position (see missions.ALERT_BROADCAST_TICKS), not a
   * live psychic feed. This is a perception input in the same family as
   * `noises`/`fear` — the PA//sensor net calling out where the intruder was last
   * seen — and it is what lets NPCs across the floor keep coming. Refreshing it
   * only every N ticks is what keeps the escape EVADABLE. */
  alertMark?: Vec2
  /** #86 — noticed gunfire/attacks, in ticks of sustained fire (systems/alarm.ts).
   * Omitted when 0 so a quiet floor round-trips byte-for-byte. */
  heat?: number
  /** #86 — the tick the Launch Bay's lockdown seal cycle started (the alarm hit
   * LOCKDOWN_ALARM the loud way; restarted when the objective completes). */
  lockdownTick?: number
  /** Latch: a live player has SEEN the Mireclaw Alpha, so its entrance has been
   * announced and its phases are running (systems/mireclaw.maybeReveal). Also
   * what keeps the boss dormant — and its brood unspent — until someone walks
   * in. Optional/omitted-when-false so old snapshots round-trip byte-for-byte. */
  bossRevealed?: boolean
}

/** A heard disturbance NPCs can investigate — a point that decays after a while. */
export interface Noise {
  x: number
  y: number
  /** Absolute tick at which it is forgotten. */
  expires: number
}

/** #65 — a FEAR PULSE: a scream a fleeing/dying body throws off that nearby
 * crew catch and stampede from, even with no first-hand sight of the threat. A
 * point that decays like a noise; `sourceId` is who emitted it (so a body never
 * catches its own fear). */
export interface FearPulse {
  x: number
  y: number
  /** Absolute tick at which it fades. */
  expires: number
  sourceId: EntityId
  /** Tick it was emitted. A pulse is only CAUGHT on a later tick, so terror
   * advances one hop per tick (a rolling wave) instead of the whole crowd fleeing
   * in a single pass as `emitFear` appends mid-`aiSystem`. */
  born: number
}

/** Ticks a fear pulse lingers (~1s at 30tps) — short, so terror rolls as a wave
 * and dies down rather than freezing a whole floor. */
export const FEAR_TTL = 30

/** Ticks a noise lingers for NPCs to hear and investigate (~3s at 30tps). */
export const NOISE_TTL = 90

/**
 * Run difficulty. `casual` is the forgiving mode (endless self-revives, no
 * revive penalty) — meant for playing with a young kid. `normal` restores
 * stakes: a finite per-run revive economy and a comeback penalty (see
 * combat.kill / interaction.recover). The mode is a pure sim input threaded
 * from the host session and shipped to clients so co-op agrees on the rules.
 */
export type RunMode = 'casual' | 'normal'

/** Downs a `normal`-mode run can recover from before a down becomes fatal.
 * Shared across the party — a co-op run has one pool, not one per player. */
export const REVIVES_PER_RUN = 2

export interface World {
  tick: number
  seed: number
  floor: number
  level: Level
  /** Checksum of the level `generateLevel(seed, floor)` produced, present when
   * the level came from the generator (worldFromSeed, missions.nextFloor). While
   * the live level still hashes to it, a snapshot omits the level and
   * regenerates it on load. An authored level, or a generated one a scenario
   * has carved, travels inside the snapshot instead (serialize.ts). */
  levelChecksumFromSeed?: number
  entities: Entity[]
  byId: Map<EntityId, Entity>
  nextId: EntityId
  mission: MissionState
  /** Host-only sim randomness (AI dice, loot). Clients never draw from it. */
  rng: Rng
  /** Root PRNG for the run; per-floor sim streams fork from it. */
  baseRng: Rng
  /** Per-tick FX/net events; consumed after each tick. */
  events: SimEvent[]
  /** City heat 0..3 — warden aggro threshold. */
  alarm: number
  /** Per-wing power state: `powerCut[wing] === true` means that wing's grid is
   * down (a hacked generator/Cryo Terminal), which auto-unseals its `'power'`
   * biolocks and wakes its Derelict Units. A wing absent/false = powered (the
   * default — a fresh station is fully lit). Keyed by wing id. */
  powerCut: Record<string, boolean>
  /** Active heard disturbances; NPCs investigate the nearest. */
  noises: Noise[]
  /** #65 — active fear pulses; frightened crew nearby catch them and stampede. */
  fear: FearPulse[]
  gameOver: boolean
  /** Difficulty rules for this run (see RunMode). */
  mode: RunMode
  /** Party-shared comebacks left this run; only consumed/gated in `normal`. */
  revivesLeft: number
  /** Combat tunable: when true every NPC treats players as an enemy on sight and
   * engages regardless of faction disposition (the "make them all enemies" knob).
   * Default true; turn off for a peaceful/faction-only world. Sleeping, downed and
   * cloaked-guard exemptions still apply — this only sets the baseline stance. */
  hostile: boolean
  /** AI feature toggles. The shipped autonomy fixes — #62 goal hysteresis and
   * #63 NPC-vs-NPC targeting — are ON by default; a value is only needed to
   * FORCE a feature off for A/B measurement (the ai-sim harness / regression
   * tests), or to explicitly enable/disable the gated spore-infection feature
   * (#64), which otherwise follows the mission/floor gate. NOT serialized
   * (serialize.ts whitelists fields), so the release/replay path is
   * byte-identical whether or not this is present. */
  aiFlags?: {
    /** Incumbent-goal hysteresis/deadband in `decide` (#62, fixes #59 thrash).
     * Undefined → ON (shipped). `false` → the old zero-deadband behaviour. */
    hysteresis?: boolean
    /** `threat` scores any Hostile-disposition entity, not only players — the
     * autonomous faction/sworn-enemy matrix (#63). Undefined → ON (shipped).
     * `false` → the old players-only scan. */
    npcVsNpc?: boolean
    /** Spore contagion turns exposed crew into hostile Infected (#64). Undefined
     * → follow the mission/floor gate; `true`/`false` → force on/off. */
    infection?: boolean
  }
  /** Inert on-screen annotations (labels/pins/arrows/circles/text) the render
   * overlay draws OVER the world. NO sim system reads or mutates this, so it never
   * touches determinism — it just serializes/replays with the world (see types.ts
   * `Annotation`). Default `[]`. */
  annotations: Annotation[]
  /** Indoor-complex event director schedule (systems/complexDirector.ts).
   * Present only on complex floors (3+) once the director has run; serialized
   * only when present so city-floor snapshots stay byte-identical. */
  director?: DirectorState
  /** The group layer (systems/groups.ts): live raids and hound packs, the id
   * sequence, and this floor's raid ("tide") schedule. Created by populate on
   * floors that field groups; absent otherwise and serialized only when
   * present, so every group-free snapshot is byte-identical. */
  groups?: GroupsState
  /** This floor's modifier (floorModifiers.ts), rolled by setupFloor from
   * seed+floor. Absent on a clean floor and serialized only when present, so
   * every clean-floor snapshot is byte-identical. */
  modifier?: FloorModifier
  /** Who has fallen in this run, by kind (went.ts). Absent in a world that did not
   * count from its first tick, as every one saved before there was a count: half a
   * number would pass for a whole one. */
  went?: Went
  /** Players who died for good on this floor and come back on the next (out.ts). Absent
   * when there are none, and serialized only then. */
  satOut?: Out[]
  /** Players of a saved run whom nobody holds a controller for, body and all (aside.ts).
   * Absent when there are none, and serialized only then. */
  aside?: Entity[]
  /** Nobody has done anything in this run yet, and the enemies leave the players
   * alone (systems/calm.ts). Gone with the first input, and serialized only
   * while it is there. */
  calm?: Calm
  /** Boss floors this run has left behind (systems/bosses.ts). Absent in a run from before
   * there was a second boss, which goes on meeting the Alpha. */
  bosses?: number
}

/**
 * A world's starting state: everything the engine needs to run, and nothing it
 * derives. The level is DATA here, so a test, a crafted save or a level editor
 * hands the engine a map directly and no seed is involved. `worldFromSeed` is
 * the generator that produces one of these from seed+floor.
 */
export interface WorldInit {
  level: Level
  /** Root of the sim's dice (AI rolls, loot, group and hunt streams), not the
   * source of the level. The generator uses one number for both, and the next
   * floor of any run is generated from it (missions.nextFloor). Default 1. */
  seed?: number
  /** Default 1. Floor-gated rules (complex director, boss floors, drafts) read it. */
  floor?: number
  mode?: RunMode
  hostile?: boolean
  /** Set by `worldFromSeed` only: the level is `generateLevel(seed, floor)`
   * untouched, so a snapshot may leave it out and regenerate it. */
  levelChecksumFromSeed?: number
}

/** The engine's entry: a live world from a starting state. Deterministic in
 * `init`; no seed or generator is consulted. */
export const worldFromState = (init: WorldInit): World => {
  const seed = init.seed ?? 1
  const floor = init.floor ?? 1
  const baseRng = mulberry32(seed)
  return {
    tick: 0,
    seed,
    floor,
    level: init.level,
    ...(init.levelChecksumFromSeed !== undefined ? { levelChecksumFromSeed: init.levelChecksumFromSeed } : {}),
    entities: [],
    byId: new Map(),
    nextId: 1,
    mission: {
      template: 'reach',
      complete: true,
      exitUnlocked: true,
      description: 'Reach the Launch Bay',
    },
    rng: baseRng.fork(`sim:${floor}`),
    baseRng,
    events: [],
    alarm: 0,
    powerCut: {},
    noises: [],
    fear: [],
    gameOver: false,
    mode: init.mode ?? 'normal',
    revivesLeft: REVIVES_PER_RUN,
    hostile: init.hostile ?? true,
    annotations: [],
    went: {},
  }
}

/** The generator: seed+floor to a starting state, via the level generator. */
export const worldFromSeed = (seed: number, floor: number, mode: RunMode = 'normal', hostile = true): WorldInit => {
  const level = generateLevel(seed, floor)
  return { level, seed, floor, mode, hostile, levelChecksumFromSeed: levelChecksum(level) }
}

/** Convenience for the app and tests: generate floor `floor` of run `seed` and
 * start it. Exactly `worldFromState(worldFromSeed(...))`. */
export const createWorld = (seed: number, floor: number, mode: RunMode = 'normal', hostile = true): World =>
  worldFromState(worldFromSeed(seed, floor, mode, hostile))

/** Replace `target`'s whole state with `fresh`'s, in place, so every holder of
 * the `target` reference sees the new world. Every field `fresh` lacks (a
 * director, groups, modifier, a seeded level's checksum) is cleared rather than
 * left over. `aiFlags` is not part of a snapshot, so the running world's A/B
 * toggles survive. The debug `load` verb and `applyFixture` both use this. */
export const replaceWorldInPlace = (target: World, fresh: World): void => {
  const { aiFlags } = target
  for (const k of Object.keys(target)) delete (target as unknown as Record<string, unknown>)[k]
  Object.assign(target, fresh, aiFlags ? { aiFlags } : {})
}

/** Is any wing's power currently cut? Robots (Derelict Units) turn hostile while
 * so (behaviors.ts) — the standing cost of the power-cut infiltration path. */
export const anyPowerCut = (w: World): boolean => {
  for (const k in w.powerCut) if (w.powerCut[k]) return true
  return false
}

/**
 * Is the station on ALERT — this floor's objective is met and the escape run is
 * on? Raised once per floor by missions.raiseStationAlert and never lowered
 * (the next floor gets a fresh `mission`). The single predicate the AI's alert
 * modifiers read (systems/behaviors.ts). Lives here, beside `anyPowerCut`, so
 * the scoring layer can consult it without importing the mission system.
 */
export const stationAlerted = (w: World): boolean => w.mission.alertTick !== undefined

/** Register a heard disturbance at a point; NPCs nearby will investigate it. */
export const emitNoise = (w: World, x: number, y: number, ttl = NOISE_TTL): void => {
  w.noises.push({ x, y, expires: w.tick + ttl })
}

/** #65 — throw off a fear pulse from a body's position (it starts fleeing, or
 * dies). Nearby fleesOnDamage crew catch it and stampede, and re-emit their own,
 * so terror rolls as a wave. `sourceId` keeps a body from catching its own. */
export const emitFear = (w: World, e: Entity, ttl = FEAR_TTL): void => {
  w.fear.push({ x: e.pos.x, y: e.pos.y, expires: w.tick + ttl, sourceId: e.id, born: w.tick })
}

export const addEntity = (w: World, e: Entity): Entity => {
  e.id = w.nextId++
  w.entities.push(e)
  w.byId.set(e.id, e)
  return e
}

/** Is a closed door standing on this tile? */
export const doorClosedAt = (w: World, tx: number, ty: number): boolean => {
  // Few doors per level — linear scan is fine until profiling says otherwise.
  for (const e of w.entities) {
    if (e.door && !e.door.open && !e.dead && Math.floor(e.pos.x) === tx && Math.floor(e.pos.y) === ty) {
      return true
    }
  }
  return false
}

/** Is this world tile blocked, considering walls and closed doors? */
export const isBlocked = (w: World, tx: number, ty: number): boolean =>
  isSolidTile(w.level, tx, ty) || doorClosedAt(w, tx, ty)

export const tickWorld = (w: World, rawInputs: Map<number, InputCmd>): void => {
  w.events.length = 0
  calmSystem(w, rawInputs) // floor 1, until somebody does something
  const inputs = draftSystem(w, rawInputs)
  if (w.noises.length > 0) w.noises = w.noises.filter((n) => n.expires > w.tick)
  if (w.fear.length > 0) w.fear = w.fear.filter((f) => f.expires > w.tick)
  for (const e of w.entities) {
    e.prevPos.x = e.pos.x
    e.prevPos.y = e.pos.y
  }
  complexDirectorSystem(w) // floors 3+: vent swarms, bunk ambushes, lights-out
  groupSystem(w) // raids, hound packs, hive spires: phases, morale, rally, heals, shells, spread
  modifierSystem(w) // floor modifier: tracker-pack arrivals, the tide wetting whoever wades
  awakeningSystem(w) // #68: wake dormant pods/units BEFORE they think this tick
  aiSystem(w)
  rollSystem(w, inputs)
  movementSystem(w, inputs)
  stairSystem(w) // a player who stepped onto a stair climbs (or descends) now
  combatSystem(w, inputs)
  projectileSystem(w)
  interactionSystem(w, inputs)
  fireSystem(w)
  sporeSystem(w)
  // #64 spore contagion — gated OFF by default (systems/infection.ts
  // INFECTION_ENABLED); when active, exposed crew turn into Infected hosts. Runs
  // after sporeSystem/fireSystem so this tick's spore + burning are already set
  // (the fire cure reads `burning`), before elementSystem applies the DOT.
  if (infectionActive(w)) infectionSystem(w)
  elementSystem(w)
  statusSystem(w)
  statusFxSystem(w)
  echoSystem(w)
  mireclawSystem(w) // #69 boss phases: summon / regen-in-cloud / enrage (after HP + spore/fire settle)
  // Regen runs LAST among the damage-aware systems: after every source that can
  // hurt a player this tick (so "hurt this tick" is final) and after movement (so
  // stillness reflects the settled position/velocity), before mission/sweep.
  regenSystem(w)
  missionSystem(w)
  sweepDead(w)
  w.tick++
}

/** Take one body out of the world, between two ticks. Nobody has fallen: left lying there
 * as `dead` it would be counted once more, and a crew of one on the floor and one gone is
 * a crew that is lost. Nor does it wait for whoever sits this floor out: they are off the
 * list as well. */
export const takeAway = (w: World, id: number): void => {
  strikeOut(w, (o) => o.id === id)
  const body = w.byId.get(id)
  if (!body) return
  body.dead = true // for whoever still holds on to it
  w.byId.delete(id)
  const at = w.entities.indexOf(body)
  if (at >= 0) w.entities.splice(at, 1)
}

const sweepDead = (w: World): void => {
  let removed = false
  for (const e of w.entities) {
    if (e.dead) {
      sitOut(w, e)
      w.byId.delete(e.id)
      removed = true
    }
  }
  if (removed) {
    let j = 0
    for (let i = 0; i < w.entities.length; i++) {
      if (!w.entities[i].dead) w.entities[j++] = w.entities[i]
    }
    w.entities.length = j
  }
}
