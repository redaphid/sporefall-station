// Deterministic demo setups, selected by `?scenario=`. Kept out of the sim
// proper: a scenario just seeds entities into a fresh world before play starts.

import { ARENAS, stageArena } from './arenas'
import { WEAPONS } from './data/items'
import { makeEntity, SPAWN_GRACE_TICKS, type Entity } from './entity'
import { isSolidTile, Tile } from './levelgen/level'
import { levelFromJson, type LevelJson } from './levelgen/levelText'
import { assignPatrol, populateWorld, spawnNpc } from './populate'
import { playerSpawnPoint } from './spawnPlacement'
import { LANDING_STAGE } from './stages/landing'
import { TIDE_GROUND } from './stages/tideGround'
import { igniteCell } from './systems/fire'
import { nextFloor, setupFloor } from './systems/missions'
import { findPath } from './path'
import { vlen } from './simMath'
import { atan2, cos, sin } from './simTrig'
import {
  findArrival,
  groupRng,
  healAmount,
  RETREAT_FRAC,
  RETURN_FRAC,
  spawnHive,
  spawnPack,
  spawnRaid,
  standAt,
  type RaidStrategy,
} from './systems/groups'
import { freeze, wet } from './systems/interactions'
import { applyStatus } from './systems/statusFx'
import { spawnObject } from './systems/objects'
import { addEntity, type World } from './world'

const crate = (w: World, cx: number, cy: number): Entity => {
  const e = makeEntity('interactable', 'crate', cx + 0.5, cy + 0.5, 0.4)
  e.flammable = true
  e.health = { hp: 30, max: 30, iframes: 0 }
  return addEntity(w, e)
}

const openRow = (w: World, x: number, y: number, n: number): boolean => {
  for (let i = 0; i < n; i++) if (isSolidTile(w.level, x + i, y)) return false
  return true
}

/** A run of `n` open cells nearest the level centre — a stage the camera can
 * frame without clamping into a corner. */
const findStage = (w: World, n: number): { x: number; y: number } => {
  const midX = Math.floor(w.level.w / 2)
  const midY = Math.floor(w.level.h / 2)
  let best = { x: Math.floor(w.level.spawn.x), y: Math.floor(w.level.spawn.y) }
  let bestD = Infinity
  for (let y = 1; y < w.level.h - 1; y++) {
    for (let x = 1; x < w.level.w - n; x++) {
      if (!openRow(w, x, y, n)) continue
      const d = Math.abs(x + Math.floor(n / 2) - midX) + Math.abs(y - midY)
      if (d < bestD) {
        bestD = d
        best = { x, y }
      }
    }
  }
  return best
}

/** Stand the floor's salvage down. A real run's floor has a mission (setupFloor),
 * and every way it completes throws EVERY door on the floor open (the station
 * alert / gate-breach release): the prize picked up, or the target "gone",
 * and clearing the cast deletes an assassinate/infiltrate boss outright.
 * On seed 3 the sapper scenario seals the player into the prize room, so the
 * player picked the canister up on tick 1 and the locked doors the Blast
 * Diver came to blow were all open before it arrived. The set-piece is what is
 * on the stage, not the salvage: the mission reads as done (like floor 10's
 * `reach`), so nothing in missionSystem can unseal the map under it. */
const standDown = (w: World, description: string): void => {
  w.mission = { template: 'reach', complete: true, exitUnlocked: true, description }
}

/** A row of flammable crates ending in a hapless bystander; the near crate is
 * lit so fire spreads down the row and burns the NPC down. The player watches
 * from just north so the camera centres the blaze. */
const setupFire = (w: World): void => {
  const { x, y } = findStage(w, 7)
  for (let i = 1; i <= 4; i++) crate(w, x + i, y)
  const victim = spawnNpc(w, 'civilian', x + 5 + 0.5, y + 0.5)
  victim.flammable = true
  victim.ai = undefined
  victim.intent = { x: 0, y: 0 }

  const player = w.entities.find((e) => e.playerCtl)
  if (player) {
    const py = isSolidTile(w.level, x + 3, y - 1) ? y : y - 1
    player.pos = { x: x + 3 + 0.5, y: py + 0.5 }
    player.prevPos = { x: player.pos.x, y: player.pos.y }
  }

  igniteCell(w, x + 1, y)
}

/** A still bystander at a cell centre — AI stripped so it stays put on stage. */
const bystander = (w: World, cx: number, cy: number): Entity => {
  const e = spawnNpc(w, 'civilian', cx + 0.5, cy + 0.5)
  e.ai = undefined
  e.intent = { x: 0, y: 0 }
  return e
}

/** Drop the player just north of the stage row so the camera frames it. */
const placePlayer = (w: World, x: number, y: number): void => {
  const player = w.entities.find((e) => e.playerCtl)
  if (!player) return
  const py = isSolidTile(w.level, x, y - 1) ? y : y - 1
  player.pos = { x: x + 0.5, y: py + 0.5 }
  player.prevPos = { x: player.pos.x, y: player.pos.y }
}

/** Two bystanders: one pre-frozen (ice-blue), one untouched twin. The same blow
 * lands x SHATTER_DAMAGE_MULT on the frozen one — enough to gib a bystander —
 * and at face value on the twin, who walks away. */
const setupFrost = (w: World): void => {
  const { x, y } = findStage(w, 5)
  const frozen = bystander(w, x + 1, y)
  freeze(w, frozen)
  bystander(w, x + 3, y)
  placePlayer(w, x + 2, y)
}

/** The freeze-shatter BALANCE stage: a real Mireclaw Alpha (320hp, 0.75 physical
 * resist) beside an ordinary mutant (40hp), both pre-frozen, both in one frame.
 * Hit each once and the whole fix is visible at a glance — the mutant gibs, the
 * boss takes a chunk off a full bar and keeps coming. Under the old rule both
 * died to the same single poke, which is the bug this stage exists to show. */
const setupBossFreeze = (w: World): void => {
  const { x, y } = findStage(w, 5)
  const boss = spawnNpc(w, 'boss', x + 1.5, y + 0.5)
  boss.ai = undefined // hold still on stage, like every other staged body
  boss.intent = { x: 0, y: 0 }
  freeze(w, boss)
  const mutant = spawnNpc(w, 'mutant', x + 4.5, y + 0.5)
  mutant.ai = undefined
  mutant.intent = { x: 0, y: 0 }
  freeze(w, mutant)
  placePlayer(w, x + 3, y)
}

/** A puddle of wet bystanders in a row; zapping the near one arcs down the
 * whole connected cluster. */
const setupWetElectric = (w: World): void => {
  const { x, y } = findStage(w, 6)
  for (let i = 1; i <= 4; i++) wet(w, bystander(w, x + i, y))
  placePlayer(w, x + 2, y)
}

