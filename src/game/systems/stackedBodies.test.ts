// Two bodies on the very same spot have no line between them to part along. The
// crowd rule used to shrug and leave them there: roll at something with its back
// in a corner and it could end up wearing you, claws and all, for as long as you
// stood still. Nobody saw it happen. There was only ever one body to look at.

import { describe, expect, it } from 'vitest'
import { coopRig } from '../../app/earshotTestkit'
import { NPCS } from '../data/npcs'
import { makeEntity, type Entity } from '../entity'
import { spawnPlayer } from '../player'
import { populateWorld, spawnNpc } from '../populate'
import { deserializeWorld, serializeWorld } from '../serialize'
import { playerSpawnPoint } from '../spawnPlacement'
import { isSolidTile } from '../levelgen/level'
import { arm, expectWorldEqual, walledRoom, worldFromRows } from '../testkit'
import { emptyInput, type InputCmd } from '../types'
import { addEntity, createWorld, tickWorld, type World } from '../world'
import { setupFloor } from './missions'
import { circleOverlapsTile, movementSystem } from './movement'

const KINDS = Object.keys(NPCS)
const TOUGH = 1_000_000
/** Flush against both walls, where the collision rule leaves a body. */
const FLUSH = 1.35 + 1e-4
const PLACES: Record<string, { rows: string[]; x: number; y: number }> = {
  'in the open': { rows: walledRoom(20, 12), x: 10, y: 6 },
  'in the north-west corner': { rows: walledRoom(20, 12), x: FLUSH, y: FLUSH },
  'in the north-east corner': { rows: walledRoom(20, 12), x: 20 - FLUSH, y: FLUSH },
  'in the south-west corner': { rows: walledRoom(20, 12), x: FLUSH, y: 12 - FLUSH },
  'in the south-east corner': { rows: walledRoom(20, 12), x: 20 - FLUSH, y: 12 - FLUSH },
  'in a corridor running east': { rows: walledRoom(20, 3), x: 10, y: 1.5 },
  'in a corridor running south': { rows: walledRoom(3, 20), x: 1.5, y: 10 },
}

const apart = (a: Entity, b: Entity): number => Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y)
const tick = (w: World, cmd: Partial<InputCmd> = {}): void => tickWorld(w, new Map([[0, { ...emptyInput(), ...cmd }]]))

const player = (w: World): Entity => w.entities.find((e) => e.playerCtl)!
/** No body has any part of itself in a wall or a shut door. */
const allFit = (w: World, why: string, whom: readonly Entity[] = w.entities): void => {
  const shut = (x: number, y: number): boolean =>
    isSolidTile(w.level, x, y) || w.entities.some((d) => d.door && !d.door.open && Math.floor(d.pos.x) === x && Math.floor(d.pos.y) === y)
  for (const e of whom) {
    if (!e.health || e.dead || e.door) continue
    const [tx, ty] = [Math.floor(e.pos.x), Math.floor(e.pos.y)]
    for (let y = ty - 1; y <= ty + 1; y++)
      for (let x = tx - 1; x <= tx + 1; x++)
        if (shut(x, y)) expect(circleOverlapsTile(e.pos.x, e.pos.y, e.radius, x, y), `${why}: ${e.archetype} at ${e.pos.x},${e.pos.y}`).toBe(false)
  }
}

/** A player, and a creature that wants them, on the same spot. */
const stacked = (kind: string, place: { rows: string[]; x: number; y: number }, seed = 3) => {
  const w = worldFromRows(place.rows, { seed })
  const p = spawnPlayer(w, 0, place.x, place.y)
  const n = spawnNpc(w, kind, place.x, place.y)!
  for (const e of [p, n]) e.health!.hp = e.health!.max = TOUGH
  n.ai!.mode = 'aggro'
  n.ai!.targetId = p.id
  expect(apart(p, n)).toBe(0)
  return { w, p, n }
}

