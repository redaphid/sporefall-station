import { isAsleep, isOutOfFight } from '../asleep'
import { itemClass, itemName, keycardId } from '../data/items'
import { makeEntity, SPAWN_GRACE_TICKS, type Entity, type Loadout } from '../entity'
import { floodLinked, groundAnchor, stairReservedKeys } from '../stairs'
import { generateLevel } from '../levelgen/generate'
import { isFloorTile, levelChecksum, themeNamed, type Building, type BuildingRole } from '../levelgen/level'
import { populateWorld, spawnNpc } from '../populate'
import type { Rng } from '../rng'
import { applyFloorModifier } from './modifierSystem'
import { spawnObject } from './objects'
import { playerSpawnPoint } from '../spawnPlacement'
import { spawnSporeBurst } from './spore'
import { dealFloorDraft } from './draft'
import { raiseFloorAggro } from './relationships'
import { alarmSystem, exitSealed } from './alarm'
import { clearFootings } from '../footing'
import { nearestTile } from '../nearestTile'
import { letBackIn } from '../out'
import { addEntity, type World } from '../world'
import { vlen } from '../simMath'

export const setupFloor = (w: World): void => {
  // Mission first — door locking depends on which building it targets.
  generateMission(w)
  spawnDoors(w)
  // …then dress the objective's gateway as a real access puzzle (Sporefall):
  // a biolock or an overgrown hatch, with its key/generator/Spore Node placed.
  applyAccessGate(w)
  // Finally, tag the objective's gateway door so a breach of it can turn the
  // floor hostile — runs on EVERY floor (even floor 1's plain locks), unlike the
  // access gate which only dresses floors >= 2.
  tagObjectiveGate(w)
  // On its own stream: nothing above moves with or without it.
  applyFloorModifier(w)
  // Last of all, once every crate and door is in: nobody starts inside one.
  clearFootings(w)
}

/** Sporefall flavour for each generic building role: the derelict station's
 * decks read as modules/wings, never earthbound "apartments" or "shops". Pure
 * lookup on the deterministic `building.role`, so a mission string is stable per
 * seed and never touches RNG. Total over the BuildingRole union. */
const WING_NAMES: Record<BuildingRole, string> = {
  shop: 'commissary',
  apartment: 'habitation module',
  office: 'operations deck',
  warehouse: 'cargo hold',
  clinic: 'med-bay',
  bunker: 'reactor core',
  mess: 'mess hall',
  galley: 'galley',
  quarters: 'crew quarters',
  washroom: 'wash block',
  lab: 'essence lab',
  medbay: 'infirmary',
  reactor: 'reactor hall',
  depot: 'stores depot',
  security: 'security post',
}

/** What a building of `role` is called on this floor: the city district's own
 * name for it, else the station-wide one (else the raw role, defensively). */
const wingNameOn = (w: World, role: BuildingRole): string =>
  (w.level.theme ? themeNamed(w.level.theme).wingNames[role] : undefined) ?? WING_NAMES[role] ?? role

/** The keycard for `building`'s gate, named as the objective banner names the
 * building. A name another keycard seal on this floor already uses gets a
 * number ("essence lab 2"); a building with no role falls back to its wing. */
export const keycardFor = (w: World, building: Building, wing: string): string => {
  const base = building.role ? wingNameOn(w, building.role) : ''
  if (!base) return keycardId(wing)
  const taken = new Set(
    w.entities.filter((e) => e.door?.sealKind === 'keycard' && e.door.keyId).map((e) => itemName(e.door!.keyId!)),
  )
  let name = base
  for (let n = 2; taken.has(itemName(keycardId(wing, name))); n++) name = `${base} ${n}`
  return keycardId(wing, name)
}

/** Absolute-tick countdown a `contain` Spore Node gets before it blooms. Long
 * enough to fight to it and burn it back; short enough that dawdling floods the
 * room (a soft-fail — harder, never a loss). ~40s at 30tps, and none of them
 * run while anybody still has reward cards up (see maybeBloom). */
const BLOOM_TICKS = 40 * 30
/** Bog integrity of an overgrown gateway hatch — fire erodes it (interaction). */
const GATEWAY_GROWTH_HP = 12

/** One door entity on every building door tile. Mission building's exterior doors are locked. */
const spawnDoors = (w: World): void => {
  const byTile = new Map<number, Entity>()
  for (let i = 0; i < w.level.buildings.length; i++) {
    const b = w.level.buildings[i]
    for (const d of b.doors) {
      const isMissionBuilding = i === w.mission.targetBuilding
      // Locks harden with depth: the lock level sets the pick-channel LENGTH
      // (see interaction.pickTicks) — L1 on floors 1-2, L2 from floor 3. Every
      // level is pickable by the default player; grenades breach as the loud
      // alternative (combat.detonate), so mission doors never dead-end a run.
      const lockLevel = isMissionBuilding ? Math.min(2, 1 + Math.floor((w.floor - 1) / 2)) : 0
      // Neighbouring complex modules share a doorway and both list it. Two
      // doors stacked on one tile are a softlock: a press only ever toggles
      // the first, and the second stays shut. The mission building's lock wins.
      const shared = byTile.get(d.y * w.level.w + d.x)
      if (shared) {
        if (isMissionBuilding) shared.door = { open: false, locked: true, lockLevel }
        continue
      }
      const e = makeEntity('door', 'door', d.x + 0.5, d.y + 0.5, 0.5)
      e.door = { open: false, locked: isMissionBuilding, lockLevel }
      e.interact = { verb: 'open', range: 1.3 }
      addEntity(w, e)
      byTile.set(d.y * w.level.w + d.x, e)
    }
  }
}