/** The empty all-floor rectangle (`cols` x `rows` tiles, nothing standing in
 * it) nearest the level centre: a room the camera can frame, where a fleeing
 * body has somewhere to run. Falls back to `findStage` on a level without one. */
const findRoom = (w: World, cols: number, rows: number): { x: number; y: number } => {
  const midX = Math.floor(w.level.w / 2)
  const midY = Math.floor(w.level.h / 2)
  const occupied = new Set<number>()
  for (const e of w.entities) if (!e.playerCtl) occupied.add(Math.floor(e.pos.y) * w.level.w + Math.floor(e.pos.x))
  const clear = (x0: number, y0: number): boolean => {
    for (let y = y0; y < y0 + rows; y++)
      for (let x = x0; x < x0 + cols; x++) {
        const i = y * w.level.w + x
        if (w.level.tiles[i] !== Tile.Floor || w.level.solid[i] === 1 || occupied.has(i)) return false
      }
    return true
  }
  let best: { x: number; y: number } | undefined
  let bestD = Infinity
  for (let y = 1; y + rows < w.level.h; y++)
    for (let x = 1; x + cols < w.level.w; x++) {
      const d = Math.abs(x + (cols >> 1) - midX) + Math.abs(y + (rows >> 1) - midY)
      if (d < bestD && clear(x, y)) {
        bestD = d
        best = { x, y }
      }
    }
  return best ?? findStage(w, cols)
}

/** #87 — every element verb in one frame, on hostile mutants in one room. The
 * player stands at the west wall. HELD: a frozen mutant. PANICKING: a mutant the
 * player lit, which bolts east away from them. JUMPED: a shock on one mutant that
 * leaps to its neighbour 2 tiles off. BLIND: a mutant choking on spore in the far
 * corner, which can't see the player. The e2e video and stills shoot this. */
const setupElementVerbs = (w: World): void => {
  const { x, y } = findRoom(w, 9, 4)
  const player = w.entities.find((e) => e.playerCtl)
  if (player) {
    player.pos = { x: x + 0.5, y: y + 2.5 }
    player.prevPos = { ...player.pos }
    player.facing = 0
    // Tough enough to watch the whole show: the held and zapped mutants come for
    // the player once their verbs wear off.
    if (player.health) player.health.hp = player.health.max = 1000
  }
  const mutant = (dx: number, dy: number): Entity => spawnNpc(w, 'mutant', x + dx + 0.5, y + dy + 0.5)
  freeze(w, mutant(2, 0))
  applyStatus(w, mutant(2, 2), 'burning', 600, player?.id)
  const zapped = mutant(5, 0)
  mutant(7, 0) // the leap's landing: 2 tiles off, inside ARC_JUMP_RADIUS
  applyStatus(w, zapped, 'electrified', 30, player?.id)
  applyStatus(w, mutant(8, 3), 'spore', 150)
}

/** A loaded loadout (wrench / pistol / grenades) and destructible targets downrange:
 * equip the gun and fire it dry, then throw a grenade to blow the crates apart.
 * The molotov this staged before the item cull is gone; fire is still reachable
 * here by shooting a barrel or with the `incendiary` mod. */
const setupInventory = (w: World): void => {
  const { x, y } = findStage(w, 8)
  const player = w.entities.find((e) => e.playerCtl)
  if (player?.playerCtl) {
    player.pos = { x: x + 1 + 0.5, y: y + 0.5 }
    player.prevPos = { x: player.pos.x, y: player.pos.y }
    player.facing = 0 // aim east, down the row into view
    player.loadout!.inventory = [
      { itemId: 'pressureLance', qty: WEAPONS.pressureLance.durability! },
      { itemId: 'rivetDriver', qty: 3 },
      { itemId: 'grenade', qty: 2 },
    ]
    player.loadout!.activeSlot = 0
    if (player.combat) player.combat.weapon = 'pressureLance'
  }
  crate(w, x + 4, y)
  crate(w, x + 5, y)
}

/** A loadout spanning what a player can still carry after the item cull
 * (shotgun / grenade / sledgehammer) with a bystander and crate downrange to use
 * them on. Four of this stage's six original slots — freezeGrenade, chloroform,
 * molotov and adrenaline — were culled items; the stage now shows the real
 * breadth rather than staging things you can no longer find. */
const setupItems = (w: World): void => {
  const { x, y } = findStage(w, 10)
  const player = w.entities.find((e) => e.playerCtl)
  if (player?.playerCtl) {
    player.pos = { x: x + 1 + 0.5, y: y + 0.5 }
    player.prevPos = { x: player.pos.x, y: player.pos.y }
    player.facing = 0 // aim east, down the row into view
    player.loadout!.inventory = [
      { itemId: 'scatterFunnel', qty: 6 },
      { itemId: 'grenade', qty: 2 },
      { itemId: 'cageRam', qty: WEAPONS.cageRam.durability! },
    ]
    player.loadout!.activeSlot = 0
    if (player.combat) player.combat.weapon = 'scatterFunnel'
  }
  bystander(w, x + 4, y)
  crate(w, x + 7, y)
}

/** A civilian in front of two wardens and a lockkeeper: shoot the civilian and the
 * wardens (wardens) turn hostile and charge, while the unrelated lockkeeper stays calm. */
const setupRelationships = (w: World): void => {
  const { x, y } = findStage(w, 10)
  const player = w.entities.find((e) => e.playerCtl)
  if (player?.playerCtl) {
    player.pos = { x: x + 1 + 0.5, y: y + 0.5 }
    player.prevPos = { x: player.pos.x, y: player.pos.y }
    player.facing = 0 // aim east down the row
  }
  const victim = spawnNpc(w, 'civilian', x + 2 + 0.5, y + 0.5)
  victim.speed = 0 // stays put so the shot lands cleanly
  spawnNpc(w, 'warden', x + 4 + 0.5, y + 0.5)
  spawnNpc(w, 'warden', x + 5 + 0.5, y + 0.5)
  const lockkeeper = spawnNpc(w, 'lockkeeper', x + 7 + 0.5, y + 0.5)
  lockkeeper.speed = 0 // an unrelated bystander that should stay calm
}

/** The animation showcase: a stage that shows every moving part at once —
 * animated fire spreading through crates, a burning bystander throwing hit
 * sparks, a walking cast (mutant / scientist / robot / civilian ambling across),
 * a pickup in the player's path for the sparkle, and staggered grenades that
 * boom on their own fuses so an explosion plays without any input. */