describe('a creature on exactly your spot', () => {
  for (const [where, place] of Object.entries(PLACES)) {
    it(`${where}: every kind of creature is off you at once, and clear of you within a second`, () => {
      for (const kind of KINDS) {
        const { w, p, n } = stacked(kind, place)
        tick(w)
        expect(apart(p, n), `${kind}, first tick`).toBeGreaterThan(0)
        for (let t = 0; t < 29; t++) {
          tick(w)
          allFit(w, kind)
        }
        expect(apart(p, n), `${kind}, a second on`).toBeGreaterThan((p.radius + n.radius) * 0.6)
      }
    })
  }

  it('a gun-hand there still knows which way it wants to go', () => {
    for (const weapon of ['frostCondenser', 'coilRepeater']) {
      for (const place of Object.values(PLACES)) {
        const { w, p, n } = stacked('mutant', place)
        n.combat!.weapon = weapon
        arm(n, weapon)
        for (let t = 0; t < 30; t++) {
          tick(w)
          expect(Number.isFinite(n.intent.x) && Number.isFinite(n.intent.y), `${weapon} t${t}`).toBe(true)
        }
        expect(apart(p, n)).toBeGreaterThan(0.4)
      }
    }
  })
})

describe('how you get there', () => {
  it('600 rolls at a creature with its back in a corner: never once inside it', () => {
    let closest = Infinity
    for (let s = 0; s < 600; s++) {
      const w = worldFromRows(walledRoom(20, 12), { seed: s })
      const a = ((s % 90) * Math.PI) / 180
      const d = 1.2 + (s % 7) * 0.5
      const p = spawnPlayer(w, 0, 18.65 - Math.cos(a) * d, 10.65 - Math.sin(a) * d)
      const n = spawnNpc(w, 'mutant', 18.6, 10.6)!
      for (const e of [p, n]) e.health!.hp = e.health!.max = TOUGH
      n.ai!.mode = 'aggro'
      n.ai!.targetId = p.id
      for (let t = 0; t < 90; t++) {
        const pushing = t < 60 ? { moveX: Math.cos(a), moveY: Math.sin(a), roll: t % 30 === 5 } : {}
        tick(w, pushing)
        closest = Math.min(closest, apart(p, n))
      }
      expect(apart(p, n), `roll ${s}`).toBeGreaterThan(0.4)
    }
    expect(closest).toBeGreaterThan(0)
  })
})

describe('a crew going down together', () => {
  /** Everyone aboard, the way down open, and the first of them standing on it. */
  const down = (seed: number, crew: number): World => {
    const w = createWorld(seed, 1)
    populateWorld(w)
    setupFloor(w)
    for (let i = 0; i < crew; i++) {
      const at = playerSpawnPoint(w.level, i)
      spawnPlayer(w, i, at.x, at.y)
    }
    w.mission.exitUnlocked = true
    const lead = w.entities.find((e) => e.playerCtl)!
    Object.assign(lead.pos, { x: w.level.exit.x + 0.5, y: w.level.exit.y + 0.5 })
    Object.assign(lead.prevPos, lead.pos)
    const quiet = new Map(Array.from({ length: crew }, (_, i) => [i, emptyInput()]))
    for (let t = 0; t < 3 && w.floor === 1; t++) tickWorld(w, quiet)
    expect(w.floor).toBe(2)
    return w
  }

  it('they arrive side by side, each on their own feet, on every floor', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const w = down(seed, 4)
      const crew = w.entities.filter((e) => e.playerCtl)
      expect(crew).toHaveLength(4)
      for (const a of crew) for (const b of crew) if (a.id < b.id) expect(apart(a, b), `seed ${seed}`).toBeGreaterThanOrEqual(a.radius + b.radius)
      allFit(w, `seed ${seed}`, crew)
    }
  })

  it('whoever goes down alone lands where they always have', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const w = down(seed, 1)
      expect(player(w).pos, `seed ${seed}`).toEqual(w.level.spawn)
    }
  })
})

