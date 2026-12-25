import { WEAPONS } from './data/items'
import { NPCS } from './data/npcs'
import { makeEntity, type Entity, type ItemStack, type Loadout, type WeaponMod } from './entity'
import { bunkerLaneKeys, isFloorTile, isSolidTile, isWallTile, STOREY_SIZE, themeNamed, Tile, tileAt, type Building, type Corridor, type RoomType } from './levelgen/level'
import { groupProps, planRoom, PROP_PLACEMENT, ROOM_LAYOUT, type FreeTile, type Placement } from './levelgen/furnish'
import { assignRoomTypes, roomOwningTile } from './levelgen/roomTypes'
import type { Rect } from './levelgen/rooms'

// Re-exported from its levelgen home so existing consumers/tests keep working.
export { roomOwningTile }
import type { Rng } from './rng'
import { weightedModId } from './systems/draft'
import { populateGroups } from './systems/groups'
import { findPath } from './path'
import { spawnObject } from './systems/objects'
import { addEntity, type World } from './world'
import { vlen } from './simMath'
import { floodLinked, stairReservedKeys } from './stairs'

/** Roughly this fraction of interior rooms sprinkle a weapon-mod pickup, so mods
 * turn up during exploration (#53 draft aside) at about 1-in-3 rooms. Tunable. */
export const MOD_PICKUP_ROOM_CHANCE = 1 / 3

/** No causeway-life NPC (or causeway patrol waypoint) may be placed closer than this
 * to the player spawn. Sized past the LONGEST NPC sight range (8) so that with
 * `world.hostile` (every NPC engages players on sight) nobody can already see —
 * and beeline for — the spawn tile on tick 0. Before this guard, ~8% of seeds
 * beat an idle just-spawned player to death within 10 seconds (seed 7 among
 * them: a wrench civilian 2.2 tiles from spawn). Building interiors are exempt —
 * walls block sight, and the door is the player's choice to open. */
export const SPAWN_SAFE_RADIUS = 9

/** The landing floor's wider berth: nothing that roams or patrols starts, or
 * walks a beat, this close to the floor-1 spawn, so an idle player is not
 * found inside their first ten seconds whichever district they land in. */
export const LANDING_SAFE_RADIUS = 16

/** The spawn berth on floor `w.floor`. */
export const safeRadius = (w: World): number => (w.floor === 1 ? LANDING_SAFE_RADIUS : SPAWN_SAFE_RADIUS)

/** A weighted arsenal every populated NPC draws from, so a floor fields a fun
 * SPREAD of weapons rather than one archetype-locked stick. Common melee/pistol
 * dominate; heavy and elemental guns are the rarer spice (so freeze/fire/shock
 * turn up but don't blanket the floor). Drawn from a DEDICATED `npc-weapons` fork
 * (see populateWorld) so weapon rolls never perturb the loot/position stream —
 * same seed → same layout, whatever the arsenal does. */
const NPC_ARSENAL: [string, number][] = [
  ['siphonSpike', 5],
  ['pressureLance', 5],
  ['rivetDriver', 5],
  ['scatterFunnel', 2],
  ['coilRepeater', 2],
  ['cageRam', 1],
  ['frostCondenser', 1],
  ['phosphorHose', 1],
  ['sparkCoil', 1],
]
const ARSENAL_TOTAL = NPC_ARSENAL.reduce((s, [, wt]) => s + wt, 0)

/** Weighted pick from the arsenal — a fully deterministic function of `rng`. */
const rollWeapon = (rng: Rng): string => {
  let roll = rng.int(1, ARSENAL_TOTAL)
  for (const [id, wt] of NPC_ARSENAL) {
    roll -= wt
    if (roll <= 0) return id
  }
  return NPC_ARSENAL[0][0]
}

/** Weapon-mods an enemy can spawn WIELDING — the tactically-loud ones, so a
 * modded foe reads as a distinct threat that demands different play: punch
 * through your cover (pierce), blow up on impact (explosive), out-DPS you
 * (rapid), freeze/ignite you (frost/incendiary), or chase you round a corner
 * (homing). This is the "build matters" payoff — a modded enemy's shots fold its
 * mods into the projectile at the shared fire site exactly like a player's. */
const ENEMY_MODS: [string, number][] = [
  ['pierce', 4],
  ['explosive', 3],
  ['rapid', 3],
  ['frost', 2],
  ['incendiary', 2],
  ['homing', 1],
]
const ENEMY_MOD_TOTAL = ENEMY_MODS.reduce((s, [, wt]) => s + wt, 0)

const weightedEnemyMod = (rng: Rng): string => {
  let roll = rng.int(1, ENEMY_MOD_TOTAL)
  for (const [id, wt] of ENEMY_MODS) {
    roll -= wt
    if (roll <= 0) return id
  }
  return ENEMY_MODS[0][0]
}

/** Deterministically hand a fraction of the floor's ARMED, ranged enemies a
 * single weapon-mod, so a run fields the odd tactically-distinct foe (a pierce
 * shooter that ignores your cover, an explosive one you can't crowd). Only ranged
 * loadouts qualify — a mod has to fold into a PROJECTILE to be legible — and a
 * fists/melee enemy is skipped WITHOUT drawing, so the roll stream stays a pure
 * function of which enemies happen to carry guns. Floor-scaled (8%/gun on floor 1
 * up to a 40% cap) so early floors stay gentle and depth turns up the heat but
 * never blankets it. Runs as a POST-PASS over the spawned entities (id order) on
 * a DEDICATED `npc-mods` fork so it perturbs neither the layout/loot dice nor the
 * weapon-assignment stream — same seed+floor → the same enemies carry the same
 * mods, on every peer and every replay. */
const armModdedEnemies = (w: World): void => {
  const rng = w.rng.fork('npc-mods')
  const pMod = Math.min(0.4, 0.08 * w.floor)
  for (const e of w.entities) {
    if (e.kind !== 'npc' || !e.loadout || !e.combat) continue
    if (WEAPONS[e.combat.weapon]?.kind !== 'ranged') continue // a mod only reads folded into a bullet
    if (!rng.chance(pMod)) continue
    const stack = e.loadout.inventory[e.loadout.activeSlot]
    if (!stack) continue
    ;(stack.mods ??= []).push({ id: weightedEnemyMod(rng), stacks: 1 })
  }
}

/** Host-only: fill a freshly generated level with NPCs and loot. */
export const populateWorld = (w: World): void => {
  const rng = w.rng.fork('populate')
  // Weapon assignment rides its OWN stream so it can vary the arsenal without
  // shifting the loot/position dice — layout stays bit-identical per seed.
  const wrng = w.rng.fork('npc-weapons')
  for (let i = 0; i < w.level.buildings.length; i++) {
    populateBuilding(w, rng, wrng, w.level.buildings[i], i)
  }
  // Indoor complex floors have no causeways: the corridors get crew and
  // security beats instead (same `populate` stream position, own logic).
  if (w.level.complex) spawnCorridorLife(w, rng, wrng)
  else spawnCausewayLife(w, rng, wrng)
  sprinkleLoot(w, rng)
  scatterModPickups(w)
  // #78 follow-up: seed the resist-differentiated Sporefall roster into normal
  // encounters on its OWN rng fork, so the loot/position/weapon dice above stay
  // byte-identical per seed — only the entity list grows.
  spawnEncounters(w, w.rng.fork('encounters'))
  // The landing floor holds every district to one band of hostiles. Before
  // the mods and tactical passes below, so a body added here is armed and
  // drilled like any other.
  balanceLanding(w)
  // #78 payoff: once every enemy carries a real, moddable loadout, hand some of
  // the armed ones a weapon-mod so "build matters" cuts both ways — on its own
  // `npc-mods` fork, so it never disturbs the layout/loot/weapon streams above.
  armModdedEnemies(w)
  furnishInteriors(w)
  // Tactical-AI post-passes, each on its OWN fork so every stream above stays
  // byte-identical per seed (the existing populate tests are the proof):
  // a bunker defender turns barricader, then acolyte packs become squads
  // (in that order, so a squad never conscripts the barricader), and deep
  // floors seed dormant corner-ambushers into back rooms.
  assignBarricaders(w)
  assignSquads(w)
  spawnLurkers(w)
  // Indoor complex only: sleepers in the bunk rooms (the director's ambush
  // rooms). Own `sleepers` fork, appended last — city floors never draw it.
  if (w.level.complex) spawnComplexSleepers(w)
  // The group layer (floors 2+): hound packs, hive spires and the raid schedule.
  // Own `groups` fork, appended last — nothing above moves.
  populateGroups(w)
  // Storeys (Phase 1): stock each loft with its loot cache. Own fork, last.
  stockLofts(w)
  // The district's open squares: Still Row's barrel yards, the Culture Beds'
  // planter rows. Own fork, after everything, so nothing above moves.
  dressPlazas(w)
}