const setupShowcase = (w: World): void => {
  const { x, y } = findStage(w, 9)

  // Fire: a crate row lit at one end spreads down the row (animated flames).
  for (let i = 0; i < 3; i++) crate(w, x + i, y)
  igniteCell(w, x, y)

  // A flammable bystander in the fire's path — catches, burns, sparks.
  const victim = spawnNpc(w, 'civilian', x + 3 + 0.5, y + 0.5)
  victim.flammable = true
  victim.ai = undefined
  victim.intent = { x: 0, y: 0 }

  // Walking cast: peaceful (civ faction so they don't mob the player) with a
  // cross-stage waypoint so each ambles back and forth showing its walk cycle
  // and facings. A mix of the directional-sprite archetypes.
  const walker = (arch: string, ox: number, oy: number, wx: number): void => {
    const e = spawnNpc(w, arch, x + ox + 0.5, y + oy + 0.5)
    if (e.ai) {
      e.ai.mode = 'wander'
      e.ai.faction = 'civ'
      e.ai.home = { x: x + ox + 0.5, y: y + oy + 0.5 }
      e.ai.waypoint = { x: x + wx + 0.5, y: y + oy + 0.5 }
    }
  }
  walker('warden', 6, -2, 1)
  walker('mutant', 7, 2, 1)
  walker('scientist', 6, 2, 2)
  walker('robot', 7, -1, 2)
  walker('civilian', 8, -2, 3)
  walker('acolyte', 8, 2, 3)

  // World props (real sprites, not shapes): a barrel by the fire that catches,
  // plus a vending machine as set dressing.
  const prop = (arch: string, ox: number, oy: number, flammable = false): void => {
    const e = makeEntity('interactable', arch, x + ox + 0.5, y + oy + 0.5, 0.4)
    if (flammable) {
      e.flammable = true
      e.health = { hp: 30, max: 30, iframes: 0 }
    }
    addEntity(w, e)
  }
  prop('barrel', 3, -1, true)
  prop('vending', 2, -2)

  // Player and pickup both sit on the guaranteed-open stage row so a short walk
  // left always reaches the gun (→ pickup sparkle) with the fire in frame.
  const player = w.entities.find((e) => e.playerCtl)
  if (player) {
    player.pos = { x: x + 6 + 0.5, y: y + 0.5 }
    player.prevPos = { x: player.pos.x, y: player.pos.y }
    // Showcase only: tanky so the demo can wander through fire/booms and survive.
    if (player.health) player.health = { hp: 500, max: 500, iframes: 0 }
  }
  const gun = makeEntity('pickup', 'pickup.rivetDriver', x + 4 + 0.5, y + 0.5, 0.3)
  gun.pickup = { itemId: 'rivetDriver', qty: 1 }
  addEntity(w, gun)

  // Grenades on OPEN ground at the east end (not on a crate — a grenade spawned
  // touching a health entity detonates instantly). Staggered fuses boom at
  // ~2.5s / ~5s, well clear of the player so they dazzle without hurting.
  for (const ttl of [70, 140, 210]) {
    const g = makeEntity('projectile', 'grenade', x + 8 + 0.5, y + 0.5, 0.15)
    g.projectile = { ownerId: player?.id ?? 0, damage: 0, ttl, explode: { radius: 1.0, damage: 8 } }
    addEntity(w, g)
  }
}

// ── Scripted-run stages ────────────────────────────────────────────────────
// These back the deterministic e2e videos (see e2e/ + src/input/scripted.ts).
// applyScenario runs after populateWorld, so each first clears the random crowd
// to a blank plaza, then hand-places exactly the beats its script drives.

const LANE_Y = 11 // open plaza lane below spawn — the camera frames it without clamping

/**
 * The id a wiped scripted stage renumbers its players from.
 *
 * This is CHOREOGRAPHY, not an arbitrary starting number. Several AI rhythms are
 * phased by entity id — the think stagger is `id % 5` (systems/ai.ts:107),
 * repaths are `id % REPATH_STAGGER`, strafe direction is `id % 2` — so the tick
 * on which each staged mutant thinks, routes and sidesteps is a function of the
 * ids the stage hands out. The scripted demos were tuned with the player landing
 * on an id ≡ 2 (mod 5), so the stage starts there and every beat keeps the
 * timing it was recorded at. Change this and the demos re-phase:
 * src/input/scripted.test.ts is the guard that says so.
 */
const STAGE_ID_BASE = 2

const clearStage = (w: World): void => {
  // Scripted stages are hand-choreographed around faction stances (ambient
  // civilians amble, only the rootcult mutants charge), so opt out of the global
  // "everyone's an enemy" default — hostility here comes from disposition alone.
  w.hostile = false
  // The player is spawned AFTER populateWorld, so its id — and every stage id
  // after it — is offset by however many entities populate happened to make.
  // That matters because the AI think-stagger keys off `id % 5`, so a change in
  // the population (a new mod-pickup feature, a different furniture count) would
  // silently re-phase a hand-tuned demo's choreography.
  //
  // This used to be patched one feature at a time, by subtracting exactly the
  // mod-pickups. Renumbering the survivors from the bottom of the id space
  // instead makes a scripted stage INDEPENDENT of populate altogether: the
  // plaza is wiped to the players anyway, so they may as well be entity 1..n,
  // and every stage entity placed after them gets the same id on every run
  // regardless of what levelgen and populate did upstream.
  const players = w.entities.filter((e) => !!e.playerCtl)
  w.entities = players
  w.byId.clear()
  w.nextId = STAGE_ID_BASE
  for (const e of players) {
    e.id = w.nextId++
    w.byId.set(e.id, e)
  }
}

const stageMutant = (w: World, x: number, y: number): Entity => {
  const t = spawnNpc(w, 'mutant', x, y)
  t.health = { hp: 24, max: 24, iframes: 0 }
  t.ai!.guard = true
  return t
}

const stageWanderer = (w: World, x: number, y: number): void => {
  const npc = spawnNpc(w, 'civilian', x, y)
  npc.ai!.mode = 'wander'
  npc.ai!.waypoint = { x: x + 1.5, y: y + 1 }
}

const stageDoor = (w: World, x: number, y: number, locked: boolean): void => {
  const e = makeEntity('door', 'door', x, y, 0.5)
  e.door = { open: false, locked, lockLevel: locked ? 1 : 0 }
  e.interact = { verb: locked ? 'use' : 'open', range: 1.3 }
  addEntity(w, e)
}

// move -> meet NPCs + grab a pickup -> open a door -> win a grenade+pistol battle
const stageDemo = (w: World): void => {
  clearStage(w)
  // Was a medkit before the item cull; a grenade is the pickup that still goes
  // INTO the hotbar (cash would only tick a counter), so the demo beat reads.
  const pick = makeEntity('pickup', 'pickup.grenade', 5.5, LANE_Y, 0.3)
  pick.pickup = { itemId: 'grenade', qty: 1 }
  addEntity(w, pick)
  stageWanderer(w, 8, LANE_Y - 0.6)
  stageWanderer(w, 9, LANE_Y + 1)
  const door = makeEntity('door', 'door', 12, LANE_Y, 0.5)
  door.door = { open: false, locked: false, lockLevel: 0 }
  door.interact = { verb: 'open', range: 1.3 }
  addEntity(w, door)
  stageMutant(w, 19, LANE_Y)
  stageMutant(w, 20, LANE_Y)
}

