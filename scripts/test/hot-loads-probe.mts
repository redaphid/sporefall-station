/**
 * Does a hot round hit what it flies through?
 *
 * For every gun and every Hot Loads stack, fires single rounds through the real
 * spawn path (resolveWeapon, spawnProjectile, projectileSystem) and counts:
 *   miss  a body inside the gun's range that the round's line crosses, unhurt
 *   core  the same, for lines passing within 0.2 tiles of the body's centre
 *   wall  a one-tile wall the round comes out of the far side of
 *   reach the farthest body (dead centre) the gun hurts, against its nominal range
 * Then walks real runs and counts how many Hot Loads a player is offered.
 *
 *   pnpm exec tsx scripts/test/hot-loads-probe.mts [out.json]
 */
import { writeFileSync } from 'node:fs'
import { WEAPONS } from '../../src/game/data/items'
import { modMaxStacks } from '../../src/game/data/mods'
import { makeEntity } from '../../src/game/entity'
import { levelFromJson } from '../../src/game/levelgen/levelText'
import { populateWorld } from '../../src/game/populate'
import { spawnProjectile } from '../../src/game/systems/combat'
import { floorDraftOffer, OPENING_DRAFT_STREAM } from '../../src/game/systems/draft'
import { projectileSystem } from '../../src/game/systems/projectiles'
import { resolveWeapon } from '../../src/game/systems/resolveWeapon'
import { addEntity, createWorld, worldFromState, type World } from '../../src/game/world'

const W = 40
const H = 24
const WALL_X = 20
const room = (wall: boolean): string[] =>
  Array.from({ length: H }, (_, y) =>
    Array.from({ length: W }, (_, x) =>
      x === 0 || y === 0 || x === W - 1 || y === H - 1 || (wall && x === WALL_X) ? '#' : x === 2 && y === 2 ? '@' : '.',
    ).join(''),
  )
const stage = (wall: boolean): World => {
  const w = worldFromState({ level: levelFromJson({ rows: room(wall) }) })
  w.entities.length = 0
  w.byId.clear()
  return w
}
const open = stage(false)
const walled = stage(true)

const shoot = (w: World, weapon: string, stacks: number, x: number, y: number, angle: number) => {
  w.entities.length = 0
  w.byId.clear()
  w.events.length = 0
  const def = WEAPONS[weapon]
  const rw = resolveWeapon(def, stacks > 0 ? [{ id: 'velocity', stacks }] : [])
  const owner = addEntity(w, makeEntity('npc', 'crew', x, y))
  owner.facing = angle
  spawnProjectile(w, owner, 1, rw.projectileSpeed, def.range, 0, rw.onHit)
  return { round: w.entities[1], step: rw.projectileSpeed / 30 }
}

const hits = (weapon: string, stacks: number, d: number, lateral: number): boolean => {
  const { round } = shoot(open, weapon, stacks, 3, 12, 0)
  const body = addEntity(open, makeEntity('npc', 'crew', 3 + d, 12 + lateral))
  body.health = { hp: 1000, max: 1000, iframes: 0 }
  while (!round.dead) projectileSystem(open)
  return body.health.hp < 1000
}

const passesWall = (weapon: string, stacks: number, d: number, angle: number): boolean => {
  const { round } = shoot(walled, weapon, stacks, WALL_X - d, 12, angle)
  while (!round.dead) {
    projectileSystem(walled)
    if (round.pos.x >= WALL_X + 1 && !round.dead) return true
  }
  return false
}

const RR = 0.15 + 0.35
const share = (n: number, of: number): number => Math.round((n / of) * 1000) / 10
const rows: Record<string, number | string>[] = []
for (const [id, def] of Object.entries(WEAPONS)) {
  if (def.kind !== 'ranged') continue
  for (let stacks = 0; stacks <= modMaxStacks('velocity'); stacks++) {
    let n = 0, miss = 0, coreN = 0, core = 0, wallN = 0, wall = 0, reach = 0
    for (let d = 0.75; d <= def.range; d += 0.0503) {
      for (let i = -12; i <= 12; i++) {
        const lateral = (i / 12.5) * RR
        const hit = hits(id, stacks, d, lateral)
        n++
        if (!hit) miss++
        if (Math.abs(lateral) <= 0.2) {
          coreN++
          if (!hit) core++
        }
      }
      for (const deg of [0, 15, 30, 45]) {
        const a = (deg * Math.PI) / 180
        if ((d + 1) / Math.cos(a) > def.range) continue
        wallN++
        if (passesWall(id, stacks, d, a)) wall++
      }
    }
    for (let d = 0.75; d <= def.range + 4; d += 0.0503) if (hits(id, stacks, d, 0)) reach = d
    const { step } = shoot(open, id, stacks, 3, 12, 0)
    rows.push({ weapon: id, stacks, step: Math.round(step * 1000) / 1000, miss: share(miss, n), core: share(core, coreN), wall: share(wall, wallN), reach: Math.round(reach * 100) / 100, range: def.range, shots: n })
  }
}
console.table(rows)

const RUNS = 300
const FLOORS = 10
const need = [1, 3, 5]
const drafts: number[][] = need.map(() => Array(FLOORS + 1).fill(0) as number[])
const all: number[][] = need.map(() => Array(FLOORS + 1).fill(0) as number[])
for (let run = 0; run < RUNS; run++) {
  const seed = 1000 + run * 7919
  let picked = floorDraftOffer(seed, OPENING_DRAFT_STREAM).includes('velocity') ? 1 : 0
  let found = 0
  for (let floor = 1; floor <= FLOORS; floor++) {
    const w = createWorld(seed, floor)
    populateWorld(w)
    found += w.entities.filter((e) => e.pickup?.itemId === 'velocity').length
    // The state of the gun while it plays this floor to its end.
    need.forEach((k, i) => {
      if (picked >= k) drafts[i][floor]++
      if (picked + found >= k) all[i][floor]++
    })
    if (floorDraftOffer(seed, floor).includes('velocity')) picked++
  }
}
const reachable = need.map((k, i) => ({
  stacks: k,
  ...Object.fromEntries([1, 2, 3, 5, 8, 10].map((f) => [`floor ${f}`, `${share(drafts[i][f], RUNS)}% / ${share(all[i][f], RUNS)}%`])),
}))
console.log(`\nRuns (of ${RUNS}) that could hold N stacks, taking every one: drafts only / drafts + floor pickups`)
console.table(reachable)

if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify({ rows, reachable }, null, 1))