const generateMission = (w: World): void => {
  const rng = w.rng.fork('mission')
  const building = farthestBuilding(w)
  const buildingIdx = building ? w.level.buildings.indexOf(building) : -1

  if (!building) {
    w.mission = { template: 'reach', complete: true, exitUnlocked: true, description: 'Reach the Launch Bay' }
    return
  }

  // Deep floors (5+) are the bog's heart: the mission itself becomes a Sporefall
  // objective — CONTAIN a blooming Spore Node, or INFILTRATE past a biolock to a
  // Mireclaw. Gated to floor >= 5 (nothing pins deep floors), and drawn only
  // there: the `&&` short-circuits on shallow floors so the mission RNG stream
  // stays byte-identical to the frozen steal/assassinate placement table.
  if (w.floor >= 5 && generateSporefallMission(w, rng, building, buildingIdx)) return

  if (rng.chance(0.5)) {
    const spot = roomCenter(building)
    const item = makeEntity('pickup', 'pickup.canister', spot.x, spot.y, 0.3)
    item.pickup = { itemId: 'canister', qty: 1 }
    addEntity(w, item)
    w.mission = {
      template: 'steal',
      targetEntityId: item.id,
      targetBuilding: buildingIdx,
      complete: false,
      exitUnlocked: false,
      description: `Extract the specimen canister from the ${wingNameOn(w, building.role)}`,
    }
  } else {
    const spot = roomCenter(building)
    const boss = spawnNpc(w, 'boss', spot.x, spot.y)
    w.mission = {
      template: 'assassinate',
      targetEntityId: boss.id,
      targetBuilding: buildingIdx,
      complete: false,
      exitUnlocked: false,
      description: `Purge the Mireclaw Alpha in the ${wingNameOn(w, building.role)}`,
    }
  }
}

/** Deep-floor (5+) Sporefall objective. Returns true if it claimed the mission.
 *  contain    — a Spore Node grows in the core; destroy it before it blooms.
 *  infiltrate — a Mireclaw hides behind a biolock; get past it and put it down.
 * The gateway seal + key/generator/node are placed later by applyAccessGate,
 * which reads w.mission.template, so the two stay in lock-step. */
const generateSporefallMission = (w: World, rng: Rng, building: Building, buildingIdx: number): boolean => {
  const spot = roomCenter(building)
  if (rng.chance(0.5)) {
    const k = growsAt(w, tileOf(w, spot))
    const node = spawnObject(w, 'sporeNode', k % w.level.w, Math.floor(k / w.level.w))
    w.mission = {
      template: 'contain',
      targetEntityId: node.id,
      targetBuilding: buildingIdx,
      complete: false,
      exitUnlocked: false,
      description: `Burn back the Spore Node in the ${wingNameOn(w, building.role)} before it blooms`,
      bloomTick: w.tick + BLOOM_TICKS,
    }
  } else {
    const boss = spawnNpc(w, 'boss', spot.x, spot.y)
    w.mission = {
      template: 'infiltrate',
      targetEntityId: boss.id,
      targetBuilding: buildingIdx,
      complete: false,
      exitUnlocked: false,
      description: `Breach the biolock and purge the Mireclaw Alpha in the ${wingNameOn(w, building.role)}`,
    }
  }
  return true
}

/**
 * Dress the mission building's GATEWAY (the door nearest the objective room) as
 * a real access puzzle — the heart of the redesign. The scheme is chosen to fit
 * the template (contain → overgrown, infiltrate → biolock, steal/assassinate →
 * any of the three) from a DEDICATED `access` fork, so it never perturbs the
 * mission/loot/populate streams. Every scheme leaves the BREACH path open (a
 * grenade opens any hatch — combat.detonate), and places its own soft key
 * (keycard / generator / a reachable Spore Node), so a run is never dead-ended.
 * Only floors >= 2 are gated (floor 1 stays the tutorial city of plain locks).
 */