// an unlocked door to swing open, then a locked one to pick and walk through
const stageDoors = (w: World): void => {
  clearStage(w)
  stageDoor(w, 6, LANE_Y, false)
  stageDoor(w, 11, LANE_Y, true)
}

// a firing lane: three frozen targets for a clean pistol gallery
const stageShooting = (w: World): void => {
  clearStage(w)
  for (const x of [12, 15, 18]) stageMutant(w, x, LANE_Y).speed = 0
}

/**
 * The HOMING-rework proof stage (playtest: "it mostly just curves the bullets
 * into walls"), driven by the `shooting` script. A wall shields a NEARER mutant
 * north of the lane — the old global-nearest homing's bait, which it would
 * chase into the wall — while two visible mutants stand in the open: one dead
 * ahead down the lane, one off-axis south-east. The reworked seeker must kill
 * both visible mutants (the off-axis one via a real curve) and leave the
 * bunkered one untouched, every round flying straight past his cover.
 */
const stageHomingDemo = (w: World): void => {
  clearStage(w)
  // Open plaza under the whole stage (both layers — collision reads `solid`),
  // so the tuned walk and firing lane never depend on the seed's architecture.
  for (let y = 1; y <= 16; y++) {
    for (let x = 1; x <= 22; x++) {
      w.level.tiles[y * w.level.w + x] = Tile.Floor
      w.level.solid[y * w.level.w + x] = 0
    }
  }
  // The cover: a wall strip just north of the lane…
  for (let x = 10; x <= 17; x++) {
    w.level.tiles[10 * w.level.w + x] = Tile.Wall
    w.level.solid[10 * w.level.w + x] = 1
  }
  // …with the bait mutant bunkered behind it (nearest to the firing spot).
  stageMutant(w, 14.5, 8.5).speed = 0
  // The visible marks: dead ahead down the lane, and off-axis south-east.
  stageMutant(w, 18, LANE_Y).speed = 0
  stageMutant(w, 15.5, 13.5).speed = 0
  // The player's permanent pistol carries the mod under test.
  const player = w.entities.find((e) => e.playerCtl)
  const stack = player?.loadout?.inventory.find((s) => s.itemId === player.combat?.weapon)
  if (stack) stack.mods = [{ id: 'homing', stacks: 2 }]
}

// a real steal mission: grab the canister (objective done) then reach the exit
const stageMission = (w: World): void => {
  clearStage(w)
  const brief = makeEntity('pickup', 'pickup.canister', 10, LANE_Y, 0.3)
  brief.pickup = { itemId: 'canister', qty: 1 }
  addEntity(w, brief)
  w.level.exit = { x: 15, y: LANE_Y }
  w.level.tiles[LANE_Y * w.level.w + 15] = Tile.Exit
  w.mission = {
    template: 'steal',
    targetEntityId: brief.id,
    targetBuilding: -1,
    complete: false,
    exitUnlocked: false,
    description: 'Extract the specimen canister, then reach the Launch Bay',
  }
}

/** Two hostile acolytes — one at full health that charges, one badly wounded
 * that flees — plus a calm warden downrange that will investigate a noise. */
const setupAiGoals = (w: World): void => {
  const { x, y } = findStage(w, 14)
  const player = w.entities.find((e) => e.playerCtl)
  if (player?.playerCtl) {
    player.pos = { x: x + 1 + 0.5, y: y + 0.5 }
    player.prevPos = { x: player.pos.x, y: player.pos.y }
    player.facing = 0
  }
  spawnNpc(w, 'acolyte', x + 3 + 0.5, y + 0.5) // full health -> charges
  const wounded = spawnNpc(w, 'acolyte', x + 4 + 0.5, y + 0.5)
  wounded.health!.hp = 5 // < a third of max -> should flee, not fight
  spawnNpc(w, 'warden', x + 10 + 0.5, y + 0.5) // neutral bystander for the noise test
}

/** A vending machine to use, a crate to break for loot, and a row of explosive
 * barrels with a bystander to chain-detonate by gunfire. */
const setupObjects = (w: World): void => {
  const { x, y } = findStage(w, 14)
  const player = w.entities.find((e) => e.playerCtl)
  if (player?.playerCtl) {
    player.pos = { x: x + 1 + 0.5, y: y + 0.5 }
    player.prevPos = { x: player.pos.x, y: player.pos.y }
    player.facing = 0 // aim east down the row
  }
  spawnObject(w, 'vending', x, y) // adjacent west — E-interact to dispense
  spawnObject(w, 'crate', x + 3, y) // shoot to break for loot
  spawnObject(w, 'barrel', x + 6, y)
  spawnObject(w, 'barrel', x + 7, y)
  spawnObject(w, 'barrel', x + 8, y)
  const bystander = spawnNpc(w, 'civilian', x + 9 + 0.5, y + 0.5)
  bystander.speed = 0
}

/** A ring of ARMED, HOSTILE NPCs closing on the player, each with a visibly
 * different weapon (wrench / knife / pistol / shotgun / machinegun / sledgehammer /
 * freeze ray / flamethrower). Leaves the world's `hostile` default ON so every
 * ring member engages regardless of faction — the "make them all enemies" demo.
 * The player is made tanky so the swarm converges and fires without ending the
 * clip early. A blank clearing is carved so LOS/movement are unobstructed. */
const setupNpcCombat = (w: World): void => {
  const cx = Math.floor(w.level.w / 2)
  const cy = Math.floor(w.level.h / 2)
  const R = 8 // half-size of the carved clearing
  for (let y = cy - R; y <= cy + R; y++) {
    for (let x = cx - R; x <= cx + R; x++) {
      if (x > 0 && y > 0 && x < w.level.w - 1 && y < w.level.h - 1) {
        w.level.tiles[y * w.level.w + x] = Tile.Floor
        w.level.solid[y * w.level.w + x] = 0
      }
    }
  }
  // Blank the randomly-populated crowd/loot so only the staged fight is on screen.
  const players = w.entities.filter((e) => !!e.playerCtl)
  w.entities = players
  w.byId.clear()
  for (const e of players) w.byId.set(e.id, e)
  standDown(w, 'Watch them')

  const player = players[0]
  if (player) {
    player.pos = { x: cx + 0.5, y: cy + 0.5 }
    player.prevPos = { x: player.pos.x, y: player.pos.y }
    if (player.health) player.health = { hp: 100000, max: 100000, iframes: 0 } // survive the swarm for the whole clip
  }

  const ring: [string, string][] = [
    ['mutant', 'pressureLance'],
    ['mutant', 'siphonSpike'],
    ['acolyte', 'rivetDriver'],
    ['acolyte', 'scatterFunnel'],
    ['acolyte', 'coilRepeater'],
    ['mutant', 'cageRam'],
    ['acolyte', 'lullDarter'],
    ['acolyte', 'phosphorHose'],
  ]
  const radius = 6
  for (let i = 0; i < ring.length; i++) {
    const [arch, weapon] = ring[i]
    const a = (i / ring.length) * Math.PI * 2
    const nx = cx + 0.5 + cos(a) * radius
    const ny = cy + 0.5 + sin(a) * radius
    const npc = spawnNpc(w, arch, nx, ny)
    npc.combat!.weapon = weapon
    npc.ai!.sightRange = 14 // see across the clearing so they all commit at once
  }
}