/** Stand each open square's district props on its heart (the paved ring stays
 * clear, so a square can never wall anything in). One prop per tile, no two
 * touching, never on the spawn or exit. Own `plazas` fork. */
const dressPlazas = (w: World): void => {
  const props = w.level.theme ? themeNamed(w.level.theme).plazaProps : []
  if (props.length === 0 || !w.level.plazas) return
  const rng = w.rng.fork('plazas')
  const spawnKey = Math.floor(w.level.spawn.y) * w.level.w + Math.floor(w.level.spawn.x)
  const exitKey = w.level.exit.y * w.level.w + w.level.exit.x
  for (const sq of w.level.plazas) {
    const taken = new Set<number>()
    const free = (x: number, y: number): boolean => {
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (taken.has((y + dy) * w.level.w + x + dx)) return false
      const key = y * w.level.w + x
      return key !== spawnKey && key !== exitKey && !isSolidTile(w.level, x, y)
    }
    for (const { prop, count } of props) {
      const n = rng.int(count[0], count[1])
      for (let i = 0; i < n; i++) {
        for (let attempt = 0; attempt < 8; attempt++) {
          const x = rng.int(sq.x + 2, sq.x + sq.w - 3)
          const y = rng.int(sq.y + 2, sq.y + sq.h - 3)
          if (!free(x, y)) continue
          taken.add(y * w.level.w + x)
          spawnObject(w, prop, x, y)
          break
        }
      }
    }
  }
}

/** Room types a lurker haunts — dark back-of-house corners, never the front. */
const LURKER_ROOMS: readonly RoomType[] = ['stockroom', 'guardpost', 'bathroom', 'storage', 'washroom', 'depot']

/** Seed dormant lurkers (the jump-scare ambusher, data/npcs.ts) sparingly into
 * preferred back rooms — deeper floors haunt more, floor 1 stays clean. Own
 * `lurkers` fork appended AFTER every other stream, so existing populate
 * output is byte-identical per seed; only the entity list grows. The bunker
 * BAND room (the patrol lane's room) is exempt so a parked body never sits on
 * a promised-open beat. */
const spawnLurkers = (w: World): void => {
  if (w.floor < 2) return
  const rng = w.rng.fork('lurkers')
  for (let bi = 0; bi < w.level.buildings.length; bi++) {
    const b = w.level.buildings[bi]
    const p = Math.min(0.5, 0.1 + 0.08 * w.floor)
    if (!rng.chance(p)) continue
    const types = b.roomTypes ?? assignRoomTypes(b)
    const rooms: number[] = []
    for (let ri = 0; ri < b.rooms.length; ri++) {
      if (b.role === 'bunker' && ri === 0) continue // never the guard band
      if (LURKER_ROOMS.includes(types[ri])) rooms.push(ri)
    }
    if (rooms.length === 0) continue // no dark corner here — sparse is fine
    const ri = rooms[rng.int(0, rooms.length - 1)]
    const spot = lurkerHideTile(w, b, ri)
    if (!spot) continue
    const lurker = spawnNpc(w, 'lurker', spot.x + 0.5, spot.y + 0.5)
    lurker.ai!.zone = { building: bi, role: b.role }
    // A woken lurker that loses its prey stays parked in its corner (guard),
    // keeping the ambush pocket armed instead of ambling into the open.
    lurker.ai!.guard = true
  }
}

/** The room's best hiding tile: wall-hugging, as far from every door as the
 * room allows, free of furniture and reserved tiles. Deterministic argmax in
 * row-major order (strictly-greater wins), or null for a bare/hostile room. */
const lurkerHideTile = (w: World, b: Building, ri: number): { x: number; y: number } | null => {
  const room = b.rooms[ri]
  const lw = w.level.w
  const spawnTx = Math.floor(w.level.spawn.x)
  const spawnTy = Math.floor(w.level.spawn.y)
  const exitTx = Math.floor(w.level.exit.x)
  const exitTy = Math.floor(w.level.exit.y)
  const taken = new Set<number>()
  for (const e of w.entities) {
    if (e.kind === 'interactable' && !e.dead) taken.add(Math.floor(e.pos.y) * lw + Math.floor(e.pos.x))
  }
  let best: { x: number; y: number } | null = null
  let bestScore = -Infinity
  for (let ty = room.y; ty < room.y + room.h; ty++) {
    for (let tx = room.x; tx < room.x + room.w; tx++) {
      if (!isFloorTile(w.level.tiles[ty * lw + tx])) continue
      if (roomOwningTile(b.rooms, tx, ty) !== ri) continue
      if (taken.has(ty * lw + tx)) continue
      if (stairReservedKeys(w.level).has(ty * lw + tx)) continue
      if (tx === spawnTx && ty === spawnTy) continue
      if (tx === exitTx && ty === exitTy) continue
      const walls = wallNeighbours(w, tx, ty)
      if (walls === 0) continue // it hides AGAINST something, never mid-floor
      let dmin = Infinity
      for (const d of b.doors) dmin = Math.min(dmin, vlen(d.x - tx, d.y - ty))
      const score = dmin + walls * 0.25 // far from doors first, cornered second
      if (score > bestScore) {
        bestScore = score
        best = { x: tx, y: ty }
      }
    }
  }
  return best
}

/** Chance a bunker fields a barricader among its defenders. */
const BARRICADER_CHANCE = 0.75

/** One defender per bunker (chance-gated) becomes a 'barricader' — it plugs
 * the garrison's doorway approaches with junk barricades, then guards. Runs
 * on a DEDICATED `barricaders` fork over already-spawned entities in id
 * order; no other stream moves. Patrol beats keep their brains. */
const assignBarricaders = (w: World): void => {
  const rng = w.rng.fork('barricaders')
  for (let bi = 0; bi < w.level.buildings.length; bi++) {
    const b = w.level.buildings[bi]
    if (b.role !== 'bunker') continue
    const pack = w.entities.filter(
      (e) =>
        e.kind === 'npc' &&
        (e.archetype === 'mutant' || e.archetype === 'acolyte') &&
        e.ai?.zone?.building === bi &&
        e.ai.behavior !== 'patrol',
    )
    if (pack.length === 0) continue
    if (!rng.chance(BARRICADER_CHANCE)) continue
    pack[pack.length - 1].ai!.behavior = 'barricader' // the last-spawned defender takes the job
  }
}

/** Squad size cap: lead + flank + rears. */
export const SQUAD_MAX = 4
/** Chance an eligible rootcult pack actually forms up (some stay a loose rabble). */
const SQUAD_CHANCE = 0.85

/** Link each warehouse/bunker's role-spawned rootcult pack (mutants/acolytes bound
 * to that building) into a `squad` (behaviors.ts): first member leads, second
 * flanks, the rest stack rear. Post-pass over spawned entities in id order on a
 * DEDICATED `squads` fork — no other stream moves. Patrol beats (the
 * promised-open-lane contract) and barricaders keep their brains. */
const assignSquads = (w: World): void => {
  const rng = w.rng.fork('squads')
  let nextSquad = 1
  for (let bi = 0; bi < w.level.buildings.length; bi++) {
    const b = w.level.buildings[bi]
    if (b.role !== 'warehouse' && b.role !== 'bunker' && b.role !== 'reactor' && b.role !== 'security') continue
    const pack = w.entities.filter(
      (e) =>
        e.kind === 'npc' &&
        (e.archetype === 'mutant' || e.archetype === 'acolyte') &&
        e.ai?.zone?.building === bi &&
        e.ai.behavior !== 'patrol' &&
        e.ai.behavior !== 'barricader',
    )
    if (pack.length < 2) continue
    if (!rng.chance(SQUAD_CHANCE)) continue
    const id = nextSquad++
    pack.slice(0, SQUAD_MAX).forEach((m, i) => {
      m.ai!.behavior = 'squad'
      m.ai!.squad = { id, role: i === 0 ? 'lead' : i === 1 ? 'flank' : 'rear' }
    })
  }
}