const applyAccessGate = (w: World): void => {
  if (w.floor < 2) return
  const bi = w.mission.targetBuilding
  if (bi === undefined || bi < 0) return
  const building = w.level.buildings[bi]
  // The gateway is the door nearest the objective room; outer doors stay plain
  // (pickable) so only the LAST step is gated — never the whole building.
  const gate = objectiveGateDoor(w, building)
  if (!gate) return
  const rng = w.rng.fork('access')
  const wing = `wing${bi}`
  // contain → overgrown; infiltrate → biolock (keycard/power); else free choice.
  const scheme =
    w.mission.template === 'contain'
      ? 2
      : w.mission.template === 'infiltrate'
        ? rng.int(0, 1)
        : rng.int(0, 2)

  if (scheme === 0) {
    // Keycard biolock: card carried in a cargo pod elsewhere in the building.
    const keyId = keycardFor(w, building, wing)
    gate.door!.locked = true
    gate.door!.sealKind = 'keycard'
    gate.door!.keyId = keyId
    gate.door!.wing = wing
    placeKeycard(w, building, keyId, rng)
  } else if (scheme === 1) {
    // Power biolock: cut the wing at its generator (the loud, systemic key).
    gate.door!.locked = true
    gate.door!.sealKind = 'power'
    gate.door!.wing = wing
    placeGenerator(w, building, wing, rng)
  } else {
    // Overgrown hatch fed by a Spore Node outside it. Even on `contain`, whose
    // objective is a node too: that one grows behind this hatch, so feeding the
    // hatch from it would hide the key behind its own gate.
    gate.door!.locked = true
    gate.door!.overgrown = true
    gate.door!.growthHp = GATEWAY_GROWTH_HP
    gate.flammable = true // fire can catch on the bog and erode the growth
    const node = placeSporeNode(w, building, rng)
    if (node) gate.door!.nodeId = node.id
  }
}

/** Door entities standing on this building's door tiles. */
const buildingDoors = (w: World, building: Building): Entity[] =>
  w.entities.filter(
    (e) => e.door && building.doors.some((d) => d.x === Math.floor(e.pos.x) && d.y === Math.floor(e.pos.y)),
  )

/** The single door DIRECTLY gating the objective: the building door nearest the
 * objective room's centre. Deterministic (a pure nearest-reduce, no RNG). Both
 * the access-gate dressing and the boss-door tag key off this, so the door that
 * gets sealed is exactly the door that triggers the aggro. Undefined if the
 * building has no doors. */
const objectiveGateDoor = (w: World, building: Building): Entity | undefined => {
  const doors = buildingDoors(w, building)
  if (doors.length === 0) return undefined
  const room = building.objectiveRoom ?? building.rect
  const cx = room.x + room.w / 2
  const cy = room.y + room.h / 2
  return doors.reduce((best, d) =>
    vlen(d.pos.x - cx, d.pos.y - cy) < vlen(best.pos.x - cx, best.pos.y - cy) ? d : best,
  )
}

/** Mark the objective's gateway so a breach of it (by ANY unlock method) turns
 * the floor hostile. Runs on every floor with a target building — `reach` (no
 * building) has no boss door, so nothing is tagged and the escalation never fires. */
const tagObjectiveGate = (w: World): void => {
  const bi = w.mission.targetBuilding
  if (bi === undefined || bi < 0) return
  const gate = objectiveGateDoor(w, w.level.buildings[bi])
  if (!gate) return
  gate.door!.objectiveGate = true
  w.mission.objectiveDoorId = gate.id
}

/** A door only its soft key (or a breach) opens: a keycard or power biolock,
 * or an overgrown hatch. A plain lock is not a seal: every lock is pickable. */
const isSealedDoor = (d: Entity): boolean =>
  !!d.door &&
  !d.dead &&
  !d.door.open &&
  (d.door.overgrown === true || (d.door.locked && (d.door.sealKind === 'keycard' || d.door.sealKind === 'power')))

const tileOf = (w: World, at: { x: number; y: number }): number => Math.floor(at.y) * w.level.w + Math.floor(at.x)

/** Tiles a player can walk to from the spawn with every sealed door shut. A seal's
 * key must land in here, or it can sit behind the very gate it opens (a
 * single-door station module is all behind its gate).
 *
 * `without` the goal's own room, that is, and whatever lies beyond it. Most
 * modules are one room with a second, plain door: a walk through that one ends
 * at the goal's feet, and a key lying there opens a gate nobody needs any more. */
const outsideTheSeals = (w: World, without?: Uint8Array): Uint8Array => {
  const shut = new Set(w.entities.filter(isSealedDoor).map((e) => tileOf(w, e.pos)))
  return floodLinked(w.level, tileOf(w, w.level.spawn), (k) => shut.has(k) || without?.[k] === 1)
}

/** The room the goal is in, wall to wall with every door of the floor shut. */
const goalsRoom = (w: World): Uint8Array | undefined => {
  const goal = w.mission.targetEntityId === undefined ? undefined : w.byId.get(w.mission.targetEntityId)
  if (!goal) return undefined
  const doors = new Set(w.entities.filter((e) => e.door).map((e) => tileOf(w, e.pos)))
  return floodLinked(w.level, tileOf(w, goal.pos), (k) => doors.has(k))
}