/** The pluggable-behavior showcase (feat/npc-ai-ecs): four brains on one stage.
 * A skittish civilian (attacked by the scripted player) flees and runs to the
 * patrolling warden to report the misdeed; a hunter acolyte chases the player, loses
 * them behind an L-wall, walks to last-known and sweeps; a scavenger works a
 * corner of pickups; the warden walks its beat until the alert pulls it off.
 * Peaceful world — every hostility on stage comes from behaviors + disposition. */
const setupNpcAi = (w: World): void => {
  const cx = 32
  const cy = 32
  // Blank clearing: open floor, no random crowd/loot on stage. Wider to the
  // west so the whole cast stays inside the player-following camera at zoom 1.
  for (let y = cy - 13; y <= cy + 13; y++) {
    for (let x = cx - 16; x <= cx + 13; x++) {
      w.level.tiles[y * w.level.w + x] = Tile.Floor
      w.level.solid[y * w.level.w + x] = 0
    }
  }
  const players = w.entities.filter((e) => !!e.playerCtl)
  w.entities = players
  w.byId.clear()
  for (const e of players) w.byId.set(e.id, e)
  standDown(w, 'Watch them')
  w.hostile = false

  // The hide pocket, an L-wall: vertical x=23 rows 26..31, horizontal row 26 x 20..23.
  const solidify = (x: number, y: number): void => {
    w.level.tiles[y * w.level.w + x] = Tile.Wall
    w.level.solid[y * w.level.w + x] = 1
  }
  for (let y = 26; y <= 31; y++) solidify(23, y)
  for (let x = 20; x <= 23; x++) solidify(x, 26)
  // Two more, or the hunter comes round one corner and there you are: a screen along the
  // lane, and one west of the pocket. Its trail goes cold between them.
  for (let x = 25; x <= 32; x++) solidify(x, 30)
  for (let y = 25; y <= 29; y++) solidify(20, y)

  const player = players[0]
  if (player) {
    player.pos = { x: cx - 3.5, y: cy + 0.5 }
    player.prevPos = { x: player.pos.x, y: player.pos.y }
    player.facing = 0 // the skittish civilian stands just east
    if (player.health) player.health = { hp: 500, max: 500, iframes: 0 } // survive the whole clip
  }

  // Skittish: the victim-to-be, in fists' reach east of the player. Holds its
  // spot (guard) so the scripted punch lands regardless of wander dice.
  spawnNpc(w, 'civilian', cx - 2.3, cy + 0.5).ai!.guard = true

  // Hunter: sees far, holds a grudge, carries a wrench (a chase, not a shootout).
  const hunter = spawnNpc(w, 'acolyte', cx + 8.5, cy + 0.5)
  hunter.combat!.weapon = 'pressureLance'
  hunter.ai!.sightRange = 14
  if (player) hunter.ai!.rel = { [player.id]: { hate: 40, code: 'Hostile' } }

  // Patrol: the only warden on stage — also the guard the civilian will run to.
  // The beat stays >10 tiles from the victim (never a misdeed witness) yet inside
  // the fleeing civilian's 14-tile alert range, north where the camera ends up.
  const warden = spawnNpc(w, 'warden', cx - 5.5, cy - 10.5)
  assignPatrol(warden, [
    { x: cx - 5.5, y: cy - 10.5 },
    { x: cx - 1.5, y: cy - 10.5 },
    { x: cx - 5.5, y: cy - 12.5 },
  ])
  // The two are sworn enemies, and would settle that instead. Tonight each has a scene of
  // its own to play.
  hunter.ai!.rel = { ...hunter.ai!.rel, [warden.id]: { hate: 0, code: 'Friendly' } }
  warden.ai!.rel = { ...warden.ai!.rel, [hunter.id]: { hate: 0, code: 'Friendly' } }

  // Scavenger: a gleaner and its corner of loose loot, west of the hide pocket
  // so its whole fetch-and-stash routine plays on camera.
  const scav = spawnNpc(w, 'civilian', cx - 14.5, cy - 2.5)
  scav.ai!.behavior = 'scavenger'
  const drop = (itemId: string, x: number, y: number): void => {
    const e = makeEntity('pickup', `pickup.${itemId}`, x, y, 0.3)
    e.pickup = { itemId, qty: 1 }
    addEntity(w, e)
  }
  // Loose loot for the scavenger to be drawn to. bandage/medkit were culled, so
  // the bait is the two pickup kinds that still exist.
  drop('grenade', cx - 15.5, cy - 3.5)
  drop('cash', cx - 14.5, cy - 0.5)
  drop('cash', cx - 15.5, cy - 6.5)
}

/** The deliberate-AI showcase (feat/npc-ai-deliberate): three tactical moments
 * on one stage, all driven by the shipped brains + router, none scripted.
 *  - A hunter sealed in a U-pocket ROUTES out and around to its remembered
 *    prey (no wall-grinding).
 *  - A 3-man squad east of a closed door: the lead holds, the pack stacks the
 *    frame, they breach together and sweep through at the player.
 *  - A dormant lurker in a side pocket the player later strolls past — the
 *    proximity trip and the pounce.
 * Player is tanky and (per the script) passive; every beat is the AI's own. */