/** Which props a room type can hold, DERIVED from how that room type is laid
 * out (`ROOM_LAYOUT` in levelgen/furnish.ts — the recipes are the source of
 * truth now, so the palette can never drift out of sync with what is actually
 * placed). Kept exported because tests, the rooms-tour fixture generator and
 * mission code all ask "what belongs in a room of this type?".
 *
 * A room still reads as WHAT IT IS at a glance — a bedroom holds bunks, a
 * bathroom its toilet, a shop floor its shelves and till, an armory its weapon
 * lockers — but the ARRANGEMENT of those props is what stops it looking like
 * scattered junk, and that lives in ROOM_LAYOUT. Everything here is a soft,
 * destructible object — never a solid tile — so it can't wall off a room, block
 * reachability, or trap an occupant. */
const derivePalettes = (): Record<RoomType, readonly string[]> => {
  const out = {} as Record<RoomType, readonly string[]>
  for (const type of Object.keys(ROOM_LAYOUT) as RoomType[]) out[type] = groupProps(ROOM_LAYOUT[type])
  return out
}
export const ROOM_FURNISH: Record<RoomType, readonly string[]> = derivePalettes()

export { PROP_PLACEMENT }

/** Hard ceiling on furnishings per room, so a big open hall gets a believable
 * few — not two dozen crates packed shoulder to shoulder. */
export const FURNISH_MAX_PER_ROOM = 6

const ORTHO = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const

/** How many of a tile's 4 orthogonal neighbours are wall tiles — 0 means open
 * floor mid-room, 1 means against a wall, 2+ means tucked into a corner. */
const wallNeighbours = (w: World, tx: number, ty: number): number => {
  let count = 0
  for (const [dx, dy] of ORTHO) if (isWallTile(tileAt(w.level, tx + dx, ty + dy))) count++
  return count
}

/** Deterministically furnish every building interior with ROOM-TYPE-appropriate
 * props, ARRANGED the way a room of that type actually would be: the stockroom's
 * shelving ranked down one wall with the crates heaped in a corner, the office's
 * desks in a row each with its chair pulled up, the living room's seats drawn up
 * facing the screen, the bathroom's toilet tucked in a corner.
 *
 * The arrangement itself is `planRoom` (levelgen/furnish.ts); this pass decides
 * WHICH TILES are eligible and how many props a room may hold, then spawns what
 * the planner decided. Runs on a DEDICATED `furnish` fork so it neither perturbs
 * nor is perturbed by the loot/AI/mod streams — same seed+floor → the same
 * furniture on every peer.
 *
 * Placement leaves every doorway (and the tile just inside it), the player spawn
 * tile and the exit tile clear, never stacks two props on one tile, and caps
 * density at ~¼ of a room's free floor so rooms stay walkable — even degenerate
 * 2×2 vaults and closets. `populate.reachability.test.ts` proves the stronger
 * property the arrangement work put at risk: even treating every prop as if it
 * were solid, every doorway, room and objective stays reachable. */
const furnishInteriors = (w: World): void => {
  const rng = w.rng.fork('furnish')
  const lw = w.level.w
  const spawnTx = Math.floor(w.level.spawn.x)
  const spawnTy = Math.floor(w.level.spawn.y)
  const exitTx = Math.floor(w.level.exit.x)
  const exitTy = Math.floor(w.level.exit.y)
  // Keep EVERY doorway on the floor (and the tile immediately inside it) clear,
  // not just the doorways of the building being furnished. Buildings share walls
  // and hallway spines, so a room of building A can perfectly well contain the
  // tile just inside building B's door — and when this set was built per-building
  // that neighbour's doorway got plugged. Level-wide is the whole fix.
  const keepClear = new Set<number>()
  for (const b of w.level.buildings) {
    for (const d of b.doors) {
      keepClear.add(d.y * lw + d.x)
      for (const [dx, dy] of ORTHO) keepClear.add((d.y + dy) * lw + (d.x + dx))
    }
    // The bunker guard's beat circuits the band's inner ring (patrolBeat) as
    // straight legs — that lane is a promised-open contract, so furniture (a
    // soft body that shoves movers) never sits on it. Shared with the fortify
    // behavior so runtime barricades honor the same lane (bunkerLaneKeys).
    for (const k of bunkerLaneKeys(b, lw)) keepClear.add(k)
  }
  // The stair shafts' landings stay open deck (stairs.ts clearance).
  for (const k of stairReservedKeys(w.level)) keepClear.add(k)
  // Plan every room first, then commit the whole floor through the circulation
  // guard below — a placement is only safe in the context of every OTHER prop.
  const planned: Placement[] = []
  for (const building of w.level.buildings) {
    // generateLevel always fills roomTypes; the fallback covers hand-built
    // Buildings in tests/scenarios (assignRoomTypes is pure and rng-free).
    const types = building.roomTypes ?? assignRoomTypes(building)
    for (let ri = 0; ri < building.rooms.length; ri++) {
      const room = building.rooms[ri]
      // Collect the room's free interior floor tiles (never a wall, doorway,
      // door-adjacent, spawn or exit tile — and only tiles this room OWNS, so a
      // nested vault chamber isn't furnished twice as part of its outer hall).
      const free: FreeTile[] = []
      for (let ty = room.y; ty < room.y + room.h; ty++) {
        for (let tx = room.x; tx < room.x + room.w; tx++) {
          if (!isFloorTile(w.level.tiles[ty * lw + tx])) continue
          if (keepClear.has(ty * lw + tx)) continue
          if (tx === spawnTx && ty === spawnTy) continue
          if (tx === exitTx && ty === exitTy) continue
          if (roomOwningTile(building.rooms, tx, ty) !== ri) continue
          free.push({ x: tx, y: ty, walls: wallNeighbours(w, tx, ty) })
        }
      }
      // A closet with fewer than two free tiles stays bare — nowhere to stand
      // otherwise. Everything roomier gets at least one furnishing.
      if (free.length < 2) continue
      const n = Math.min(FURNISH_MAX_PER_ROOM, Math.max(1, Math.floor(free.length / 4)))
      // Plan the whole room as related GROUPS (levelgen/furnish.ts).
      const plan = planRoom(free, lw, (x, y) => isWallTile(tileAt(w.level, x, y)), ROOM_LAYOUT[types[ri]], n, rng)
      for (const p of plan) planned.push(p)
    }
  }
  commitFurniture(w, planned)
}

/**
 * Commit planned furniture, refusing any single piece that would cut the floor.
 *
 * Arranging props into ranks and clumps is exactly what makes a layout pass
 * capable of building a WALL out of furniture: a rank across a narrow room, a
 * heap of crates grown over a three-wide passage. Props are soft bodies (a
 * player shoves through one), so this was never fatal — but "you can barge
 * through it" is a poor answer to "that room looks sealed", and the hazard is
 * not new: the old scattered placement violated the same property on seed 1,
 * floor 1 (see populate.reachability.test.ts, which fails on both).
 *
 * So each piece is admitted only if, treating every already-admitted prop as
 * SOLID, it leaves every still-reachable tile reachable — and can itself be
 * walked up to. Pieces are considered in plan order, so a room's first
 * (signature) piece is judged against an almost-empty floor and effectively
 * always lands; only the marginal piece that would seal something is dropped.
 * Deterministic: it draws no rng at all, so same seed → same admissions.
 *
 * COST. The obvious implementation — re-flood the whole floor per piece — is
 * correct and made level generation ~64× slower (1.2ms → 74ms per floor), which
 * a phone pays at every floor transition. Almost every piece is decided instead
 * by a LOCAL cut-vertex test on the eight tiles around it: if all of its open
 * orthogonal neighbours sit in one connected arc of that ring, they can still
 * reach each other around the piece, so removing the tile cannot disconnect
 * anything and no flood is needed. Only the genuinely ambiguous piece (its
 * neighbours split into separate arcs — a doorway, a corridor pinch) pays for a
 * flood. Same admissions, a fraction of the work.
 */