const doorTiles = (w: World): Set<number> => new Set(w.level.buildings.flatMap((b) => b.doors.map((d) => d.y * w.level.w + d.x)))

/** Where the goal's node grows: at the heart of its room. With a crate there, in the
 * open beside it. A node in a crate is a crate, to whoever has come to burn a node. */
const growsAt = (w: World, heart: number): number => {
  const things = new Set(w.entities.filter((e) => e.kind === 'interactable' && !e.dead).map((e) => tileOf(w, e.pos)))
  if (!things.has(heart)) return heart
  const doors = doorTiles(w)
  const beside = (good: (k: number) => boolean): number | undefined => nearestTile(w.level, heart, good, (k) => doors.has(k))
  return beside(standsWell(w)) ?? beside((k) => !things.has(k)) ?? heart
}

/** May a generator or a node stand on this tile? By the rule of all the furniture
 * (populate.furnishInteriors): it takes no way from anybody, nor the last clear
 * side of a thing beside it. And not right before a door, where it would be nearer
 * to the hand than the door is. */
const standsWell = (w: World): ((k: number) => boolean) => {
  const W = w.level.w
  const beside = (k: number): number[] => [k + 1, k - 1, k + W, k - W]
  const doors = doorTiles(w)
  const things = new Set(w.entities.filter((e) => e.kind === 'interactable' && !e.door && !e.dead).map((e) => tileOf(w, e.pos)))
  const reach = (also?: number): Uint8Array => floodLinked(w.level, tileOf(w, w.level.spawn), (k) => k === also || things.has(k))
  const count = (mask: Uint8Array): number => mask.reduce((n, on) => n + on, 0)
  const open = reach()
  const all = count(open)
  /** What is open round it hangs together without it: then nothing needs it. */
  const spare = (k: number): boolean => {
    const ring = [k - W, k - W + 1, k + 1, k + W + 1, k + W, k + W - 1, k - 1, k - W - 1]
    return ring.filter((n, i) => open[n] && !open[ring[(i + 7) % 8]]).length < 2
  }
  return (k) => {
    if (!open[k] || beside(k).some((n) => doors.has(n))) return false
    const shutsIn = beside(k).some((n) => things.has(n) && !beside(n).some((m) => m !== k && open[m]))
    return !shutsIn && (spare(k) || count(reach(k)) === all - 1)
  }
}

const inInterior = (r: Building['rect'], x: number, y: number): boolean =>
  x > r.x && x < r.x + r.w - 1 && y > r.y && y < r.y + r.h - 1

/** A floor tile for a seal's key: reachable from the spawn with every seal shut
 * and without coming through the goal's room, and never the spawn, the exit, a
 * stair approach or a doorway. Only if that room is all there is outside the
 * seals, a tile in there. Prefers the objective building (its other rooms), then
 * any building's interior, then any reachable floor.
 *
 * The rooms are furnished by now. So a card lies beside the cabinet and not in it,
 * and a thing one cannot walk through (`solid`) stands where a cabinet might: from
 * the tile that was drawn, on to the next one that will do. Null when nothing
 * outside the seals is free. Call after the gate is sealed. */
const keyTile = (w: World, building: Building, rng: Rng, solid = false): { tx: number; ty: number } | null => {
  const W = w.level.w
  const taken = new Set<number>(stairReservedKeys(w.level))
  taken.add(tileOf(w, w.level.spawn))
  taken.add(w.level.exit.y * W + w.level.exit.x)
  const standing = new Set<number>()
  for (const e of w.entities) {
    if (e.door) taken.add(tileOf(w, e.pos))
    else if (e.kind === 'interactable' || e.pickup) standing.add(tileOf(w, e.pos))
  }
  const free = (reach: Uint8Array): number[] => {
    const out: number[] = []
    for (let k = 0; k < reach.length; k++) if (reach[k] && !taken.has(k) && isFloorTile(w.level.tiles[k])) out.push(k)
    return out
  }
  const room = goalsRoom(w)
  // A goal out in the open has no room, and nothing to be kept out of.
  const apart = room && !room[tileOf(w, w.level.spawn)] ? free(outsideTheSeals(w, room)) : []
  const tiles = apart.length > 0 ? apart : free(outsideTheSeals(w))
  const preferences: ((x: number, y: number) => boolean)[] = [
    (x, y) => inInterior(building.rect, x, y),
    (x, y) => w.level.buildings.some((b) => inInterior(b.rect, x, y)),
    () => true,
  ]
  const pools = preferences.map((prefer) => tiles.filter((k) => prefer(k % W, Math.floor(k / W)))).filter((pool) => pool.length > 0)
  if (pools.length === 0) return null
  const drawn = rng.int(0, pools[0].length - 1)
  const clear = (k: number): boolean => !standing.has(k)
  const well = solid ? standsWell(w) : () => true
  for (const good of [(k: number) => clear(k) && well(k), clear, () => true]) {
    for (const pool of pools) {
      const from = drawn % pool.length
      const k = pool.slice(from).find(good) ?? pool.slice(0, from).find(good)
      if (k !== undefined) return { tx: k % W, ty: Math.floor(k / W) }
    }
  }
  return null
}