const setupNpcDeliberate = (w: World): void => {
  const cx = 32
  const cy = 32
  // Blank clearing, sealed from the natural map so the walls genuinely wall.
  for (let y = cy - 14; y <= cy + 14; y++) {
    for (let x = cx - 14; x <= cx + 16; x++) {
      w.level.tiles[y * w.level.w + x] = Tile.Floor
      w.level.solid[y * w.level.w + x] = 0
    }
  }
  const players = w.entities.filter((e) => !!e.playerCtl)
  w.entities = players
  w.byId.clear()
  for (const e of players) w.byId.set(e.id, e)
  standDown(w, 'Watch them')
  w.hostile = true // rootcult cast — everyone on stage engages the player on sight

  const solidify = (x: number, y: number): void => {
    w.level.tiles[y * w.level.w + x] = Tile.Wall
    w.level.solid[y * w.level.w + x] = 1
  }
  // Perimeter ring: the stage's walls must genuinely wall — no routing out
  // through whatever the natural map happens to offer beyond the clearing.
  for (let x = cx - 14; x <= cx + 16; x++) {
    solidify(x, cy - 14)
    solidify(x, cy + 14)
  }
  for (let y = cy - 14; y <= cy + 14; y++) {
    solidify(cx - 14, y)
    solidify(cx + 16, y)
  }

  const player = players[0]
  if (player) {
    player.pos = { x: cx - 6 + 0.5, y: cy + 0.5 } // (26.5, 32.5)
    player.prevPos = { x: player.pos.x, y: player.pos.y }
    player.facing = 0
    // Five melee attackers work the passive player over for the whole clip —
    // tank it (as npc-combat does) so the showcase never ends on a down screen.
    if (player.health) player.health = { hp: 100000, max: 100000, iframes: 0 }
  }

  // ── Moment 1: the U-pocket hunter (routes around, never grinds) ──────────
  // U open to the NORTH at (21..27, 25..29); hunter parked inside.
  for (let x = cx - 11; x <= cx - 5; x++) solidify(x, cy - 3) // south face y=29
  for (let y = cy - 7; y <= cy - 3; y++) {
    solidify(cx - 11, y) // west face x=21
    solidify(cx - 5, y) // east face x=27
  }
  const hunter = spawnNpc(w, 'acolyte', cx - 8 + 0.5, cy - 5 + 0.5) // (24.5, 27.5)
  hunter.combat!.weapon = 'pressureLance'
  hunter.ai!.sightRange = 14
  if (player) {
    hunter.ai!.rel = { [player.id]: { hate: 40, code: 'Hostile' } }
    hunter.ai!.mode = 'aggro'
    hunter.ai!.targetId = player.id
    hunter.ai!.lastKnownTargetPos = { x: player.pos.x, y: player.pos.y }
  }

  // ── Moment 2: the squad door-stack east of the player ────────────────────
  // Vertical wall at x=38 with one doorway at (38,32) holding a closed door.
  for (let y = cy - 14; y <= cy + 14; y++) if (y !== cy) solidify(cx + 6, y)
  const door = makeEntity('door', 'door', cx + 6 + 0.5, cy + 0.5, 0.5)
  door.door = { open: false, locked: false, lockLevel: 0 }
  door.interact = { verb: 'open', range: 1.3 }
  addEntity(w, door)
  const squaddie = (x: number, y: number, role: 'lead' | 'flank' | 'rear'): Entity => {
    const e = spawnNpc(w, 'mutant', x, y)
    e.combat!.weapon = 'pressureLance'
    e.ai!.behavior = 'squad'
    e.ai!.squad = { id: 1, role }
    e.ai!.sightRange = 12
    return e
  }
  const lead = squaddie(cx + 11 + 0.5, cy + 0.5, 'lead')
  squaddie(cx + 13 + 0.5, cy - 3 + 0.5, 'flank')
  squaddie(cx + 13 + 0.5, cy + 3 + 0.5, 'rear')
  if (player) {
    lead.ai!.rel = { [player.id]: { hate: 40, code: 'Hostile' } }
    lead.ai!.mode = 'aggro'
    lead.ai!.targetId = player.id
    lead.ai!.lastKnownTargetPos = { x: player.pos.x, y: player.pos.y }
  }

  // ── Moment 3: the lurker pocket south of the player's stroll ─────────────
  // 3-wide pocket at (25..27, 37..39), mouth open at (26,36); lurker parked
  // against its back wall. The script walks the player past the mouth late in
  // the clip — the proximity trip springs it.
  for (let x = cx - 8; x <= cx - 4; x++) {
    solidify(x, cy + 4) // top face y=36…
    solidify(x, cy + 8) // bottom face y=40
  }
  w.level.tiles[(cy + 4) * w.level.w + (cx - 6)] = Tile.Floor // …with its mouth at (26,36)
  w.level.solid[(cy + 4) * w.level.w + (cx - 6)] = 0
  for (let y = cy + 4; y <= cy + 8; y++) {
    solidify(cx - 8, y)
    solidify(cx - 4, y)
  }
  const lurker = spawnNpc(w, 'lurker', cx - 6 + 0.5, cy + 7 + 0.5) // (26.5, 39.5)
  lurker.ai!.guard = true
}

// Hero-art showcase (art-cn1 review): a blank plaza with the player on the lane
// and a small mutant pair far east. The `artcompare` script walks a full compass
// circle in place (showing every drawn facing), then marches east and swings —
// so a recording captures idle + all directions + combat in one deterministic
// run, directly comparable across art/engine-resolution builds.
const stageArtCompare = (w: World): void => {
  clearStage(w)
  const player = w.entities.find((e) => e.playerCtl)
  if (player?.playerCtl) {
    player.pos = { x: 8 + 0.5, y: LANE_Y + 0.5 }
    player.prevPos = { x: player.pos.x, y: player.pos.y }
    player.facing = Math.PI / 2 // idle facing south (toward camera)
    player.loadout!.inventory = [{ itemId: 'pressureLance', qty: 1 }]
    player.loadout!.activeSlot = 0
    if (player.combat) player.combat.weapon = 'pressureLance'
  }
  stageMutant(w, 18, LANE_Y)
  stageMutant(w, 19, LANE_Y)
}

// ── The group layer's set-pieces (systems/groups.ts, docs/design/enemy-groups.md)
//
// Unlike the carved stages above, these NEVER touch a tile: they run on the
// seed's own generated level, so a snapshot of one carries only the level's
// checksum and regenerates it from seed+floor. (A carved stage shares too: its
// snapshot carries the carved level whole, see serialize.ts.) They clear the random cast (NPCs only — doors and furniture stay, the
// sapper needs its door), make the player a tank so the clip never ends on a
// down, and stage one group against it through the same spawners play uses.
// Placement is a pure function of the seed (findArrival + a scenario fork), so
// `?seed=N&scenario=<name>` reproduces the same moment every time.

/** Clear the cast (NPCs, projectiles, groups), keep the map furniture, and make
 * the first player an unkillable, passive-friendly tank. */
const clearCast = (w: World): Entity | undefined => {
  w.entities = w.entities.filter((e) => !e.ai && !e.projectile)
  w.byId.clear()
  for (const e of w.entities) w.byId.set(e.id, e)
  w.groups = undefined
  w.hostile = true
  standDown(w, 'Hold out against the tide')
  const player = w.entities.find((e) => e.playerCtl)
  if (player?.health) player.health = { hp: 100000, max: 100000, iframes: 0 }
  return player
}

/** Stage one raid of `strategy` with an explicit muster against the player. */
const stageTide = (w: World, strategy: RaidStrategy, roster: Parameters<typeof spawnRaid>[4], name: string): void => {
  const player = clearCast(w)
  if (!player) return
  const at = findArrival(w, strategy, player, groupRng(w, `scenario:${name}`))
  if (at) spawnRaid(w, strategy, at, player, roster)
}