const commitFurniture = (w: World, planned: readonly Placement[]): void => {
  const lw = w.level.w
  const lh = w.level.h
  const blocked = new Set<number>()
  const startX = Math.floor(w.level.spawn.x)
  const startY = Math.floor(w.level.spawn.y)
  /** Tiles reachable from the player spawn, treating `blocked` as solid. */
  // Stairs count as a way through (stairs.ts floodLinked): a loft reached
  // only by its stair is reachable, so furniture never seals one off.
  const reachable = (): Set<number> => {
    const seen = new Set<number>()
    const mask = floodLinked(w.level, startY * lw + startX, (k) => blocked.has(k))
    for (let k = 0; k < mask.length; k++) if (mask[k]) seen.add(k)
    return seen
  }
  const walkable = (tx: number, ty: number): boolean =>
    tx >= 0 && ty >= 0 && tx < lw && ty < lh && !isSolidTile(w.level, tx, ty) && !blocked.has(ty * lw + tx)
  /** Can a player stand next to the prop on `key` and act on it? */
  const approachable = (key: number, reach: ReadonlySet<number>): boolean => {
    const tx = key % lw
    const ty = (key - tx) / lw
    return ORTHO.some(([dx, dy]) => reach.has((ty + dy) * lw + (tx + dx)))
  }
  // The 8 ring offsets in CYCLIC order, so consecutive entries are themselves
  // orthogonally adjacent — which is what lets a walk of the ring decide
  // 4-connected reachability around the middle tile. Even indices are the
  // orthogonal neighbours (N, E, S, W).
  const RING = [
    [0, -1], [1, -1], [1, 0], [1, 1],
    [0, 1], [-1, 1], [-1, 0], [-1, -1],
  ] as const
  /** True when removing (tx,ty) provably cannot disconnect anything: all of its
   * open orthogonal neighbours lie in ONE connected arc of the surrounding ring,
   * so each can still reach the others by stepping around this tile. Conservative
   * — `false` only means "not provable locally", and the caller then floods. */
  const locallySafe = (tx: number, ty: number): boolean => {
    const open: boolean[] = []
    for (const [dx, dy] of RING) open.push(walkable(tx + dx, ty + dy))
    const orth = [0, 2, 4, 6].filter((i) => open[i])
    if (orth.length <= 1) return true // a leaf: nothing behind it to cut off
    if (open.every((o) => o)) return true // wide open floor
    // Label each open ring cell with the id of its cyclic arc.
    const arc: number[] = new Array<number>(8).fill(-1)
    let next = 0
    for (let i = 0; i < 8; i++) {
      if (!open[i] || arc[i] !== -1) continue
      const id = next++
      for (let k = 0; k < 8 && open[(i + k) % 8]; k++) arc[(i + k) % 8] = id
    }
    // Join the arcs that wrap across index 0.
    if (open[0] && open[7] && arc[0] !== arc[7]) {
      const from = arc[7]
      for (let i = 0; i < 8; i++) if (arc[i] === from) arc[i] = arc[0]
    }
    return orth.every((i) => arc[i] === arc[orth[0]])
  }
  let reach = reachable()
  for (const p of planned) {
    const key = p.y * lw + p.x
    // A tile the floor plan never connected to spawn in the first place is
    // levelgen's business (a sealed vault chamber); furnishing it changes nothing.
    if (!reach.has(key)) {
      spawnPlanned(w, p)
      continue
    }
    blocked.add(key)
    // `after` is the reachable set once this tile is taken. When the local test
    // proves nothing can be cut off, that is exactly `reach` minus this tile —
    // no flood required.
    let after: Set<number>
    if (locallySafe(p.x, p.y)) {
      after = reach
      after.delete(key)
    } else {
      after = reachable()
      if (after.size !== reach.size - 1) {
        blocked.delete(key) // this piece would seal something off — leave it bare
        continue
      }
    }
    // It must be possible to walk up to the piece (to smash, loot or use it) —
    // and it must not fence in a piece already standing beside it, because a
    // later prop can steal the ONLY reachable neighbour an earlier one had.
    let safe = approachable(key, after)
    if (safe) {
      for (const [dx, dy] of ORTHO) {
        const nk = (p.y + dy) * lw + (p.x + dx)
        if (blocked.has(nk) && nk !== key && !approachable(nk, after)) {
          safe = false
          break
        }
      }
    }
    if (!safe) {
      blocked.delete(key)
      if (after === reach) reach.add(key) // undo the in-place delete above
      continue
    }
    reach = after
    spawnPlanned(w, p)
  }
}

const spawnPlanned = (w: World, p: Placement): void => {
  const e = spawnObject(w, p.prop, p.x, p.y)
  e.facing = p.facing
  // A backed prop is drawn nudged into its wall (see render/sprites.ts), so a
  // rank of shelving kisses the wall instead of floating a half-tile off it.
  if (p.mounted) e.mount = 'wall'
}

/** #78 — inject the Sporefall threat roster (brute/cinder/sporeling/robot) into
 * normal floors so the anti-dominance matchups (burn the brute, shoot the
 * cinder, fire/bullets the swarm, fire the robot) actually come up in play.
 * Weighted by floor + theme, deterministic on its isolated `encounters` fork; no
 * weapon roll (creatures keep their signature weapon), so the npc-weapons stream
 * is untouched too. */
const spawnEncounters = (w: World, erng: Rng): void => {
  // A district's own threats wait for floor 2: floor 1 is the landing and
  // stays gentle whichever district it is.
  const district = w.level.theme && w.floor >= 2 ? themeNamed(w.level.theme).encounters : {}
  const floor = w.floor
  for (const b of w.level.buildings) {
    // A complex floor is ~3x as many (single-room) modules as a city floor has
    // buildings, so only a share of modules roll encounters at all — keeps the
    // floor's threat budget in the same band as the city's.
    if (w.level.complex && !erng.chance(COMPLEX_ENCOUNTER_SHARE)) continue
    // Spore-vermin: a swarm that thickens with depth (and where blooms grow).
    let sporelings = 0
    if (erng.chance(floor >= 2 ? 0.45 : 0.2)) sporelings += erng.int(1, 1 + Math.min(3, floor))
    // Cinders: ash-dwellers, thick in Still Row's cold stills (a fireproof
    // answer to a flame build).
    let cinders = 0
    if (district.cinders !== undefined && erng.chance(district.cinders)) cinders += erng.int(1, 2)
    else if (erng.chance(0.12)) cinders += 1
    // Brutes: armoured spikes on deeper floors — bring fire, not bullets.
    let brutes = 0
    if (floor >= 3 && erng.chance(0.35)) brutes += 1
    else if (floor >= 2 && erng.chance(0.12)) brutes += 1
    // Derelict Units: still on shift in Still Row, and deep — armour +
    // bio-inert, servos cook to fire.
    let robots = 0
    if ((district.robotsOnShift || floor >= 4) && erng.chance(0.3)) robots += 1
    // Stalkers (#67): a scavenger that culls the wounded — a lone opportunist,
    // deeper floors, low count (a pack of them would just avoid each other).
    let stalkers = 0
    if (floor >= 2 && erng.chance(0.25)) stalkers += 1
    // Spore pods (#68): a dormant nest — a stealth set-piece to tiptoe past or trip.
    let pods = 0
    if (floor >= 2 && erng.chance(0.3)) pods += erng.int(2, 4)
    // The Culture Beds' own: brood sacs in the furrows, mites in the moss.
    // Drawn only there, so every other district's dice stay put.
    if (district.broodSacs !== undefined && erng.chance(district.broodSacs)) pods += erng.int(2, 3)
    if (district.sporeMites !== undefined && erng.chance(district.sporeMites)) sporelings += erng.int(1, 2)
    // The Concourse's scavengers and the Moorings' drowned, likewise only there.
    if (district.stalkers !== undefined && erng.chance(district.stalkers)) stalkers += 1
    let drowners = 0
    if (district.drowners !== undefined && erng.chance(district.drowners)) drowners += erng.int(1, 2)
    for (const [arch, n] of [
      ['sporeling', sporelings],
      ['cinder', cinders],
      ['brute', brutes],
      ['robot', robots],
      ['stalker', stalkers],
      ['pod', pods],
      ['drowner', drowners],
    ] as const) {
      for (let i = 0; i < n; i++) {
        const spot = randomFloorInBuilding(w, erng, b, true)
        if (spot) spawnNpc(w, arch, spot.x, spot.y)
      }
    }
  }
}