/** Drop the wing keycard where a player can reach it without passing the gate
 * it opens. A breach still opens the gate if no tile was free. */
const placeKeycard = (w: World, building: Building, keyId: string, rng: Rng): void => {
  const t = keyTile(w, building, rng)
  if (!t) return
  const e = makeEntity('pickup', `pickup.${keyId}`, t.tx + 0.5, t.ty + 0.5, 0.3)
  e.pickup = { itemId: keyId, qty: 1 }
  addEntity(w, e)
}

/** Spawn the wing's generator outside the gate; hacking it cuts the wing. */
const placeGenerator = (w: World, building: Building, wing: string, rng: Rng): void => {
  const t = keyTile(w, building, rng, true)
  if (!t) return
  const gen = spawnObject(w, 'generator', t.tx, t.ty)
  gen.wing = wing
}

/** Spawn a Spore Node outside the gate (its death un-overgrows the linked gateway). */
const placeSporeNode = (w: World, building: Building, rng: Rng): Entity | null => {
  const t = keyTile(w, building, rng, true)
  if (!t) return null
  return spawnObject(w, 'sporeNode', t.tx, t.ty)
}

const farthestBuilding = (w: World): Building | null => {
  // Complex floors name their objective: the DEEPEST module by doors crossed
  // from the spawn (levelgen/complex.ts, floorplan spec P2), which is not
  // always the one farthest as the crow flies.
  const named = w.level.complex?.objective
  if (named !== undefined && named >= 0 && named < w.level.buildings.length) return w.level.buildings[named]
  let best: Building | null = null
  let bestDist = -1
  for (const b of w.level.buildings) {
    const cx = b.rect.x + b.rect.w / 2
    const cy = b.rect.y + b.rect.h / 2
    const d = vlen(cx - w.level.spawn.x, cy - w.level.spawn.y)
    if (d > bestDist) {
      best = b
      bestDist = d
    }
  }
  return best
}

/** Centre of the building's EXPLICIT objective room — the room its generator
 * designated for mission targets (bunker core, vault, loop core, …). No array-
 * order inference: if a generator forgot to designate one, fall back to the
 * whole interior so the target still lands inside the building. */
const roomCenter = (b: Building): { x: number; y: number } => {
  const room = b.objectiveRoom ?? { x: b.rect.x + 1, y: b.rect.y + 1, w: b.rect.w - 2, h: b.rect.h - 2 }
  return { x: room.x + room.w / 2, y: room.y + room.h / 2 }
}

/** The live player nearest (x,y) — the focus an escalation turns on (co-op
 * NPCs re-target the closest threat anyway; this just seeds the memory). Somebody
 * on their feet before somebody down, and before a body whose phone is asleep: the
 * goal may fall at that one's side, by whoever's hand. Falls back to any player
 * entity if none are alive. */
const nearestPlayer = (w: World, x: number, y: number): Entity | undefined => {
  const nearest = (who: (e: Entity) => boolean): Entity | undefined => {
    let best: Entity | undefined
    let bestD = Infinity
    for (const e of w.entities) {
      if (!e.playerCtl || !who(e)) continue
      const d = vlen(e.pos.x - x, e.pos.y - y)
      if (d < bestD) {
        bestD = d
        best = e
      }
    }
    return best
  }
  return nearest((e) => !e.dead && !isOutOfFight(e)) ?? nearest((e) => !e.dead && !isAsleep(e)) ?? nearest((e) => !e.dead) ?? w.entities.find((e) => e.playerCtl)
}

/**
 * The station unseals: every door (except `exceptId`, if given) pops open —
 * locks drop, biolock seals and overgrowth clear. Returns how many changed.
 * Doors are entities, so this touches no tiles and no rng — deterministic.
 *
 * SAFETY: this only ever sets `open = true`. It can never re-create the
 * "character stuck in a door" bug (fix/door-stuck, 795d336), because that bug
 * needs a door to CLOSE onto a body — a closed door's tile is solid to the
 * collision resolver and a body inside it fails the fit test in every
 * direction, forever. Opening is the always-safe direction, and is in fact the
 * documented ESCAPE hatch from that state. So no doorway-occupant check is
 * needed or wanted here: adding one could only ever refuse an open, which is
 * the direction that frees people.
 */
const releaseAllDoors = (w: World, exceptId?: number): number => {
  let released = 0
  for (const e of w.entities) {
    if (!e.door || e.dead || e.id === exceptId) continue
    if (e.door.open && !e.door.locked) continue
    e.door.open = true
    e.door.locked = false
    e.door.overgrown = false
    released++
  }
  return released
}