describe('other company on one spot', () => {
  const body = (w: World, x: number, y: number, over: Partial<Entity> = {}): Entity => {
    const e = addEntity(w, makeEntity('npc', 'mutant', x, y))
    e.health = { hp: 10, max: 10, iframes: 0 }
    return Object.assign(e, over)
  }
  const still = (w: World, n = 40): void => {
    for (let t = 0; t < n; t++) movementSystem(w, new Map())
  }

  for (const [where, place] of Object.entries(PLACES)) {
    it(`a pile of six ${where}: all find room, none in a wall, and then they hold still`, () => {
      const w = worldFromRows(place.rows, { seed: 1 })
      const pile = Array.from({ length: 6 }, () => body(w, place.x, place.y))
      for (let t = 0; t < 600; t++) {
        still(w, 1)
        allFit(w, `t${t}`)
      }
      for (const a of pile) for (const b of pile) if (a.id < b.id) expect(apart(a, b), `${a.id} and ${b.id}`).toBeGreaterThan(0.4)
      const rest = pile.map((e) => ({ ...e.pos }))
      still(w, 30)
      for (const [i, e] of pile.entries()) expect(Math.hypot(e.pos.x - rest[i]!.x, e.pos.y - rest[i]!.y)).toBeLessThan(0.005)
    })
  }

  for (const open of [true, false]) {
    it(`a pair in a doorway, the door ${open ? 'open' : 'shut behind them'}: they part along the way through`, () => {
      const rows = walledRoom(9, 9).map((row, y) => (y === 0 || y === 8 ? row : `${row.slice(0, 4)}${y === 4 ? '.' : '#'}${row.slice(5)}`))
      const w = worldFromRows(rows, { seed: 1 })
      const door = addEntity(w, makeEntity('door', 'door', open ? 4.5 : 5.5, 4.5, 0.5))
      door.door = { open, locked: false, lockLevel: 0 }
      const two = [body(w, 4.5, 4.5), body(w, 4.5, 4.5)]
      for (let t = 0; t < 90; t++) {
        still(w, 1)
        allFit(w, `t${t}`)
      }
      expect(apart(two[0]!, two[1]!)).toBeGreaterThan(0.6)
      expect(Math.abs(two[0]!.pos.x - two[1]!.pos.x)).toBeGreaterThan(0.6)
    })
  }

  it('which goes which way is settled by their ids, not by who is listed first', () => {
    const part = (flip: boolean): { x: number; y: number }[] => {
      const w = worldFromRows(walledRoom(20, 12), { seed: 1 })
      const two = [body(w, 10, 6), body(w, 10, 6)]
      const roll = structuredClone(serializeWorld(w).rng)
      if (flip) w.entities.reverse()
      still(w, 5)
      expect(serializeWorld(w).rng).toEqual(roll)
      return two.map((e) => ({ ...e.pos }))
    }
    expect(part(true)).toEqual(part(false))
  })

  it('what is rooted stays put, and the walker does all the moving', () => {
    const w = worldFromRows(walledRoom(20, 12), { seed: 1 })
    const spire = body(w, 10, 6, { hive: {} as Entity['hive'] })
    const walker = body(w, 10, 6)
    still(w)
    expect(spire.pos).toEqual({ x: 10, y: 6 })
    expect(apart(spire, walker)).toBeGreaterThan(0.6)
  })

  it('two rooted things keep the spot they share, and so do the dead', () => {
    const w = worldFromRows(walledRoom(20, 12), { seed: 1 })
    const two = [body(w, 10, 6, { hive: {} as Entity['hive'] }), body(w, 10, 6, { hive: {} as Entity['hive'] })]
    const fallen = [body(w, 5, 5, { dead: true }), body(w, 5, 5)]
    still(w)
    for (const e of two) expect(e.pos).toEqual({ x: 10, y: 6 })
    for (const e of fallen) expect(e.pos).toEqual({ x: 5, y: 5 })
  })

  it('two at ease stay as they were laid out; rousing either one parts them', () => {
    for (const roused of [undefined, 0, 1]) {
      const w = worldFromRows(walledRoom(20, 12), { seed: 1 })
      const two = [spawnNpc(w, 'pod', 8.5, 5.5), spawnNpc(w, 'pod', 8.5, 5.5)]
      still(w)
      expect(apart(two[0]!, two[1]!)).toBe(0)
      if (roused === undefined) continue
      two[roused]!.ai!.mode = 'aggro'
      movementSystem(w, new Map())
      expect(apart(two[0]!, two[1]!), `pod ${roused}`).toBeGreaterThan(0)
    }
  })

  it('a crowd that was after you when it was stacked comes at you as a crowd, not as one', () => {
    const w = worldFromRows(walledRoom(30, 14), { seed: 1 })
    const p = spawnPlayer(w, 0, 24.5, 7.5)
    p.health = { hp: 9000, max: 9000, iframes: 0 }
    const crew = Array.from({ length: 4 }, () => {
      const n = spawnNpc(w, 'mutant', 4.5, 7.5)
      n.ai!.mode = 'aggro'
      n.ai!.targetId = p.id
      n.ai!.lastKnownTargetPos = { x: p.pos.x, y: p.pos.y }
      return n
    })
    for (let t = 0; t < 60; t++) tickWorld(w, new Map([[0, emptyInput()]]))
    for (const a of crew) for (const b of crew) if (a.id < b.id) expect(apart(a, b)).toBeGreaterThan(0.4)
  })

  it('furniture is not slid about by whoever starts the floor on top of it', () => {
    const w = worldFromRows(walledRoom(20, 12), { seed: 1 })
    const crate = addEntity(w, makeEntity('interactable', 'crate', 8.5, 5.5, 0.4))
    crate.health = { hp: 10, max: 10, iframes: 0 }
    const worker = body(w, 8.5, 5.5)
    still(w)
    expect([worker.pos, crate.pos]).toEqual([{ x: 8.5, y: 5.5 }, { x: 8.5, y: 5.5 }])
  })

  it('a settler keeps its seat', () => {
    const w = worldFromRows(walledRoom(20, 12), { seed: 1 })
    const chair = addEntity(w, makeEntity('interactable', 'chair', 8.5, 5.5, 0.4))
    chair.health = { hp: 10, max: 10, iframes: 0 }
    const settler = spawnNpc(w, 'civilian', 8.5, 5.5)!
    settler.ai!.activity = { seat: chair.id, site: chair.id } as never
    still(w)
    expect([settler.pos, chair.pos]).toEqual([{ x: 8.5, y: 5.5 }, { x: 8.5, y: 5.5 }])
  })

  it('no way out at all: walled in together, they stay, and nothing breaks', () => {
    const w = worldFromRows(walledRoom(3, 3), { seed: 1 })
    const two = [body(w, 1.5, 1.5, { radius: 0.5 }), body(w, 1.5, 1.5, { radius: 0.5 })]
    still(w)
    for (const e of two) expect(e.pos).toEqual({ x: 1.5, y: 1.5 })
  })
})