/** How many always-hostile bodies a district's landing floor fields: the
 * band main's downtown landing averaged (9.5 a floor). Every district lands
 * inside it, so floor 1 is equally gentle wherever the run starts. */
export const LANDING_HOSTILES: readonly [number, number] = [7, 12]

const isHostile = (e: Entity): boolean => e.kind === 'npc' && !e.dead && NPCS[e.archetype]?.hostility === 'always'

/** Hold a district's landing floor to LANDING_HOSTILES: past the band, the
 * hostiles nearest the spawn go first; short of it, Bog Mutants move into the
 * district's buildings, outside the berth. An authored level with no district
 * keeps the population its author gave it. Own `landing` fork. */
const balanceLanding = (w: World): void => {
  if (w.floor !== 1 || !w.level.theme) return
  const rng = w.rng.fork('landing')
  const target = rng.int(LANDING_HOSTILES[0], LANDING_HOSTILES[1])
  const hostiles = w.entities.filter(isHostile)
  if (hostiles.length > target) {
    const nearFirst = [...hostiles].sort(
      (a, b) => vlen(a.pos.x - w.level.spawn.x, a.pos.y - w.level.spawn.y) - vlen(b.pos.x - w.level.spawn.x, b.pos.y - w.level.spawn.y) || a.id - b.id,
    )
    const gone = new Set(nearFirst.slice(0, hostiles.length - target).map((e) => e.id))
    w.entities = w.entities.filter((e) => !gone.has(e.id))
    for (const id of gone) w.byId.delete(id)
    return
  }
  const homes = w.level.buildings.map((b, i) => ({ b, i })).filter(({ b }) => b.role !== 'bunker')
  for (let n = hostiles.length, tries = 0; n < target && homes.length > 0 && tries < 40; tries++) {
    const { b, i } = homes[rng.int(0, homes.length - 1)]
    const spot = randomFloorInBuilding(w, rng, b, true)
    if (!spot) continue
    const npc = spawnNpc(w, 'mutant', spot.x, spot.y, rng)
    if (npc.ai) npc.ai.zone = { building: i, role: b.role }
    n++
  }
}

/** Share of complex modules that roll the Sporefall encounter table. */
export const COMPLEX_ENCOUNTER_SHARE = 0.25

const ROLE_SPAWNS: Record<Building['role'], { archetype: string; count: [number, number] }[]> = {
  shop: [
    { archetype: 'shopkeeper', count: [1, 1] },
    { archetype: 'civilian', count: [0, 1] },
  ],
  apartment: [{ archetype: 'civilian', count: [1, 3] }],
  office: [
    { archetype: 'civilian', count: [1, 2] },
    { archetype: 'warden', count: [0, 1] },
  ],
  warehouse: [{ archetype: 'mutant', count: [2, 3] }],
  clinic: [{ archetype: 'civilian', count: [1, 2] }],
  // Bunkers (themed floors >= 2 only) are garrisons: always guarded.
  bunker: [
    { archetype: 'mutant', count: [1, 2] },
    { archetype: 'acolyte', count: [1, 2] },
  ],
  // Indoor complex modules (floors 3+). The essence-echoes of the crew still
  // keep to the rooms they lived and worked in. Bunk-room sleepers and vent
  // swarms are layered on separately (spawnComplexSleepers, complexDirector).
  // A complex has ~3x as many (single-room) modules as a city floor has
  // buildings, so each module is lightly crewed: the floor total stays near a
  // city floor's, and the director's swarms/ambushes supply the pressure.
  mess: [
    { archetype: 'civilian', count: [0, 2] },
    { archetype: 'mutant', count: [0, 1] },
  ],
  galley: [{ archetype: 'mutant', count: [0, 1] }],
  quarters: [{ archetype: 'civilian', count: [0, 1] }],
  washroom: [],
  lab: [
    { archetype: 'scientist', count: [0, 1] },
    { archetype: 'robot', count: [0, 1] },
  ],
  medbay: [{ archetype: 'scientist', count: [0, 1] }],
  reactor: [
    { archetype: 'robot', count: [0, 1] },
    { archetype: 'mutant', count: [0, 1] },
  ],
  depot: [{ archetype: 'mutant', count: [0, 1] }],
  security: [
    { archetype: 'warden', count: [1, 1] },
    { archetype: 'acolyte', count: [0, 1] },
  ],
}

/** Heavies the landing floor never fields, whatever its buildings are for: a
 * Still Row still house or a Culture Beds lab on floor 1 is crewed, not armoured. */
const HEAVIES: ReadonlySet<string> = new Set(['robot', 'brute'])

const populateBuilding = (w: World, rng: Rng, wrng: Rng, building: Building, buildingIdx: number): void => {
  const specs = ROLE_SPAWNS[building.role].filter((s) => w.floor >= 2 || !HEAVIES.has(s.archetype))
  // Difficulty ramp: deeper floors bring the rootcult
  if (w.floor >= 2 && building.role === 'warehouse') specs.push({ archetype: 'acolyte', count: [1, 2] })
  if (w.floor >= 3 && building.role === 'office') specs.push({ archetype: 'acolyte', count: [0, 1] })
  if (w.floor >= 2 && building.role === 'shop') specs.push({ archetype: 'lockkeeper', count: [1, 1] })
  for (const spec of specs) {
    const n = rng.int(spec.count[0], spec.count[1])
    for (let i = 0; i < n; i++) {
      const spot = randomFloorInBuilding(w, rng, building, true)
      if (!spot) continue
      // The new-archetype patrol beats (bunker band, courtyard pit) are FIXED
      // rectangles of provably-open tiles — patrol steering is straight-line
      // (no pathfinder), so the patroller spawns ON its first waypoint and
      // every leg runs along an unobstructed row/col. No rng drawn for either
      // (the position dice above are still rolled), so streams stay put.
      // On the landing a beat that passes within the spawn-safe radius is
      // walked by no one: its first guard keeps to the building instead.
      const planned = patrolBeat(building, spec === specs[0] && i === 0)
      const beat = planned && w.floor === 1 && !beatClearsBerth(w, planned) ? undefined : planned
      const pos = beat ? beat[0] : spot
      const npc = spawnNpc(w, spec.archetype, pos.x, pos.y, wrng)
      // #77 — bind the NPC to the module it lives/works/guards in, so its brain
      // can derive territorial goals (hold its room, garrison/defend the wing).
      if (npc.ai) npc.ai.zone = { building: buildingIdx, role: building.role }
      if (beat) assignPatrol(npc, beat)
      // One mutant per warehouse walks rounds through the stock instead of
      // loitering — an interior patrol the players can time and slip past.
      // (Unless a set-piece beat already claimed this NPC: a warehouse-role
      // COMPOUND's first mutant walks the pit, not the stock.)
      if (!beat && building.role === 'warehouse' && spec.archetype === 'mutant' && i === 0) {
        const wbeat = [{ x: spot.x, y: spot.y }]
        for (let j = 0; j < 2; j++) {
          const p = randomFloorInBuilding(w, rng, building)
          if (p) wbeat.push(p)
        }
        if (w.floor !== 1 || beatClearsBerth(w, wbeat)) assignPatrol(npc, wbeat)
      }
    }
  }
  if (building.role === 'shop') stockShop(w, rng, building)
}

/** Does a patrol leg from `a` to `b` stay outside the floor's spawn berth?
 * Both the straight line and the route a walker actually takes (the AI paths
 * round buildings along the causeways) must clear it. */
