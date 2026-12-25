// Prints one stage of the tattle-tells recording as a WorldJson on stdout, for
// e2e/feature-tattle-tells.mjs to inject via ?world=@inline:
//
//   tell   the player shoots a settler dead; two that saw it run for the warden
//   cut    one is already on its way, straight down the line of fire
//   bell   a tide with its Bellwether one shot from death: drop it and it routs
//   worn   a leaderless tide of four, one already lost, one a shot from death
//   howl   two hound packs; the shot stings the nearest hound of the near one
//   crowd  the lot at once, at arm's length: the clutter test
//   turn-tell, turn-rout, turn-howl   one mark over a body in all eight facings
//
// Every shot is real: the player stands facing east and the `tattle` script
// (src/input/scripted.ts) pulls the trigger.
import { levelFromJson } from '../../src/game/levelgen/levelText'
import { spawnPlayer } from '../../src/game/player'
import { spawnNpc } from '../../src/game/populate'
import { serializeWorld } from '../../src/game/serialize'
import { membersOf, spawnPack, spawnRaid } from '../../src/game/systems/groups'
import type { Entity } from '../../src/game/entity'
import { worldFromState, type World } from '../../src/game/world'

/** Deck plate to the west, bog to the east, a crate row to run round. */
const ROWS = Array.from({ length: 30 }, (_, y) =>
  Array.from({ length: 56 }, (_, x) => {
    if (x === 0 || y === 0 || x === 55 || y === 29) return '#'
    if (x === 4 && y === 15) return '@'
    return x < 24 ? '.' : x < 27 ? '-' : ','
  }).join(''),
)

const stage = (px: number): { w: World; player: Entity } => {
  const w = worldFromState({ level: levelFromJson({ rows: ROWS }), seed: 7, floor: 3 })
  w.mission = { template: 'reach', complete: true, exitUnlocked: true, description: 'Mind who is watching' }
  const player = spawnPlayer(w, 0, px, 15.5)
  player.health = { hp: 100000, max: 100000, iframes: 0 }
  player.facing = 0
  return { w, player }
}
const put = (w: World, archetype: string, x: number, y: number, hp?: number): Entity => {
  const e = spawnNpc(w, archetype, x, y)
  if (hp !== undefined) e.health!.hp = hp
  return e
}
const move = (e: Entity, x: number, y: number): void => {
  e.pos = { x, y }
  e.prevPos = { x, y }
}

/** Send a settler off to report the player, as the sim would. */
const errand = (e: Entity, about: Entity, to: Entity): void => {
  Object.assign(e.ai!, { goal: 'alert', mode: 'flee', fearId: about.id, targetId: to.id })
}
const snitches = (w: World, px: number): void => {
  put(w, 'civilian', px + 3, 15.5, 1).ai!.guard = true
  put(w, 'civilian', px + 5, 12.5).ai!.guard = true
  put(w, 'civilian', px + 4, 18.5).ai!.guard = true
  put(w, 'warden', px + 13.5, 12.5).ai!.guard = true
}
const raid = (w: World, player: Entity, roster: Parameters<typeof spawnRaid>[4], weak: string, n: number): void => {
  const g = spawnRaid(w, 'assault', { x: player.pos.x + 8, y: 15.5 }, player, roster)
  let left = n
  for (const m of membersOf(w, g.id)) {
    if (m.archetype !== weak || left === 0) continue
    m.health!.hp = 1
    move(m, player.pos.x + 5 + (n - left), 15.5)
    left--
  }
}
/** A tide of four that has lost some already: one more and its nerve goes. */
const wornTide = (w: World, player: Entity, lost: number): void => {
  raid(w, player, ['grunt', 'grunt', 'grunt', 'grunt'], 'drowner', 1)
  const gone = w.entities.filter((e) => e.archetype === 'drowner').slice(-lost)
  w.entities = w.entities.filter((e) => !gone.includes(e))
  for (const e of gone) w.byId.delete(e.id)
}
const packs = (w: World, player: Entity): void => {
  const near = spawnPack(w, { x: player.pos.x + 7, y: 15.5 }, 4)
  spawnPack(w, { x: player.pos.x + 9, y: 11.5 }, 3)
  move(membersOf(w, near!.id)[0], player.pos.x + 4, 15.5)
}

const STAGES: Record<string, () => World> = {
  tell: () => {
    const { w } = stage(12.5)
    snitches(w, 12.5)
    return w
  },
  cut: () => {
    const { w, player } = stage(12.5)
    const warden = put(w, 'warden', 26.5, 15.5)
    warden.ai!.guard = true
    errand(put(w, 'civilian', 14.5, 15.5, 1), player, warden)
    return w
  },
  bell: () => {
    const { w, player } = stage(12.5)
    raid(w, player, ['leader', 'medic', 'grunt', 'grunt', 'grunt'], 'bellwether', 1)
    return w
  },
  worn: () => {
    const { w, player } = stage(26.5)
    wornTide(w, player, 1)
    return w
  },
  howl: () => {
    const { w, player } = stage(28.5)
    packs(w, player)
    return w
  },
  crowd: () => {
    const { w, player } = stage(18.5)
    snitches(w, 18.5)
    for (const [x, y] of [[24.5, 11.5], [25.5, 13.5], [22.5, 19.5]]) put(w, 'civilian', x, y).ai!.guard = true
    packs(w, player)
    wornTide(w, player, 2) // breaks on the first tick, so its beat is up with the rest
    for (const [i, e] of w.entities.filter((e) => e.archetype === 'drowner').entries()) {
      move(e, 23.5 + i * 2, 16.5 + i * 2)
      e.health!.hp = e.health!.max
    }
    return w
  },
}

const RING = Array.from({ length: 8 }, (_, i) => (i * Math.PI) / 4)
/** Eight of one kind round a point, one per facing. */
const ring = (bodies: readonly Entity[], x: number, y: number, r: number, turn: number): void => {
  for (const [i, a] of RING.entries()) {
    move(bodies[i], x + Math.cos(a) * r, y + Math.sin(a) * r)
    bodies[i].facing = a + turn
  }
}
STAGES['turn-tell'] = () => {
  const { w, player } = stage(6.5)
  const warden = put(w, 'warden', 14.5, 15.5)
  warden.ai!.guard = true
  const settlers = RING.map(() => put(w, 'civilian', 14.5, 15.5))
  ring(settlers, 14.5, 15.5, 4.5, Math.PI)
  for (const e of settlers) errand(e, player, warden)
  return w
}
STAGES['turn-rout'] = () => {
  const { w, player } = stage(14.5)
  raid(w, player, RING.flatMap(() => ['grunt', 'grunt'] as const), 'drowner', 0)
  const divers = w.entities.filter((e) => e.archetype === 'drowner')
  w.entities = w.entities.filter((e) => !divers.slice(8).includes(e))
  for (const e of divers.slice(8)) w.byId.delete(e.id)
  ring(divers, 14.5, 15.5, 3, 0)
  return w
}
STAGES['turn-howl'] = () => {
  const { w, player } = stage(14.5)
  ring(membersOf(w, spawnPack(w, { x: player.pos.x + 6, y: 15.5 }, 8)!.id), 14.5, 15.5, 4.5, Math.PI)
  return w
}

const make = STAGES[process.argv[2] ?? '']
if (!make) throw new Error(`usage: tattle-tells-world.mts <${Object.keys(STAGES).join('|')}>`)
process.stdout.write(JSON.stringify(serializeWorld(make())))
