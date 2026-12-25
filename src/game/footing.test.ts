// Nobody starts a floor inside the furniture (footing.ts).
import { describe, expect, it } from 'vitest'
import { makeEntity, type Entity } from './entity'
import { clearFootings } from './footing'
import { isSolidTile, type Building } from './levelgen/level'
import { roomOwningTile } from './levelgen/roomTypes'
import { populateWorld, safeRadius, spawnNpc } from './populate'
import { deserializeWorld, serializeWorld } from './serialize'
import { stairReservedKeys } from './stairs'
import { setupFloor } from './systems/missions'
import { spawnObject } from './systems/objects'
import { walledRoom, worldFromRows } from './testkit'
import { addEntity, createWorld, type World } from './world'

const gap = (a: { pos: { x: number; y: number } }, b: { pos: { x: number; y: number } }): number => Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y)
const things = (w: World): Entity[] => w.entities.filter((e) => !e.dead && (e.kind === 'interactable' || e.door))
const crowd = (w: World): Entity[] => w.entities.filter((e) => e.ai && !e.dead)
const inside = (w: World, e: Entity): Entity | undefined => things(w).find((t) => gap(t, e) < 0.5)

const floorOf = (seed: number, floor: number): World => {
  const w = createWorld(seed, floor)
  populateWorld(w)
  setupFloor(w)
  return w
}

/** Two rooms side by side in one building, the door between them at (10, 5). */
const twoRooms = (): World => {
  const rows = walledRoom(21, 11).map((r, y) => (y === 0 || y === 10 ? r : `${r.slice(0, 10)}${y === 5 ? '.' : '#'}${r.slice(11)}`))
  const w = worldFromRows(rows, { seed: 1, floor: 2 })
  w.level.spawn = { x: 1.5, y: 1.5 }
  w.level.buildings = [
    { rect: { x: 0, y: 0, w: 21, h: 11 }, role: 'office', rooms: [{ x: 1, y: 1, w: 9, h: 9 }, { x: 11, y: 1, w: 9, h: 9 }], doors: [{ x: 10, y: 5 }] } as unknown as Building,
  ]
  const door = addEntity(w, makeEntity('door', 'door', 10.5, 5.5, 0.5))
  door.door = { open: false, locked: true } as Entity['door']
  return w
}

describe('real floors', () => {
  const FLOORS = [1, 2, 3, 5, 8].flatMap((floor) => Array.from({ length: 24 }, (_, i) => ({ seed: i + 1, floor })))

  it('nobody starts inside a crate, a cabinet or a shut door, unless the room has nowhere else', () => {
    let left = 0
    let all = 0
    for (const { seed, floor } of FLOORS) {
      const w = floorOf(seed, floor)
      for (const e of crowd(w)) {
        all++
        if (!inside(w, e)) continue
        left++
        const b = w.level.buildings.find((b) => roomOwningTile(b.rooms, Math.floor(e.pos.x), Math.floor(e.pos.y)) >= 0)!
        const r = b.rooms[roomOwningTile(b.rooms, Math.floor(e.pos.x), Math.floor(e.pos.y))]
        expect(r.w * r.h, `seed ${seed} floor ${floor} ${e.archetype}#${e.id}`).toBeLessThanOrEqual(9)
      }
    }
    expect(all).toBeGreaterThan(7000)
    expect(left / all).toBeLessThan(0.001)
  })

  it('hardly anyone starts inside anyone else, and never the one the floor is about', () => {
    let left = 0
    for (const { seed, floor } of FLOORS) {
      const w = floorOf(seed, floor)
      const all = crowd(w)
      for (const [i, a] of all.entries()) {
        for (const b of all.slice(i + 1)) {
          if (gap(a, b) >= 0.5) continue
          left++
          expect([a.id, b.id], `seed ${seed} floor ${floor}`).not.toContain(w.mission.targetEntityId)
        }
      }
    }
    expect(left).toBeLessThan(20)
  })

  it('nobody is in a wall, on the stairs, or nearer the airlock than the berth', () => {
    for (const { seed, floor } of FLOORS) {
      const w = floorOf(seed, floor)
      const stairs = stairReservedKeys(w.level)
      for (const e of crowd(w)) {
        const [tx, ty] = [Math.floor(e.pos.x), Math.floor(e.pos.y)]
        const why = `seed ${seed} floor ${floor} ${e.archetype}#${e.id}`
        expect(isSolidTile(w.level, tx, ty), why).toBe(false)
        expect(stairs.has(ty * w.level.w + tx), why).toBe(false)
        if (floor === 1 && e.ai!.zone) expect(Math.hypot(e.pos.x - w.level.spawn.x, e.pos.y - w.level.spawn.y), why).toBeGreaterThanOrEqual(safeRadius(w))
      }
    }
  })

  it('a second look moves nobody', () => {
    for (const { seed, floor } of FLOORS.slice(0, 48)) expect(clearFootings(floorOf(seed, floor)), `seed ${seed} floor ${floor}`).toBe(0)
  })

  it('it touches where bodies stand, and nothing else in the world', () => {
    for (const { seed, floor } of FLOORS.slice(0, 48)) {
      const w = floorOf(seed, floor)
      // Put the furniture back on top of three of them, the way it used to land.
      const standing = crowd(w).filter((e) => !inside(w, e)).slice(0, 3)
      for (const e of standing) spawnObject(w, 'crate', Math.floor(e.pos.x), Math.floor(e.pos.y))
      const bones = (): string => {
        const j = JSON.parse(JSON.stringify(serializeWorld(w))) as { entities: { ai?: { home?: unknown; params?: unknown }; pos?: unknown; prevPos?: unknown }[] }
        for (const e of j.entities) {
          if (!e.ai) continue
          delete e.pos
          delete e.prevPos
          delete e.ai.home
          delete e.ai.params
        }
        return JSON.stringify(j)
      }
      const before = bones()
      expect(clearFootings(w)).toBeGreaterThan(0)
      expect(bones(), `seed ${seed} floor ${floor}`).toBe(before)
    }
  })
})