/** How often the station re-broadcasts its fix on the intruder while on alert
 * (~2s at 30tps). This single number is the escape run's difficulty dial.
 *
 * It is a COARSE fix, deliberately: between broadcasts the hunters walk to a
 * stale position, so breaking line of sight and moving buys real ground and the
 * run stays evadable. Shorter would approach an unfair psychic tail; much
 * longer and the manhunt loses the scent and the finale goes limp. Paired with
 * PLAYER_SPEED 4.5 vs NPC 2.5-4.6, a player who leaves immediately outruns the
 * pursuit and a player who loots the room gets converged on — which is exactly
 * the "survivable if you move, punishing if you dawdle" brief. */
export const ALERT_BROADCAST_TICKS = 60

/**
 * STATION ALERT — the escape run begins. Fired once per floor by
 * `completeMission` the moment the objective is met:
 *
 *  1. EVERY door on the floor unseals and pops open (`releaseAllDoors`) — locks,
 *     biolocks and overgrowth alike. Open-only, so the door-stuck bug stays dead.
 *  2. Every NPC on the floor is flipped hostile and locked onto the intruder
 *     (`raiseFloorAggro` — the existing disposition machinery, alarm maxed).
 *  3. The alert state latches with the absolute tick, the intruder's id, and the
 *     station's first positional fix on them.
 *
 * The lasting AGGRESSION is not applied here: it comes from the alert modifiers
 * inside the normal utility scoring (systems/behaviors.ts `manhunt` /
 * `pursueMemory` / `threat`), which read `stationAlerted(w)`. This function only
 * sets state — no per-NPC goal is forced beyond the one-shot lock-on that
 * `raiseFloorAggro` already did before this feature.
 *
 * Deterministic: pure state writes off the tick counter, no RNG, no wall-clock.
 */
const raiseStationAlert = (w: World, focus: Entity): void => {
  if (w.mission.alertTick !== undefined) return // latched: once per floor
  // A posthumous completion (the party wiped, then a fire finished the target)
  // hands us a CORPSE as the focus — `nearestPlayer` falls back to any player
  // entity, live or not. Raising the alert on one would park the whole floor on
  // a dead body and broadcast at it for the rest of the level. No intruder left
  // standing, no manhunt.
  if (focus.dead) return
  const doorsOpened = releaseAllDoors(w)
  raiseFloorAggro(w, focus)
  // The alert SUBSUMES the stage-one gateway breach: it is a strict superset
  // (alarm maxed, every door open, plus the manhunt). Latch stage one too, or
  // the gate we just threw open would read as a fresh breach to
  // `maybeTriggerGateBreach` on the very next tick and re-fire the whole
  // escalation — a spurious `bossDoorBreached` after the station is already lost.
  w.mission.bossAggroTriggered = true
  w.mission.alertTick = w.tick
  w.mission.alertFocusId = focus.id
  w.mission.alertMark = groundAnchor(w.level, focus.pos.x, focus.pos.y)
  const hunters = w.entities.filter((e) => e.ai && !e.dead && !e.playerCtl).length
  w.events.push({ type: 'stationAlert', focusId: focus.id, doorsOpened, hunters })
}

/**
 * While the alert runs, the station re-broadcasts where the intruder is every
 * ALERT_BROADCAST_TICKS — the PA/sensor net calling out the contact. This is a
 * PERCEPTION input in the same family as `w.noises` and `w.fear`: it publishes a
 * point, and the ordinary utility scoring (the `manhunt` consideration) decides
 * who acts on it and whether anything better is on offer. It never forces a goal.
 *
 * The window is an ABSOLUTE-tick modulo off the latched `alertTick`, so it lands
 * on exactly the same ticks in a replay and survives a serialize/deserialize
 * mid-alert. A dead or departed focus stops the broadcast (the mark goes stale
 * and the hunt decays through the normal cold-trail paths).
 */
const broadcastAlert = (w: World): void => {
  const at = w.mission.alertTick
  if (at === undefined || w.mission.alertFocusId === undefined) return
  if ((w.tick - at) % ALERT_BROADCAST_TICKS !== 0) return
  const focus = w.byId.get(w.mission.alertFocusId)
  // Hunt whoever is actually still standing: a downed/dead focus hands the
  // manhunt to the nearest live player, so a co-op partner can't stroll out.
  const live = focus && !focus.dead && !isOutOfFight(focus) ? focus : nearestLivePlayer(w)
  if (!live) return
  w.mission.alertFocusId = live.id
  // An intruder upstairs is called out at the foot of the stairs: the hunt
  // (ground-storey crew, Phase 1) converges on the stairwell, never the gutter.
  w.mission.alertMark = groundAnchor(w.level, live.pos.x, live.pos.y)
}

/** The nearest-to-nothing live, standing player — the manhunt's fallback focus. */
const nearestLivePlayer = (w: World): Entity | undefined =>
  w.entities.find((e) => e.playerCtl && !e.dead && !isOutOfFight(e))