describe('the same way every time', () => {
  it('a world saved on that very tick parts them as the one that never stopped', () => {
    for (const place of Object.values(PLACES)) {
      const { w } = stacked('gloamhound', place)
      const twin = deserializeWorld(serializeWorld(w))
      for (let t = 0; t < 60; t++) for (const x of [w, twin]) tick(x)
      expectWorldEqual(twin, w)
    }
  })
})

describe('on a friend\'s phone', () => {
  /** How a guest standing still sees itself moved when a lump turns up `gap` off. */
  const shoved = async (place: { rows: string[]; x: number; y: number }, gap: number): Promise<{ jump: number; off: number; back: number }> => {
    const rig = await coopRig({ makeWorld: () => worldFromRows(place.rows, { seed: 1, hostile: false }) })
    await rig.play({ frames: 20 })
    const w = rig.hostSession.world
    const friend = w.entities.find((e) => e.playerCtl?.playerId === 1)!
    Object.assign(friend.pos, { x: place.x, y: place.y })
    Object.assign(friend.prevPos, friend.pos)
    await rig.play({ frames: 40 })
    const lump = addEntity(w, makeEntity('npc', 'mutant', place.x + 0.8 * gap, place.y + 0.6 * gap))
    lump.health = { hp: 10, max: 10, iframes: 0 }
    let last: { x: number; y: number } | undefined
    let away = 0
    const seen = { jump: 0, off: 0, back: 0 }
    rig.guest.readers.push(({ self }) => {
      const step = last ? Math.hypot(self!.pos.x - last.x, self!.pos.y - last.y) : 0
      seen.jump = Math.max(seen.jump, step)
      const from = Math.hypot(self!.pos.x - place.x, self!.pos.y - place.y)
      away = Math.max(away, from)
      seen.back = Math.max(seen.back, away - from)
      last = { ...self!.pos }
      seen.off = Math.max(seen.off, Math.hypot(self!.pos.x - friend.pos.x, self!.pos.y - friend.pos.y))
    })
    await rig.play({ frames: 240, lag: () => 4 })
    expect(apart(friend, lump)).toBeGreaterThan(0.6)
    return seen
  }

  for (const [where, place] of Object.entries(PLACES)) {
    it(`${where}: it is the shove they would get from a creature a hair to one side, and never a hop back`, async () => {
      const exact = await shoved(place, 0)
      const near = await shoved(place, 1e-3)
      expect(exact.jump).toBeLessThanOrEqual(near.jump + 0.01)
      expect(exact.off).toBeLessThanOrEqual(near.off + 0.01)
      expect(exact.back).toBeLessThanOrEqual(near.back + 0.01)
      expect(exact.back).toBeLessThan(0.05)
    })
  }
})