describe('one room at a time', () => {
  it('a body in a crate takes the next tile, and its post goes with it', () => {
    const w = twoRooms()
    const crate = spawnObject(w, 'crate', 5, 5)
    const guard = spawnNpc(w, 'mutant', 5.5, 5.5)
    guard.ai!.guard = true
    expect(clearFootings(w)).toBe(1)
    expect(gap(guard, { pos: { x: 5.5, y: 5.5 } })).toBe(1)
    expect(guard.ai!.home).toEqual(guard.pos)
    expect(guard.prevPos).toEqual(guard.pos)
    expect(crate.pos).toEqual({ x: 5.5, y: 5.5 })
  })

  it('a round that began in the crate begins beside it; the rest of the round is untouched', () => {
    const w = twoRooms()
    spawnObject(w, 'crate', 5, 5)
    const walker = spawnNpc(w, 'mutant', 5.5, 5.5)
    walker.ai!.params = { waypoints: [{ x: 5.5, y: 5.5 }, { x: 8.5, y: 5.5 }] }
    clearFootings(w)
    expect(walker.ai!.params.waypoints).toEqual([{ ...walker.pos }, { x: 8.5, y: 5.5 }])
  })

  it('three in one crate take three tiles', () => {
    const w = twoRooms()
    spawnObject(w, 'crate', 5, 5)
    const three = [0, 1, 2].map(() => spawnNpc(w, 'mutant', 5.5, 5.5))
    expect(clearFootings(w)).toBe(3)
    expect(new Set(three.map((e) => `${e.pos.x},${e.pos.y}`)).size).toBe(3)
  })

  it('two dealt one spot are given one each; the quarry keeps it, then a guard, then whoever came first', () => {
    const deal = (dress: (w: World, a: Entity, b: Entity) => void): boolean[] => {
      const w = twoRooms()
      const [a, b] = [spawnNpc(w, 'mutant', 5.5, 5.5), spawnNpc(w, 'boss', 5.5, 5.5)]
      dress(w, a, b)
      expect(clearFootings(w)).toBe(1)
      expect(gap(a, b)).toBe(1)
      return [a, b].map((e) => e.pos.x === 5.5 && e.pos.y === 5.5)
    }
    expect(deal(() => {})).toEqual([true, false])
    expect(deal((_, __, b) => { b.ai!.guard = true })).toEqual([false, true])
    expect(deal((w, a, b) => { a.ai!.guard = true; w.mission.targetEntityId = b.id })).toEqual([false, true])
  })

  it('a pair walking abreast is left abreast', () => {
    const w = twoRooms()
    const two = [spawnNpc(w, 'warden', 5.5, 5.5), spawnNpc(w, 'warden', 6.3, 5.5)]
    expect(clearFootings(w)).toBe(0)
    expect(gap(two[0]!, two[1]!)).toBeCloseTo(0.8)
  })

  it('it does not step through the wall, or the door, to find room', () => {
    const w = twoRooms()
    for (let y = 1; y <= 9; y++) for (let x = 1; x <= 9; x++) spawnObject(w, 'crate', x, y)
    const stuck = spawnNpc(w, 'mutant', 9.5, 5.5)
    expect(clearFootings(w)).toBe(0)
    expect(stuck.pos).toEqual({ x: 9.5, y: 5.5 })
  })

  it('it walks round a rank of shelves to the one clear corner', () => {
    const w = twoRooms()
    for (let y = 1; y <= 9; y++) for (let x = 1; x <= 9; x++) if (x !== 9 || y !== 9) spawnObject(w, 'shelf', x, y)
    const e = spawnNpc(w, 'mutant', 6.5, 7.5)
    expect(clearFootings(w)).toBe(1)
    expect(e.pos).toEqual({ x: 9.5, y: 9.5 })
  })

  it('whoever stood in the doorway goes to a room, not into the wall', () => {
    const w = twoRooms()
    const e = spawnNpc(w, 'shopkeeper', 10.5, 5.5)
    expect(clearFootings(w)).toBe(1)
    expect([{ x: 9.5, y: 5.5 }, { x: 11.5, y: 5.5 }]).toContainEqual(e.pos)
  })

  it('nobody is moved into the berth round the airlock, and whoever is already in it still gets out of the crate', () => {
    const w = twoRooms()
    w.level.spawn = { x: 5.5, y: 5.5 - safeRadius(w) }
    spawnObject(w, 'crate', 5, 5)
    const e = spawnNpc(w, 'mutant', 5.5, 5.5)
    spawnObject(w, 'crate', 5, 3)
    const near = spawnNpc(w, 'mutant', 5.5, 3.5)
    expect(clearFootings(w)).toBe(2)
    expect(Math.hypot(e.pos.x - w.level.spawn.x, e.pos.y - w.level.spawn.y)).toBeGreaterThanOrEqual(safeRadius(w))
    expect(inside(w, near)).toBeUndefined()
  })

  it('a sleeper is moved without being woken', () => {
    const w = twoRooms()
    spawnObject(w, 'barrel', 5, 5)
    const pod = spawnNpc(w, 'pod', 5.5, 5.5)
    expect(pod.ai!.dormant).toBe(true)
    expect(clearFootings(w)).toBe(1)
    expect(pod.ai!.dormant).toBe(true)
  })

  it('leaning on a crate is allowed, and so are rubble and pickups underfoot', () => {
    const w = twoRooms()
    spawnObject(w, 'crate', 5, 5)
    const rubble = spawnObject(w, 'crate', 3, 3)
    rubble.dead = true
    addEntity(w, makeEntity('pickup', 'pickup.cash', 7.5, 7.5, 0.3))
    const each = [[5, 5], [3.5, 3.5], [7.5, 7.5]].map(([x, y]) => spawnNpc(w, 'mutant', x, y))
    expect(clearFootings(w)).toBe(0)
    expect(each.map((e) => e.pos)).toEqual([{ x: 5, y: 5 }, { x: 3.5, y: 3.5 }, { x: 7.5, y: 7.5 }])
  })

  it('the dead stay where they fell, and players are not its business', () => {
    const w = twoRooms()
    spawnObject(w, 'crate', 5, 5)
    const dead = spawnNpc(w, 'mutant', 5.5, 5.5)
    dead.dead = true
    const crew = addEntity(w, makeEntity('player', 'player', 5.5, 5.5))
    expect(clearFootings(w)).toBe(0)
    expect([dead.pos, crew.pos]).toEqual([{ x: 5.5, y: 5.5 }, { x: 5.5, y: 5.5 }])
  })

  it('a floor with no rooms at all still works', () => {
    const w = worldFromRows(walledRoom(20, 12), { seed: 1 })
    w.level.spawn = { x: 1.5, y: 1.5 }
    spawnObject(w, 'crate', 15, 8)
    const e = spawnNpc(w, 'mutant', 15.5, 8.5)
    expect(clearFootings(w)).toBe(1)
    expect(inside(w, e)).toBeUndefined()
  })

  it('a saved copy takes the same step', () => {
    const w = twoRooms()
    spawnObject(w, 'crate', 5, 5)
    for (let i = 0; i < 3; i++) spawnNpc(w, 'mutant', 5.5, 5.5)
    const copy = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))))
    clearFootings(w)
    clearFootings(copy)
    expect(serializeWorld(copy)).toEqual(serializeWorld(w))
  })
})