const legClearsBerth = (w: World, a: { x: number; y: number }, b: { x: number; y: number }): boolean => {
  const r = safeRadius(w)
  if (distToSegment(w.level.spawn, a, b) < r) return false
  // The whole route, not the pathfinder's capped per-think budget: a walker
  // short of a full route presses toward the goal along the same causeways.
  const route = findPath(w.level, a.x, a.y, b.x, b.y, { maxNodes: w.level.w * w.level.h }) ?? []
  return route.every((n) => vlen(n.x - w.level.spawn.x, n.y - w.level.spawn.y) >= r)
}

/** Does every leg of the looping beat `beat`, the closing one included, stay
 * outside the floor's spawn berth? */
const beatClearsBerth = (w: World, beat: readonly { x: number; y: number }[]): boolean =>
  beat.every((a, i) => legClearsBerth(w, a, beat[(i + 1) % beat.length]))

/** A rectangular circuit of tile-centre waypoints along `r`'s inner ring. */
const ringBeat = (r: Rect): { x: number; y: number }[] => [
  { x: r.x + 0.5, y: r.y + 0.5 },
  { x: r.x + r.w - 0.5, y: r.y + 0.5 },
  { x: r.x + r.w - 0.5, y: r.y + r.h - 0.5 },
  { x: r.x + 0.5, y: r.y + r.h - 0.5 },
]

/** The set-piece patrol circuit for this building's FIRST spawned NPC, if any.
 * Bunker: the guard band's inner ring (one tile in from the band edge — clear
 * of the airlock's flanking walls and the chamber ring, so every straight leg
 * is open). Courtyard compound: the pit's edge. Both are levelgen-guaranteed
 * open rectangles, safe for the pathless straight-line patrol steering. */
const patrolBeat = (building: Building, isFirst: boolean): { x: number; y: number }[] | null => {
  if (!isFirst) return null
  if (building.role === 'bunker') {
    const band = building.rooms[0]
    return ringBeat({ x: band.x + 1, y: band.y + 1, w: band.w - 2, h: band.h - 2 })
  }
  if (building.courtyard) return ringBeat(building.courtyard)
  return null
}

// WEAPONS ARE NOT LOOT. The player carries ONE permanent weapon and cannot pick
// another up, so a gun on the floor would be a dead sparkle. The wrench/knife that
// used to open the basic table are simply GONE from it; the depth gate is
// otherwise untouched, so floor 1 stays basic and the element throwables still
// fold in as you descend, bringing the frost/fire/shock/sleep/poison systems
// online. Offence on floor 1 now comes from the shop (which stocks throwables on
// every floor, see stockShop) and from the scattered weapon-MODS, which are the
// real progression now that the weapon itself is fixed.
// The healing items (bandage/medkit) were culled along with the element
// throwables, so the basic table is cash alone — floor 1 pays you, it does not
// patch you up. Healing is passive regen + the `lifesteal` mod now.
const BASIC_LOOT = ['cash']
// Was molotov/freezeGrenade/chloroform/banana/gasGrenade + grenade. The five
// element throwables were culled; the grenade is the survivor, so the depth
// gate below still means "something to throw appears from floor 2" — there is
// just one of them instead of six.
const ELEMENT_THROWABLES = ['grenade']

/** The floor's random-loot table: basics everywhere, the element throwables from
 * floor 2, weighted up again from floor 3 on. */
const lootTable = (floor: number): string[] => {
  const table = [...BASIC_LOOT]
  if (floor >= 2) table.push(...ELEMENT_THROWABLES)
  if (floor >= 3) table.push(...ELEMENT_THROWABLES)
  return table
}

/** What a shop can carry — the reliable place to gear up on any floor, so a
 * throwable is always within reach even on floor 1 (the random table gates them
 * behind floor 2). Weapons left this list when the player's weapon became
 * permanent; healing left it with the item cull. Grenades are the whole trade
 * now, so this is a one-entry list ON PURPOSE — it is still a table, and a new
 * throwable joins the shop by being added here. */
const SHOP_STOCK = [
  'grenade',
]

/** Every item id the level generator can lay on the floor as a `pickup.<id>`:
 * the deepest loot table plus everything a shop can stock. This is now the WHOLE
 * set — corpses no longer drop weapons, so nothing is added at runtime.
 *
 * Exported for `itemArtResolution.test.ts`, which asserts every one of these has
 * real art. `banana` sat in this list for its whole life with no `ITEM_ALIAS`
 * entry and silently rendered as a medkit; banana has since been culled, but the
 * test outlives it — the guard is about the FALLBACK (an unaliased pickup lands
 * on `item.default`, which is the medkit file), not about that one item, so the
 * next id added here still cannot repeat it. Derived from the tables rather than
 * restated, so a new loot entry is covered automatically. */
export const LOOT_ITEM_IDS: readonly string[] = [...new Set([...lootTable(Number.MAX_SAFE_INTEGER), ...SHOP_STOCK])]

const dropPickup = (w: World, itemId: string, x: number, y: number, qty: number): void => {
  const e = makeEntity('pickup', `pickup.${itemId}`, x, y, 0.3)
  e.pickup = { itemId, qty }
  addEntity(w, e)
}

/** Lay out a shop's wares: a handful of element throwables on the floor for the
 * taking, so every run has somewhere to buy into the element systems. */
const stockShop = (w: World, rng: Rng, building: Building): void => {
  const n = rng.int(2, 4)
  for (let i = 0; i < n; i++) {
    const spot = randomFloorInBuilding(w, rng, building)
    if (spot) dropPickup(w, rng.pick(SHOP_STOCK), spot.x, spot.y, 1)
  }
}

const spawnCausewayLife = (w: World, rng: Rng, wrng: Rng): void => {
  const wanderers = rng.int(4, 7)
  for (let i = 0; i < wanderers; i++) {
    const spot = randomCausewaySpot(w, rng, Tile.Boardwalk) ?? randomCausewaySpot(w, rng, Tile.Causeway)
    if (spot) spawnNpc(w, 'civilian', spot.x, spot.y, wrng)
  }
  // Scavengers: a couple of civ-faction gleaners drawn to loose loot, so the
  // causeway competes with the players for unclaimed pickups.
  const scavengers = rng.int(1, 2)
  for (let i = 0; i < scavengers; i++) {
    const spot = randomCausewaySpot(w, rng, Tile.Boardwalk) ?? randomCausewaySpot(w, rng, Tile.Causeway)
    if (spot) spawnNpc(w, 'civilian', spot.x, spot.y, wrng).ai!.behavior = 'scavenger'
  }
  const wardenPairs = 1 + Math.floor(w.floor / 3)
  for (let i = 0; i < wardenPairs; i++) {
    const spot = randomCausewaySpot(w, rng, Tile.Causeway)
    if (spot) {
      const a = spawnNpc(w, 'warden', spot.x, spot.y, wrng)
      const b = spawnNpc(w, 'warden', spot.x + 0.8, spot.y, wrng)
      // The pair walks a shared causeway beat instead of loitering at one corner.
      // Waypoints respect the spawn-safe radius too, so a beat never marches
      // the pair straight through the player's landing zone.
      // A leg is kept only if its whole line stays outside the berth: the
      // waypoints alone do not, since a leg can cut right past the spawn.
      const beat = [{ x: spot.x, y: spot.y }]
      for (let j = 0; j < 2; j++) {
        const p = randomCausewaySpot(w, rng, Tile.Causeway)
        if (p && legClearsBerth(w, beat[beat.length - 1], p)) beat.push(p)
      }
      // The beat loops, so every leg, the way back included, must clear too
      // (a route there and the route back can take different causeways).
      while (beat.length > 1 && !beatClearsBerth(w, beat)) beat.pop()
      assignPatrol(a, beat)
      assignPatrol(b, beat)
    }
  }
}

/** Crew wanderers per complex floor (on corridor deck, outside the spawn-safe radius). */
const CORRIDOR_WANDERERS: [number, number] = [2, 4]

/** Corridor centreline as a two-point beat, inset one tile from each end. Every
 * tile along it is carved corridor (walkable; no furniture is ever placed in a
 * corridor), so the straight-line patrol steering can never snag. */