/** The medic set-piece. The Bog Mender stands back, just past the reach of the
 * player's pistol (MEDIC_BAND); its grunts start FORWARD of it, where the walk
 * from the medic to the player comes within MEDIC_FRONT tiles of the player,
 * already wounded below the retreat line. So the first thing they do is turn
 * and run back to the medic, take its heal beam, and walk back in: the whole
 * beat inside ~10s, and a player who shoots can catch a straggler but not
 * the medic's patch-up itself.
 *
 * It used to drop all four in one knot at the assault drop point (6-9 tiles,
 * point-blank for the pistol) at 30% hp. The grunts spawned beside the medic,
 * so there was no fall-back to see; three of them queued for one-a-second
 * heals and stood still for ~9s; the raid's own harpoons (friendly fire, fixed
 * in projectiles.ts) killed the wounded as they walked back in; and a player
 * who fought killed the lot in the first three seconds. Their hp is picked so
 * two heal pulses cross the return line, which keeps the queue short. */
const stageMedic = (w: World): void => {
  const player = clearCast(w)
  if (!player) return
  const r = groupRng(w, 'scenario:tide-medic')
  const at = findArrival(w, 'assault', player, r, MEDIC_BAND) ?? findArrival(w, 'assault', player, r)
  if (!at) return
  const g = spawnRaid(w, 'assault', at, player, ['medic', 'grunt', 'grunt', 'grunt'])
  const medic = w.entities.find((m) => m.ai?.group?.id === g.id && m.ai.group.role === 'medic')
  if (medic) {
    // The fan put it beside the drop point; it holds exactly there.
    medic.pos = { x: at.x, y: at.y }
    medic.prevPos = { x: at.x, y: at.y }
  }
  const route = findPath(w.level, at.x, at.y, player.pos.x, player.pos.y) ?? []
  const front = route.find((n) => vlen(n.x - player.pos.x, n.y - player.pos.y) <= MEDIC_FRONT) ?? at
  const hurt = (max: number): number =>
    Math.min(Math.ceil(max * RETREAT_FRAC) - 1, Math.max(1, Math.ceil(max * RETURN_FRAC) - 2 * healAmount(w.floor)))
  for (const m of w.entities) {
    if (m.ai?.group?.id !== g.id || m.ai.group.role !== 'grunt' || !m.health) continue
    m.health.hp = hurt(m.health.max)
    const spot = standAt(w, Math.floor(front.x) + 0.5, Math.floor(front.y) + 0.5)
    if (!spot) continue
    m.pos = { x: spot.x, y: spot.y }
    m.prevPos = { x: spot.x, y: spot.y }
  }
}
/** Where the Bog Mender waits: just past the starter pistol's 10-tile reach. */
const MEDIC_BAND: [number, number] = [10.5, 13]
/** How close to the player the wounded grunts start (tiles). */
const MEDIC_FRONT = 6.5

/** Seal a building for the sapper scenario: the building with the fewest
 * doorways gets a LOCKED door in every one (an existing door is locked; an open
 * doorway gets a new door entity — entities only, the tiles are untouched, so the
 * moment stays shareable). Returns a standing spot inside, or null. */
const sealBuilding = (w: World): { x: number; y: number } | null => {
  let best: (typeof w.level.buildings)[number] | undefined
  for (const b of w.level.buildings) {
    if (b.doors.length === 0) continue
    const room = b.rooms[0] ?? b.rect
    if (isSolidTile(w.level, Math.floor(room.x + room.w / 2), Math.floor(room.y + room.h / 2))) continue
    if (!best || b.doors.length < best.doors.length) best = b
  }
  if (!best) return null
  for (const d of best.doors) {
    let door = w.entities.find((e) => e.door && !e.dead && Math.floor(e.pos.x) === d.x && Math.floor(e.pos.y) === d.y)
    if (!door) {
      door = makeEntity('door', 'door', d.x + 0.5, d.y + 0.5, 0.5)
      door.interact = { verb: 'open', range: 1.3 }
      addEntity(w, door)
    }
    door.door = { open: false, locked: true, lockLevel: 3 }
  }
  const room = best.rooms[0] ?? best.rect
  return { x: Math.floor(room.x + room.w / 2) + 0.5, y: Math.floor(room.y + room.h / 2) + 0.5 }
}

export const GROUP_SCENARIOS: Record<string, (w: World) => void> = {
  /** An overseer-led tide musters out of sight, then commits as one. Shoot the
   * Bellwether (the tall brass-headed one) and watch the raid rout. */
  'tide-staging': (w) => stageTide(w, 'staging', ['leader', 'medic', 'grunt', 'grunt', 'grunt'], 'tide-staging'),
  /** A mortar battery sets up at range and shells the player over the walls;
   * escorts guard it. Rush the gun to break the siege. */
  'tide-siege': (w) => stageTide(w, 'siege', ['artillery', 'leader', 'grunt', 'grunt'], 'tide-siege'),
  /** A wounded muster with a medic: the hurt fall back to the Bog Mender, are
   * patched up, and return to the assault. */
  'tide-medic': (w) => stageMedic(w),
  /** The player is sealed inside a building (every doorway LOCKED); a sapper
   * tide arrives outside, the Blast Diver plants a charge, backs off, and blows it. */
  'tide-sappers': (w) => {
    const player = clearCast(w)
    const inside = player ? sealBuilding(w) : null
    if (!player || !inside) return
    player.pos = { x: inside.x, y: inside.y }
    player.prevPos = { x: player.pos.x, y: player.pos.y }
    const at = findArrival(w, 'sappers', player, groupRng(w, 'scenario:tide-sappers'))
    if (at) spawnRaid(w, 'sappers', at, player, ['sapper', 'grunt', 'grunt', 'grunt'])
  },
  /** Two hound packs: the near one spots the player and ENCIRCLES before
   * closing. Shoot any hound and both packs go manhunter (the howl carries). */
  'hound-ring': (w) => {
    const player = clearCast(w)
    if (!player) return
    const r = groupRng(w, 'scenario:hound-ring')
    const near = findArrival(w, 'assault', player, r)
    if (near) spawnPack(w, near, 4)
    const far = findArrival(w, 'staging', player, r)
    if (far) spawnPack(w, far, 3)
  },
  /** A hive spire in sight of the player: it buds sporelings at them, and 30s
   * in, if it still stands, it roots a second spire nearby. Burn it early. */
  'hive-spread': (w) => {
    const player = clearCast(w)
    if (!player) return
    const at = findArrival(w, 'assault', player, groupRng(w, 'scenario:hive-spread'))
    if (at) spawnHive(w, at.x, at.y)
  },
}

/** Floor `?scenario=armed` lands on when no `&floor=` is given: the first
 * indoor complex. */
export const ARMED_DEFAULT_FLOOR = 3
/** Doubled player HP. There is no armor system, so extra max HP stands in for it. */
export const ARMED_HP = 240
/** How many grenades to carry (throwables stack into one slot). */
export const ARMED_GRENADES = 30