/**
 * Gateway-breach escalation, stage one of the salvage finale. The moment the
 * objective's gateway door is UNLOCKED by any means — picked, keycarded,
 * power-cut, or breached (all of which drop `door.locked` and/or set
 * `door.open`) — the station unseals: the alarm maxes and EVERY other door on
 * the floor pops open (locks, biolocks and overgrowth alike), releasing
 * whatever was behind them and opening every escape route at once. The
 * floor-wide manhunt waits for stage two: taking the prize (completeMission).
 * Latched once per floor via `mission.bossAggroTriggered` so re-toggling the
 * door never re-fires it. Deterministic: a pure read of door state + a fixed
 * state flip, no RNG or wall-clock.
 */
const maybeTriggerGateBreach = (w: World): void => {
  if (w.mission.bossAggroTriggered) return
  const id = w.mission.objectiveDoorId
  if (id === undefined) return
  const door = w.byId.get(id)
  if (!door?.door) return
  // Still sealed shut → not yet breached. Any unlock method leaves it either
  // unlocked (power-cut) or open (pick/keycard/breach/overgrown-clear).
  if (door.door.locked && !door.door.open) return
  w.mission.bossAggroTriggered = true
  w.alarm = 3
  const released = releaseAllDoors(w, id)
  w.events.push({ type: 'bossDoorBreached', entityId: id, x: door.pos.x, y: door.pos.y })
  w.events.push({ type: 'doorsReleased', count: released, x: door.pos.x, y: door.pos.y })
}

export const missionSystem = (w: World): void => {
  if (w.gameOver) return

  maybeTriggerGateBreach(w)
  // Re-broadcast the intruder's position on the alert's own tick cadence. Runs
  // BEFORE completion so the tick the alert latches is a broadcast tick by
  // construction ((tick - alertTick) % N === 0 at tick === alertTick).
  broadcastAlert(w)
  alarmSystem(w)

  if (!w.mission.complete) {
    if (w.mission.template === 'steal') {
      const holder = w.entities.find(
        (e) => e.playerCtl && (e.loadout?.inventory ?? []).some((s) => s.itemId === 'canister'),
      )
      if (holder) completeMission(w, holder)
    } else if (
      w.mission.template === 'assassinate' ||
      w.mission.template === 'infiltrate' ||
      w.mission.template === 'contain'
    ) {
      // All three complete when their target is gone — the boss/Mireclaw is
      // dead, or the Spore Node is destroyed (by ANY cause: shot, burned, blasted).
      const target = w.mission.targetEntityId !== undefined ? w.byId.get(w.mission.targetEntityId) : undefined
      if (!target || target.dead) {
        // Focus the manhunt on whoever is closest to the kill (the dead target
        // still carries its last position; without one, any live player).
        completeMission(w, target ? nearestPlayer(w, target.pos.x, target.pos.y) : nearestPlayer(w, 0, 0))
      } else if (w.mission.template === 'contain') maybeBloom(w, target)
    }
  }

  // Floor transition: any live player standing on the unlocked exit tile. A
  // lockdown seals it (#86).
  if (w.mission.exitUnlocked && !exitSealed(w)) {
    const exit = w.level.exit
    for (const e of w.entities) {
      if (!e.playerCtl || e.playerCtl.downed || e.dead) continue
      if (Math.floor(e.pos.x) === exit.x && Math.floor(e.pos.y) === exit.y) {
        nextFloor(w, e.playerCtl.playerId)
        // Dealt here, not in nextFloor, so a scenario's floor jump opens no hand.
        dealFloorDraft(w, w.floor - 1)
        return
      }
    }
  }

  // Run over: nobody is left standing AND nobody can still be saved. This is a
  // real game-over — the session stays connected (the transport is untouched),
  // and a host-driven `restart()` rebuilds the run in place, so "play again"
  // needs no reconnect or app restart. See NetHostSession.restart / the overlay.
  //
  // The lone downed player is the one exception: with no teammate to revive them
  // they bleed out to a SELF-revive (interaction.ts), so a solo down is not yet a
  // loss — only a solo *death* (the revive pool ran dry, marked dead by kill) is.
  // A co-op wipe (2+ players, all down/dead) has no possible rescuer → run over.
  //
  // Whoever is asleep on their feet cannot help and cannot fall, so the run does not wait
  // for them all evening: they have `WAKE_TICKS` to press something, and then the last one
  // awake counts as the last one.
  const players = w.entities.filter((e) => e.playerCtl)
  if (players.length === 0) return
  const lost = players.filter((e) => e.playerCtl!.downed || e.dead)
  if (!players.every((e) => lost.includes(e) || w.tick - (e.playerCtl!.asleep ?? w.tick) >= WAKE_TICKS)) return
  if (lost.length === 1 && !lost[0].dead) return
  w.gameOver = true
  w.events.push({ type: 'runOver', floor: w.floor })
}

