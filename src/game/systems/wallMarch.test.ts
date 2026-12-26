// Nobody marches on the spot. A creature that thinks of a wall lets the thought
// go; one that snags on a door frame goes round; one held up for good gives up
// and thinks again. Every case sets the exact state and runs the real systems.
//
// The station's oldest complaint slip reads: "The night man walks into bulkhead
// nine. He has been walking into it since Tuesday." Nobody ever filed the reply.

import { describe, expect, it } from 'vitest'
import type { Entity } from '../entity'
import { makeEntity } from '../entity'
import { isSolidTile, Tile } from '../levelgen/level'
import { spawnPlayer } from '../player'
import { populateWorld, spawnNpc } from '../populate'
import { deserializeWorld, serializeWorld } from '../serialize'
import { emptyInput } from '../types'
import { addEntity, createWorld, tickWorld, type World } from '../world'
import { setupFloor } from './missions'

const set = (w: World, x: number, y: number, open: boolean): void => {
  w.level.tiles[y * w.level.w + x] = open ? Tile.Floor : Tile.Wall
  w.level.solid[y * w.level.w + x] = open ? 0 : 1
}

/** Solid rock with one room cut in it, corners inclusive. Nobody is hostile. */
const cell = (x0: number, y0: number, x1: number, y1: number, seed = 7): World => {
  const w = createWorld(seed, 1, 'normal', false)
  w.level.tiles.fill(Tile.Wall)
  w.level.solid.fill(1)
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) set(w, x, y, true)
  return w
}

const step = (w: World): void => tickWorld(w, new Map([[0, emptyInput()]]))
const walking = (e: Entity): boolean => Math.hypot(e.intent.x, e.intent.y) > 0.3

/** The longest run of ticks each of `who` spends walking without leaving a
 * circle a quarter tile wide. */
const longestMarch = (w: World, who: Entity[], ticks: number): number => {
  const at = new Map(who.map((e) => [e.id, { x: e.pos.x, y: e.pos.y, n: 0 }]))
  let worst = 0
  for (let t = 0; t < ticks; t++) {
    step(w)
    for (const e of who) {
      const s = at.get(e.id)!
      if (e.dead || !walking(e) || Math.hypot(e.pos.x - s.x, e.pos.y - s.y) > 0.25) at.set(e.id, { x: e.pos.x, y: e.pos.y, n: 0 })
      else worst = Math.max(worst, ++s.n)
    }
  }
  return worst
}

const TWO_SECONDS = 62

describe('a stroll never ends inside a wall', () => {
  it.each([
    ['a closet one tile big', 20, 20, 20, 20],
    ['a corridor one tile wide', 20, 14, 20, 26],
    ['a small room', 19, 19, 21, 21],
    ['a big one', 14, 14, 27, 27],
  ])('in %s, nobody marches on the spot for a whole minute', (_name, x0, y0, x1, y1) => {
    const w = cell(x0, y0, x1, y1)
    const who = ['sporeling', 'civilian', 'brute', 'gloamhound'].map((kind) => spawnNpc(w, kind, x0 + 0.5, y0 + 0.5))
    expect(longestMarch(w, who, 1800)).toBeLessThan(TWO_SECONDS)
    for (const e of who) expect(isSolidTile(w.level, Math.floor(e.pos.x), Math.floor(e.pos.y))).toBe(false)
  })

  it('and never even sets out for one', () => {
    const w = cell(19, 19, 22, 22)
    const who = [0, 1, 2, 3].map((i) => spawnNpc(w, 'civilian', 19.5 + i, 20.5))
    let strolls = 0
    for (let t = 0; t < 1800; t++) {
      step(w)
      for (const { ai } of who) {
        if (ai!.goal !== 'wander' || !ai!.waypoint) continue
        strolls++
        expect(isSolidTile(w.level, Math.floor(ai!.waypoint.x), Math.floor(ai!.waypoint.y))).toBe(false)
      }
    }
    expect(strolls, 'they do still stroll').toBeGreaterThan(200)
  })

  it('thinking of a wall costs the same dice as thinking of a floor', () => {
    // Same seed, same body. One room is big enough for wherever the dice point,
    // the other is a closet, where nearly everywhere is a wall.
    const spent = (w: World): { state: number; picked: boolean } => {
      const e = spawnNpc(w, 'civilian', 20.5, 20.5)
      e.ai!.thinkAt = w.tick
      const before = w.rng.state()
      for (let t = 0; t < 60 && w.rng.state() === before; t++) step(w)
      while (!e.ai!.waypoint && e.ai!.scanUntil === undefined && w.tick < 400) step(w)
      return { state: w.rng.state(), picked: e.ai!.waypoint !== undefined }
    }
    const roomy = spent(cell(10, 10, 31, 31))
    const closet = spent(cell(20, 20, 20, 20))
    expect(roomy.picked).toBe(true)
    expect(closet.picked).toBe(false)
    expect(closet.state).toBe(roomy.state)
  })

  it('a post nobody can leave is still kept: a guard draws no stroll at all', () => {
    const w = cell(14, 14, 27, 27)
    const e = spawnNpc(w, 'mutant', 20.5, 20.5)
    e.ai!.guard = true
    for (let t = 0; t < 600; t++) step(w)
    expect(Math.hypot(e.pos.x - 20.5, e.pos.y - 20.5)).toBeLessThan(0.1)
  })
})