/** `?scenario=armed[&floor=N]` drops a solo run straight onto floor N (default
 * 3, the first station complex), kitted out to survive it. The floor is built
 * by the real floor transition (`nextFloor` from N-1), so the level is exactly
 * what a run reaching N gets: every floor from 3 comes out as the indoor
 * complex with its biome, populated and with the floor's mission set. No
 * randomness of its own: the level and population come from the world's rng.
 *
 * The one-weapon rule holds (a player carries one permanent gun and cannot
 * swap), so "well armed" means one heavily modded machine gun (guns carry no
 * ammo, so it never runs dry), a big grenade stack held ready to throw, and
 * double HP at full health. */
const setupArmed = (w: World, floor = ARMED_DEFAULT_FLOOR): void => {
  const target = Math.max(1, Math.floor(floor))
  if (target !== w.floor) {
    w.floor = target - 1
    nextFloor(w)
  }
  const player = w.entities.find((e) => e.playerCtl)
  if (!player) return
  player.health = { hp: ARMED_HP, max: ARMED_HP, iframes: Math.max(player.health?.iframes ?? 0, SPAWN_GRACE_TICKS) }
  player.loadout = {
    inventory: [
      {
        itemId: 'coilRepeater',
        qty: 1,
        mods: [
          { id: 'heavy', stacks: 2 },
          { id: 'homing', stacks: 1 },
          { id: 'lifesteal', stacks: 2 },
          { id: 'pierce', stacks: 2 },
          { id: 'rapid', stacks: 1 },
        ],
      },
      { itemId: 'grenade', qty: ARMED_GRENADES },
    ],
    activeSlot: 1, // grenades held on the Use/Throw button; the gun fires regardless
  }
  if (player.combat) player.combat.weapon = 'coilRepeater'
}

/** `?scenario=stairs-demo[&floor=N]`: the `armed` kit on floor N (default 3),
 * with the player standing two tiles in front of the loft stair, facing it —
 * walk forward to climb. If floor N has no loft (the structural rule allowed
 * none), the next complex floor that does is used instead. */
const setupStairsDemo = (w: World, floor = ARMED_DEFAULT_FLOOR): void => {
  setupArmed(w, floor)
  for (let tries = 0; tries < 6 && !w.level.stairs; tries++) {
    nextFloor(w)
    setupArmed(w, w.floor)
  }
  const up = w.level.stairs?.find((l) => l.from.x < l.to.x) // the ground StairUp link
  const player = w.entities.find((e) => e.playerCtl)
  if (!up || !player) return
  const d = { n: [0, -1], e: [1, 0], s: [0, 1], w: [-1, 0] }[up.dir]
  // The ground landing is the landing of the reverse link.
  const back = w.level.stairs!.find((l) => l.from.x === up.to.x && l.from.y === up.to.y)!
  const lx = back.landing.x
  const ly = back.landing.y
  const stand = !isSolidTile(w.level, lx + d[0], ly + d[1]) ? { x: lx + d[0], y: ly + d[1] } : { x: lx, y: ly }
  player.pos = { x: stand.x + 0.5, y: stand.y + 0.5 }
  player.prevPos = { x: player.pos.x, y: player.pos.y }
  player.facing = atan2(-d[1], -d[0]) // looking at the stair
}

export interface ScenarioOpts {
  /** `?floor=`: the floor the `armed` / `stairs-demo` scenarios start on. */
  floor?: number
}

/** Every `?scenario=` name this build knows, and what it does to the world.
 * A name missing from here is NOT silently ignored: main.ts treats it as a
 * possible stale bundle (see src/app/deepLink.ts) and, failing that, shows an
 * error rather than handing the player an ordinary run that looks like theirs. */
const SCENARIOS: Readonly<Record<string, (w: World, opts: ScenarioOpts) => void>> = {
  armed: (w, opts) => setupArmed(w, opts.floor),
  'stairs-demo': (w, opts) => setupStairsDemo(w, opts.floor),
  artcompare: stageArtCompare,
  'npc-combat': setupNpcCombat,
  objects: setupObjects,
  fire: setupFire,
  frost: setupFrost,
  'boss-freeze': setupBossFreeze,
  'wet-electric': setupWetElectric,
  'element-verbs': setupElementVerbs,
  inventory: setupInventory,
  items: setupItems,
  relationships: setupRelationships,
  showcase: setupShowcase,
  demo: stageDemo,
  doors: stageDoors,
  shooting: stageShooting,
  'homing-demo': stageHomingDemo,
  mission: stageMission,
  'ai-goals': setupAiGoals,
  'npc-ai': setupNpcAi,
  'npc-deliberate': setupNpcDeliberate,
  ...GROUP_SCENARIOS,
  ...Object.fromEntries(Object.entries(ARENAS).map(([name, spec]) => [name, (w: World) => stageArena(w, spec)])),
}

/** The scenario names this build can apply, for error messages. */
export const SCENARIO_NAMES: readonly string[] = Object.keys(SCENARIOS)

export const isKnownScenario = (name: string): boolean => Object.hasOwn(SCENARIOS, name)

/** Scenarios that play a real generated floor of the run (the floor plan's
 * station decks), standing on no stage. */
const ON_GENERATED_FLOORS: ReadonlySet<string> = new Set(['armed', 'stairs-demo'])

/** The authored map a scenario stands on: the group set-pieces on the tide
 * ground, everything else on the landing stage (stages/). */
export const stageFor = (name: string): LevelJson => (Object.hasOwn(GROUP_SCENARIOS, name) ? TIDE_GROUND : LANDING_STAGE)

/** Swap the world onto an authored stage: its map, populated and with its
 * floor set up, every player at a stage spawn point and numbered after the
 * population, exactly as a fresh run on that map would be (AI rhythms phase
 * on entity ids). The stage's choreography then holds whatever district the
 * seed generated. Solo only: main.ts applies scenarios to a HostSession. */
const installStage = (w: World, stage: LevelJson): void => {
  const players = w.entities.filter((e) => e.playerCtl)
  w.level = levelFromJson(stage)
  delete w.levelChecksumFromSeed
  w.entities = []
  w.byId.clear()
  w.nextId = 1
  w.director = undefined
  w.groups = undefined
  w.modifier = undefined
  populateWorld(w)
  setupFloor(w)
  for (const p of players) {
    const at = playerSpawnPoint(w.level, p.playerCtl!.playerId)
    p.pos = { x: at.x, y: at.y }
    p.prevPos = { x: at.x, y: at.y }
    p.id = w.nextId++
    w.entities.push(p)
    w.byId.set(p.id, p)
  }
}

/** Apply a named scenario. Returns false — and leaves the world untouched —
 * for a name this build does not know. */
export const applyScenario = (w: World, name: string, opts: ScenarioOpts = {}): boolean => {
  if (!isKnownScenario(name)) return false
  if (!ON_GENERATED_FLOORS.has(name)) installStage(w, stageFor(name))
  SCENARIOS[name]!(w, opts)
  return true
}