export const corridorBeat = (c: Corridor): { x: number; y: number }[] => {
  if (c.axis === 'h') {
    const y = c.rect.y + Math.floor(c.rect.h / 2) + 0.5
    return [
      { x: c.rect.x + 1.5, y },
      { x: c.rect.x + c.rect.w - 1.5, y },
    ]
  }
  const x = c.rect.x + Math.floor(c.rect.w / 2) + 0.5
  return [
    { x, y: c.rect.y + 1.5 },
    { x, y: c.rect.y + c.rect.h - 1.5 },
  ]
}

/** Distance from point p to segment ab. */
const distToSegment = (p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): number => {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len2 = dx * dx + dy * dy
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2))
  return vlen(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

/** Indoor-complex replacement for causeway life: a few crew echoes drifting the
 * corridors, and station-security pairs walking corridor beats. A beat is only
 * eligible when its WHOLE centreline stays outside the spawn-safe radius, so a
 * patrol never marches through the landing zone. */
const spawnCorridorLife = (w: World, rng: Rng, wrng: Rng): void => {
  const wanderers = rng.int(CORRIDOR_WANDERERS[0], CORRIDOR_WANDERERS[1])
  for (let i = 0; i < wanderers; i++) {
    const spot = randomCausewaySpot(w, rng, Tile.Hall)
    if (spot) spawnNpc(w, 'civilian', spot.x, spot.y, wrng)
  }
  const beats = (w.level.complex?.corridors ?? [])
    .map(corridorBeat)
    .filter(([a, b]) => vlen(b.x - a.x, b.y - a.y) >= 10 && distToSegment(w.level.spawn, a, b) >= SPAWN_SAFE_RADIUS)
  const pairs = Math.min(beats.length, 1 + Math.floor(w.floor / 3))
  for (let i = 0; i < pairs; i++) {
    const beat = beats.splice(rng.int(0, beats.length - 1), 1)[0]
    const along = beat[0].x === beat[1].x ? { x: 0, y: 0.8 } : { x: 0.8, y: 0 }
    const a = spawnNpc(w, 'warden', beat[0].x, beat[0].y, wrng)
    const b = spawnNpc(w, 'warden', beat[0].x + along.x, beat[0].y + along.y, wrng)
    assignPatrol(a, beat)
    assignPatrol(b, beat)
  }
}

/** Most bunk rooms that may hold sleepers on a floor — a complex has a LOT of
 * bunk rooms, so without a cap the dormant crew alone outnumbered a city
 * floor's whole garrison. 2 on floor 3, one more every other floor, max 4. */
export const maxSleeperRooms = (floor: number): number => Math.min(4, 1 + Math.floor(floor / 2))

/** Chance a complex bunk room holds sleepers, by floor (capped). */
export const sleeperChance = (floor: number): number => Math.min(0.6, 0.2 + 0.06 * floor)

/** Seed DORMANT sleepers into complex bunk rooms: 2-3 crew echoes lying among
 * the bunks, woken by a hit or a loud noise — or all at once by the complex
 * director's room ambush when a player walks in (systems/complexDirector.ts).
 * Own `sleepers` fork; stands only on free deck tiles (no prop, not a doorway). */
const spawnComplexSleepers = (w: World): void => {
  const rng = w.rng.fork('sleepers')
  const lw = w.level.w
  const taken = new Set<number>()
  for (const e of w.entities) if (!e.dead) taken.add(Math.floor(e.pos.y) * lw + Math.floor(e.pos.x))
  let rooms = 0
  for (let bi = 0; bi < w.level.buildings.length; bi++) {
    const b = w.level.buildings[bi]
    if (b.role !== 'quarters') continue
    if (rooms >= maxSleeperRooms(w.floor)) break
    if (!rng.chance(sleeperChance(w.floor))) continue
    rooms++
    const room = b.rooms[0]
    const doorNear = (tx: number, ty: number): boolean => b.doors.some((d) => Math.abs(d.x - tx) + Math.abs(d.y - ty) <= 1)
    const free: { x: number; y: number }[] = []
    for (let ty = room.y; ty < room.y + room.h; ty++) {
      for (let tx = room.x; tx < room.x + room.w; tx++) {
        if (!isFloorTile(w.level.tiles[ty * lw + tx]) || taken.has(ty * lw + tx) || doorNear(tx, ty)) continue
        if (stairReservedKeys(w.level).has(ty * lw + tx)) continue
        free.push({ x: tx, y: ty })
      }
    }
    const n = Math.min(free.length, rng.int(2, 3))
    for (let i = 0; i < n; i++) {
      const t = free.splice(rng.int(0, free.length - 1), 1)[0]
      taken.add(t.y * lw + t.x)
      const npc = spawnNpc(w, 'mutant', t.x + 0.5, t.y + 0.5)
      npc.ai!.zone = { building: bi, role: b.role }
      npc.ai!.dormant = true
      npc.ai!.wakeOn = ['damage', 'noise']
      npc.ai!.guard = true
    }
  }
}

const sprinkleLoot = (w: World, rng: Rng): void => {
  const table = lootTable(w.floor)
  const n = rng.int(6, 10)
  for (let i = 0; i < n; i++) {
    const building = rng.pick(w.level.buildings)
    const spot = building ? randomFloorInBuilding(w, rng, building) : null
    if (!spot) continue
    const itemId = rng.pick(table)
    dropPickup(w, itemId, spot.x, spot.y, itemId === 'cash' ? rng.int(10, 40) : 1)
  }
}

/** A world weapon-mod pickup: a `pickup` entity whose `itemId` is a mod id (not
 * an item id). Auto-pickup applies it to the grabber's gun (interaction.ts); the
 * `mod.<id>` archetype gives it a distinct rarity-coloured gem sprite + inspect
 * card. The specific mod is fixed at populate time so a seed is reproducible and
 * the pickup is inspectable before you touch it. */
const dropModPickup = (w: World, modId: string, x: number, y: number): void => {
  const e = makeEntity('pickup', `mod.${modId}`, x, y, 0.3)
  e.pickup = { itemId: modId, qty: 1 }
  addEntity(w, e)
}

/** Deterministically sprinkle weapon-mod pickups: ~`MOD_PICKUP_ROOM_CHANCE` of
 * interior rooms get exactly one, the specific mod chosen weighted by rarity. Uses
 * a DEDICATED `mod-pickups` fork so it neither perturbs the loot/AI stream nor is
 * perturbed by it — same seed → same rooms get the same mods, on every peer. */
const scatterModPickups = (w: World): void => {
  const rng = w.rng.fork('mod-pickups')
  const spawnTx = Math.floor(w.level.spawn.x)
  const spawnTy = Math.floor(w.level.spawn.y)
  for (const building of w.level.buildings) {
    for (const room of building.rooms) {
      // Skip the spawn room so a fresh run doesn't hand you a mod for free.
      if (rectContains(room, spawnTx, spawnTy)) continue
      if (!rng.chance(MOD_PICKUP_ROOM_CHANCE)) continue
      const spot = randomFloorInRoom(w, rng, room, spawnTx, spawnTy)
      if (!spot) continue
      dropModPickup(w, weightedModId(rng), spot.x, spot.y)
    }
  }
}

const rectContains = (r: Rect, tx: number, ty: number): boolean =>
  tx >= r.x && tx < r.x + r.w && ty >= r.y && ty < r.y + r.h

/** A random floor tile strictly inside a room — never a wall, the exit, or the
 * spawn tile — as a tile-centre world coord, or null if none found. */
const randomFloorInRoom = (
  w: World,
  rng: Rng,
  room: Rect,
  spawnTx: number,
  spawnTy: number,
): { x: number; y: number } | null => {
  const exitTx = Math.floor(w.level.exit.x)
  const exitTy = Math.floor(w.level.exit.y)
  for (let attempt = 0; attempt < 16; attempt++) {
    const tx = rng.int(room.x, room.x + room.w - 1)
    const ty = rng.int(room.y, room.y + room.h - 1)
    if (!isFloorTile(w.level.tiles[ty * w.level.w + tx])) continue
    if (tx === spawnTx && ty === spawnTy) continue
    if (tx === exitTx && ty === exitTy) continue
    if (stairReservedKeys(w.level).has(ty * w.level.w + tx)) continue
    return { x: tx + 0.5, y: ty + 0.5 }
  }
  return null
}

/** Build an NPC's slotted loadout so its carried weapon is modelled EXACTLY like
 * a player's — a real `ItemStack` in a real slot, able to hold weapon-mods whose
 * effects fold into its shots at the shared fire site. A ranged weapon carries no
 * ammo so it slots at a flat 1, a melee weapon at its durability; innate fists (no
 * durability) get NO loadout — undefined, resolving vanilla exactly as a
 * weaponless NPC did before this component existed, so DEFAULT behavior is
 * unchanged. `mods` (optional) seeds a MODDED enemy — a pierce/explosive/frost gun
 * a tactically distinct threat. */
export const npcLoadout = (weaponId: string, mods?: readonly WeaponMod[]): Loadout | undefined => {
  const def = WEAPONS[weaponId]
  if (!def) return undefined
  const qty = def.kind === 'ranged' ? 1 : def.durability
  if (qty === undefined) return undefined // fists / no-durability melee: innate, unslotted
  const stack: ItemStack = { itemId: weaponId, qty }
  if (mods && mods.length) stack.mods = mods.map((m) => ({ id: m.id, stacks: m.stacks }))
  return { inventory: [stack], activeSlot: 0 }
}

export const spawnNpc = (w: World, archetype: string, x: number, y: number, wrng?: Rng): Entity => {
  const def = NPCS[archetype]
  const e = makeEntity('npc', archetype, x, y)
  e.speed = def.speed
  // Difficulty ramp: +15% hp per floor past the first
  const hp = Math.round(def.hp * (1 + 0.15 * (w.floor - 1)))
  e.health = { hp, max: hp, iframes: 0 }
  // Varied loadout when populated with a weapon stream; direct callers (tests,
  // scenarios) with no `wrng` keep the archetype's signature weapon for stability.
  // A body-armed archetype (a drone) still draws its roll so the stream stays
  // put for every NPC after it, then keeps its own natural weapon.
  const rolled = wrng ? rollWeapon(wrng) : undefined
  const weapon = rolled !== undefined && !def.bodyArmed ? rolled : def.weapon
  e.combat = { weapon, cooldown: 0 }
  // Slot that weapon into the SHARED loadout component so the NPC carries it just
  // like a player would — moddable, resolved through the one fire site. Innate
  // fists stay unslotted (loadout absent → vanilla), so default behavior holds.
  const ld = npcLoadout(weapon)
  if (ld) e.loadout = ld
  // #78 — carry the archetype's damage-affinity table onto the entity so the
  // shared damage path can read it (absent for neutral townsfolk).
  if (def.resist) e.resist = { ...def.resist }
  e.status = { stun: 0, sleep: 0, hitFlashUntil: 0, cloakUntil: 0 }
  e.ai = {
    mode: 'idle',
    faction: def.faction,
    home: { x, y },
    thinkAt: 0,
    sightRange: def.sightRange,
    // Behavior is a component: the archetype only supplies the DEFAULT brain
    // (populate/scenarios/debug verbs override per-entity). Absent → 'basic'.
    ...(def.behavior ? { behavior: def.behavior } : {}),
    // #68 dormancy: spawn inert with its wake triggers (a sleeping pod / the
    // Derelict Unit's power-cut rouse).
    ...(def.dormant ? { dormant: true } : {}),
    ...(def.wakeOn ? { wakeOn: [...def.wakeOn] } : {}),
  }
  return addEntity(w, e)
}

/** Turn an NPC into a patroller walking `waypoints` (copied, so callers can
 * reuse their arrays). No-op when fewer than 2 points — a beat needs legs. */
export const assignPatrol = (e: Entity, waypoints: { x: number; y: number }[]): void => {
  if (!e.ai || waypoints.length < 2) return
  e.ai.behavior = 'patrol'
  e.ai.params = { ...e.ai.params, waypoints: waypoints.map((p) => ({ x: p.x, y: p.y })) }
  e.ai.patrolIndex = 0
}

const randomFloorInBuilding = (
  w: World,
  rng: Rng,
  building: Building,
  /** An occupant: on a complex floor the gatehouse rooms sit right by the
   * airlock, and on the landing floor any district's buildings can stand by
   * the edge the run starts on, so keep the spawn-safe radius clear (as causeway
   * life does). */
  occupant = false,
): { x: number; y: number } | null => {
  for (let attempt = 0; attempt < 12; attempt++) {
    const tx = rng.int(building.rect.x + 1, building.rect.x + building.rect.w - 2)
    const ty = rng.int(building.rect.y + 1, building.rect.y + building.rect.h - 2)
    // A complex module may be L-shaped: its bounding rect then takes in a
    // neighbour's floor, so only a tile of one of its OWN rooms counts.
    if (w.level.complex && !building.rooms.some((r) => rectContains(r, tx, ty))) continue
    if (occupant && (w.level.complex || w.floor === 1) && vlen(tx + 0.5 - w.level.spawn.x, ty + 0.5 - w.level.spawn.y) < safeRadius(w)) continue
    if (stairReservedKeys(w.level).has(ty * w.level.w + tx)) continue
    if (isFloorTile(w.level.tiles[ty * w.level.w + tx])) return { x: tx + 0.5, y: ty + 0.5 }
  }
  return null
}

/** A random tile of `tile` type outside the spawn-safe radius, as a tile-centre
 * world coord, or null. Every attempt draws the same two ints whether or not it
 * is rejected — determinism is per-seed, not per-layout. */
const randomCausewaySpot = (w: World, rng: Rng, tile: number): { x: number; y: number } | null => {
  for (let attempt = 0; attempt < 20; attempt++) {
    const tx = rng.int(1, w.level.w - 2)
    const ty = rng.int(1, w.level.h - 2)
    if (w.level.tiles[ty * w.level.w + tx] !== tile) continue
    const x = tx + 0.5
    const y = ty + 0.5
    if (vlen(x - w.level.spawn.x, y - w.level.spawn.y) < safeRadius(w)) continue
    return { x, y }
  }
  return null
}

/** The loft cache (Phase 1, docs/design/stairs-and-storeys.md §5): every upper
 * storey holds loot only — a smashable crate, a weapon-mod and one pickup from
 * the floor's loot table — and never an enemy. Own `lofts` fork, appended
 * last, so every other populate stream stays byte-identical per seed. */
const stockLofts = (w: World): void => {
  const level = w.level
  if (!level.storeys || !level.stairs) return
  const rng = w.rng.fork('lofts')
  const reserved = stairReservedKeys(level)
  for (const storey of level.storeys) {
    if (storey.z === 0) continue
    const free: { x: number; y: number }[] = []
    for (let ty = 0; ty < level.h; ty++)
      for (let tx = storey.ox; tx < storey.ox + STOREY_SIZE && tx < level.w; tx++) {
        const k = ty * level.w + tx
        if (!isFloorTile(level.tiles[k]) || reserved.has(k)) continue
        free.push({ x: tx, y: ty })
      }
    // The crate against a wall (it reads as stored, not dropped), the loot mid-floor.
    const walled = free.filter((t) => wallNeighbours(w, t.x, t.y) > 0)
    const crateAt = (walled.length > 0 ? walled : free).at(rng.int(0, Math.max(0, (walled.length > 0 ? walled : free).length - 1)))
    if (!crateAt) continue
    spawnObject(w, 'crate', crateAt.x, crateAt.y)
    const rest = free.filter((t) => t.x !== crateAt.x || t.y !== crateAt.y)
    const pick = (): { x: number; y: number } | undefined => (rest.length > 0 ? rest.splice(rng.int(0, rest.length - 1), 1)[0] : undefined)
    const modAt = pick()
    if (modAt) dropModPickup(w, weightedModId(rng), modAt.x + 0.5, modAt.y + 0.5)
    const lootAt = pick()
    if (lootAt) {
      const itemId = rng.pick(lootTable(w.floor))
      dropPickup(w, itemId, lootAt.x + 0.5, lootAt.y + 0.5, itemId === 'cash' ? rng.int(10, 40) : 1)
    }
  }
}