describe('an errand that is getting nowhere', () => {
  /** On its way to `x`,`y`, from exactly where it stands. */
  const send = (e: Entity, x: number, y: number): void => {
    Object.assign(e.ai!, { mode: 'wander', goal: 'wander', waypoint: { x, y }, thinkAt: 1e9, home: { x: e.pos.x, y: e.pos.y } })
  }

  it('a save made while somebody was marching at a wall: they soon stop', () => {
    const w0 = cell(18, 18, 24, 24)
    send(spawnNpc(w0, 'civilian', 24.5, 20.5), 25.5, 20.5)
    const w = deserializeWorld(serializeWorld(w0))
    const e = w.entities.find((x) => x.ai)!
    expect(isSolidTile(w.level, 25, 20)).toBe(true)
    for (let t = 0; t < 90; t++) step(w)
    expect(e.ai!.waypoint).not.toEqual({ x: 25.5, y: 20.5 })
  })

  /** Two rooms and the open door between them, at 20,20. */
  const doorway = (): World => {
    const w = cell(12, 6, 29, 28)
    for (let x = 12; x <= 29; x++) if (x !== 20) set(w, x, 20, false)
    const door = makeEntity('door', 'door', 20.5, 20.5, 0.5)
    door.door = { open: true, locked: false, lockLevel: 0 }
    addEntity(w, door)
    return w
  }

  it.each([
    ['a stalker leaving to the left', -0.15, 0.61, -3, -12],
    ['a mutant leaving to the right', 0.15, -0.61, 1, 3],
    ['dead straight', 0, 1, 0, -9],
    ['from hard against the left post', -0.15, 0.86, 3, -9],
    ['from hard against the right post', 0.15, 0.86, -3, -9],
    ['nearly along the wall', -0.14, 0.7, -5, -3],
    ['a scientist from seed 1, already leaning on the post', 0.18, -0.68, 1, 1],
    ['a civilian from seed 2, the same post', 0.16, -0.61, 1, 2],
    ['a brute from seed 4, coming the other way', 0.16, 0.61, 1.6, -4],
  ])('a doorway taken at a slant, %s: they come out the other side', (_name, dx, dy, tx, ty) => {
    const w = doorway()
    const e = spawnNpc(w, 'civilian', 20.5 + dx, 20.5 + dy)
    send(e, 20.5 + tx, 20.5 + ty)
    for (let t = 0; t < 600 && e.ai!.waypoint; t++) step(w)
    expect(Math.hypot(e.pos.x - 20.5 - tx, e.pos.y - 20.5 - ty)).toBeLessThan(0.5)
  })

  const shut = (w: World, x: number, y: number, locked = false): Entity => {
    const door = makeEntity('door', 'door', x + 0.5, y + 0.5, 0.5)
    door.door = { open: false, locked, lockLevel: locked ? 1 : 0 }
    return addEntity(w, door)
  }

  it('something dropped in a shut doorway: they open the door for it instead of leaning on it', () => {
    const w = cell(12, 6, 29, 28)
    for (let x = 12; x <= 29; x++) if (x !== 20) set(w, x, 20, false)
    const door = shut(w, 20, 20)
    const e = spawnNpc(w, 'civilian', 20.5, 21.4)
    send(e, 20.5, 20.5)
    for (let t = 0; t < 150 && e.ai!.waypoint; t++) step(w)
    expect(door.door!.open).toBe(true)
    expect(Math.hypot(e.pos.x - 20.5, e.pos.y - 20.5)).toBeLessThan(0.5)
  })

  it.each([
    ['a locked door', true],
    ['the wall itself', false],
  ])('sent to stand in %s, they stop beside it at once', (_name, locked) => {
    const w = cell(12, 6, 29, 28)
    for (let x = 12; x <= 29; x++) if (x !== 20 || !locked) set(w, x, 20, false)
    if (locked) shut(w, 20, 20, true)
    const e = spawnNpc(w, 'civilian', 20.5, 24.5)
    send(e, 20.5, 20.5)
    expect(longestMarch(w, [e], 400)).toBeLessThan(20)
    expect(e.pos.y).toBeGreaterThan(21)
    expect(e.pos.y).toBeLessThan(22.3)
  })

  it('a corridor plugged by somebody who will not move: they give up, and do not try forever', () => {
    const w = cell(20, 10, 20, 30)
    const plug = spawnNpc(w, 'brute', 20.5, 16.5)
    plug.status = { stun: 1e6, sleep: 0, hitFlashUntil: 0, cloakUntil: 0 }
    plug.speed = 0
    const e = spawnNpc(w, 'civilian', 20.5, 20.5)
    send(e, 20.5, 11.5)
    e.ai!.thinkAt = 0
    expect(longestMarch(w, [e], 900)).toBeLessThan(TWO_SECONDS)
  })

  it('steps are counted, not time: somebody held still for five seconds keeps their errand', () => {
    const w = cell(14, 14, 27, 27)
    const e = spawnNpc(w, 'civilian', 16.5, 16.5)
    send(e, 26.5, 16.5)
    for (let t = 0; t < 5; t++) step(w)
    e.status = { stun: 150, sleep: 0, hitFlashUntil: 0, cloakUntil: 0 }
    const here = { ...e.pos }
    for (let t = 0; t < 140; t++) step(w)
    expect(Math.hypot(e.pos.x - here.x, e.pos.y - here.y)).toBeLessThan(0.6)
    expect(e.ai!.waypoint).toEqual({ x: 26.5, y: 16.5 })
    for (let t = 0; t < 400 && e.ai!.waypoint; t++) step(w)
    expect(e.pos.x).toBeGreaterThan(25.9)
  })

  it('the slowest walker on the station is slow, not stuck', () => {
    const w = cell(14, 14, 30, 27)
    const e = spawnNpc(w, 'civilian', 15.5, 16.5)
    e.speed = 0.7
    send(e, 28.5, 16.5)
    for (let t = 0; t < 1500 && e.ai!.waypoint; t++) step(w)
    expect(e.pos.x).toBeGreaterThan(27.9)
  })

  it('nobody out for a clear walk carries the note, and a finished errand drops it', () => {
    const w = cell(14, 14, 27, 27)
    const e = spawnNpc(w, 'civilian', 16.5, 16.5)
    send(e, 26.5, 22.5)
    for (let t = 0; t < 400 && e.ai!.waypoint; t++) {
      step(w)
      expect(e.ai!.stuck).toBeUndefined()
    }
    send(e, 20.5, 30.5) // through the south wall
    for (let t = 0; t < 400 && e.ai!.waypoint; t++) step(w)
    expect(e.ai).toMatchObject({ mode: 'idle' })
    expect(e.ai!.stuck).toBeUndefined()
  })

  it('a save made mid-snag plays on exactly as the original does', () => {
    const w = doorway()
    const e = spawnNpc(w, 'civilian', 20.33, 18.67) // on the way round the left post
    send(e, 18.1, 24.1)
    for (let t = 0; t < 60 && !((e.ai!.stuck?.n ?? 0) > 5); t++) step(w)
    expect(e.ai!.stuck?.n, 'caught in the act').toBe(6)
    const twin = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))))
    for (let t = 0; t < 200; t++) {
      step(w)
      step(twin)
    }
    expect(serializeWorld(twin)).toEqual(serializeWorld(w))
  })
})