/** `contain` soft-fail: if the Spore Node lives past its bloom tick, it BLOOMS —
 * a spore gout floods the core (harder to fight through), latched once. This is
 * never a loss: the objective is still to destroy the node, just now amid spores.
 *
 * It is a patient thing and lets the crew finish reading: each tick somebody alive
 * still holds a hand puts the deadline off by one, so the clock stands still and
 * everybody's screen, a friend's too, says the same. A hand closes by itself
 * (DRAFT_TICKS), so nobody can hold the clock for good. */
const maybeBloom = (w: World, node: Entity): void => {
  if (w.mission.bloomed || w.mission.bloomTick === undefined) return
  if (w.entities.some((e) => e.playerCtl?.draft && !e.dead)) w.mission.bloomTick++
  if (w.tick < w.mission.bloomTick) return
  w.mission.bloomed = true
  spawnSporeBurst(w, Math.floor(node.pos.x), Math.floor(node.pos.y))
  w.events.push({ type: 'bloom', x: node.pos.x, y: node.pos.y, entityId: node.id })
}

/**
 * Taking the prize is stage two of the salvage finale: the mission completes,
 * the exit unlocks — and the whole STATION goes to alert for the escape run
 * (`raiseStationAlert`: every door thrown open, alarm maxed, every non-allied
 * NPC hostile and hunting). `focus` is who they hunt: the canister holder, or
 * whoever stood closest to the kill. A floor with no live players (posthumous
 * completion) skips the alert — there is nobody to hunt, and an alert with no
 * focus would leave the manhunt broadcasting at a corpse. Latched by
 * `mission.complete`, so it fires exactly once. */
const completeMission = (w: World, focus?: Entity): void => {
  w.mission.complete = true
  w.mission.exitUnlocked = true
  // Completion is announced FIRST and the station's reaction second, so the
  // event stream reads chronologically (prize taken → alarms) and any consumer
  // that processes the batch in order ends on the alert — which is the thing the
  // player actually needs to act on (see ui/screens.ts).
  w.events.push({ type: 'missionComplete', description: w.mission.description })
  // A loud run's lockdown seal cycle starts over with the prize in hand.
  if (w.mission.lockdownTick !== undefined) w.mission.lockdownTick = w.tick
  if (focus) raiseStationAlert(w, focus)
}

/** How long a run with nobody else left in it waits for a phone that is asleep. */
export const WAKE_TICKS = 30 * 30

/** Every key item (the canister, each wing keycard) belongs to the floor it
 * was found on, so the exit takes them all. The held stack stays held. */
const leaveFloorKeys = (ld: Loadout): void => {
  const held = ld.inventory[ld.activeSlot]
  ld.inventory = ld.inventory.filter((s) => itemClass(s.itemId) !== 'key')
  ld.activeSlot = held ? ld.inventory.indexOf(held) : -1
}

/** Regenerate the world in place for the next floor, carrying players over. Whoever sat
 * out the last one is back, with nothing but the starting gun (out.ts).
 * `bySlot`: whose step into the exit it was, for the others to read. */
export const nextFloor = (w: World, bySlot?: number): void => {
  const crew = w.entities.filter((e) => e.playerCtl)
  const players = crew.filter((e) => !e.dead)
  w.floor++
  // A floor transition is worldgen: the next floor of any run, authored or
  // not, is generated from the run's seed.
  w.level = generateLevel(w.seed, w.floor)
  w.levelChecksumFromSeed = levelChecksum(w.level)
  w.entities = []
  w.byId.clear()
  w.rng = w.baseRng.fork(`sim:${w.floor}`)
  // Whoever is set aside goes along in the luggage, by the same rules.
  for (const p of [...players, ...(w.aside ?? [])]) {
    const at = playerSpawnPoint(w.level, p.playerCtl!.playerId)
    p.pos.x = at.x
    p.pos.y = at.y
    p.prevPos.x = p.pos.x
    p.prevPos.y = p.pos.y
    p.vel.x = 0
    p.vel.y = 0
    delete p.stairLock // a fresh floor has fresh stairs
    if (p.health) {
      p.health.hp = Math.max(p.health.hp, Math.floor(p.health.max / 2))
      // Fresh-floor landing gets the same spawn grace as a fresh run.
      p.health.iframes = SPAWN_GRACE_TICKS
    }
    if (p.playerCtl) {
      p.playerCtl.downed = undefined
      p.playerCtl.channel = undefined
      p.playerCtl.misdeedUntilTick = 0
      delete p.playerCtl.tether // whoever was on it is a floor behind
      if (p.loadout) leaveFloorKeys(p.loadout)
    }
    if (w.aside?.includes(p)) continue
    p.dead = false
    w.entities.push(p)
    w.byId.set(p.id, p)
  }
  letBackIn(w, crew.filter((e) => e.dead))
  w.alarm = 0
  w.powerCut = {} // a fresh floor is fully powered again
  delete w.calm // the first floor's alone
  w.director = undefined // the complex director re-plans per floor
  populateWorld(w)
  setupFloor(w)
  w.events.push({ type: 'floorChange', floor: w.floor, ...(bySlot !== undefined && { bySlot }) })
}