describe('on real floors, left alone', () => {
  it('hardly anybody is walking on the spot half a minute in, and they still get about', () => {
    let strolling = 0
    let marching = 0
    let tiles = 0
    for (const [seed, floor] of [[1, 1], [2, 1], [3, 2], [4, 3], [5, 5]] as const) {
      const w = createWorld(seed, floor)
      populateWorld(w)
      setupFloor(w)
      const p = spawnPlayer(w, 0, w.level.spawn.x, w.level.spawn.y)
      p.health!.hp = p.health!.max = 1e6
      const trod = new Set<string>()
      for (let t = 0; t < 900; t++) {
        step(w)
        if (t % 15 === 0) for (const e of w.entities) if (e.ai && !e.dead) trod.add(`${e.id}:${Math.floor(e.pos.x)},${Math.floor(e.pos.y)}`)
      }
      const at = new Map(w.entities.map((e) => [e.id, { ...e.pos }]))
      for (let t = 0; t < 45; t++) step(w)
      for (const e of w.entities) {
        if (!e.ai || e.dead || e.ai.dormant || e.ai.goal !== 'wander' || !walking(e) || !at.has(e.id)) continue
        strolling++
        if (Math.hypot(e.pos.x - at.get(e.id)!.x, e.pos.y - at.get(e.id)!.y) < 0.15) marching++
      }
      tiles += trod.size
    }
    expect(strolling).toBeGreaterThan(40)
    expect(marching / strolling, `${marching} of ${strolling}`).toBeLessThan(0.05)
    expect(tiles).toBeGreaterThan(1000)
  }, 60_000)
})
