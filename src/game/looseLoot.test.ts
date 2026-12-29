import { describe, expect, it } from 'vitest'
import { makeEntity, type Entity } from './entity'
import { isSolidTile } from './levelgen/level'
import { levelFromJson } from './levelgen/levelText'
import { rollLootOut } from './looseLoot'
import { spawnPlayer } from './player'
import { populateWorld } from './populate'
import { deserializeWorld, serializeWorld } from './serialize'
import { stairReservedKeys } from './stairs'
import { setupFloor } from './systems/missions'
import { spawnObject } from './systems/objects'
import { runTicks } from './testkit'
import { addEntity, createWorld, worldFromState, type World } from './world'

// The inventory of deck C lists eleven grenades. The cleaners swore for years there were
// only ten, and one toilet nobody liked to sit on.

const at = (w: World, e: { pos: { x: number; y: number } }): number => Math.floor(e.pos.y) * w.level.w + Math.floor(e.pos.x)
const loot = (w: World): Entity[] => w.entities.filter((e) => e.pickup && !e.dead)
const inFurniture = (w: World): Entity[] => {
  const things = new Set(w.entities.filter((e) => !e.dead && e.kind === 'interactable').map((e) => at(w, e)))
  return loot(w).filter((e) => things.has(at(w, e)))
}

/** `o` a crate, `$` cash in the open, `*` cash in a crate, `D` a door. */
const drawn = (...rows: string[]): World => {
  const mark = (c: string): [number, number][] => rows.flatMap((r, y) => [...r].flatMap((q, x): [number, number][] => (q === c ? [[x, y]] : [])))
  const w = worldFromState({ level: levelFromJson({ rows: rows.map((r) => r.replace(/[o$*D]/g, '.')) }) })
  for (const [x, y] of mark('D')) {
    const d = makeEntity('interactable', 'door', x + 0.5, y + 0.5, 0.5)
    d.door = { open: false, locked: false, lockLevel: 0 }
    addEntity(w, d)
  }
  for (const [x, y] of [...mark('o'), ...mark('*')]) spawnObject(w, 'crate', x, y)
  for (const [x, y] of [...mark('$'), ...mark('*')]) cash(w, x, y)
  return w
}
const cash = (w: World, x: number, y: number): Entity => {
  const e = makeEntity('pickup', 'pickup.cash', x + 0.5, y + 0.5, 0.3)
  e.pickup = { itemId: 'cash', qty: 7 }
  return addEntity(w, e)
}
const where = (w: World): string[] => loot(w).map((e) => `${Math.floor(e.pos.x)},${Math.floor(e.pos.y)}`)

describe('loot rolls out of the furniture', () => {
  it('to the tile in front, whole, and in the middle of it', () => {
    const w = drawn('#######', '#..*..#', '#.....#', '#@....#', '#######')
    const [e] = loot(w)
    expect(rollLootOut(w)).toBe(1)
    expect(e.pos).toEqual({ x: 3.5, y: 2.5 })
    expect(e.prevPos).toEqual(e.pos)
    expect(e.pickup).toEqual({ itemId: 'cash', qty: 7 })
  })

  it('what lies in the open lies still, also right beside a crate and on a tile’s edge', () => {
    const w = drawn('#######', '#.o$..#', '#$....#', '#@....#', '#######')
    loot(w)[1].pos = { x: 1.03, y: 2.97 }
    const before = JSON.stringify(serializeWorld(w))
    expect(rollLootOut(w)).toBe(0)
    expect(JSON.stringify(serializeWorld(w))).toBe(before)
  })

  it('past the crates next to it, if that is the way to the nearest open tile', () => {
    const w = drawn('########', '#o*oo..#', '#oooo..#', '#@.....#', '########')
    rollLootOut(w)
    expect(where(w)).toEqual(['2,3'])
  })

  it('never through a wall or a shut door, however near the floor is over there', () => {
    const wall = drawn('#######', '#*#...#', '#o#...#', '#o#...#', '#.....#', '#@....#', '#######')
    rollLootOut(wall)
    expect(where(wall)).toEqual(['1,4'])
    const door = drawn('#######', '#*D...#', '#o#...#', '#o#...#', '#.D...#', '###..@#', '#######')
    rollLootOut(door)
    expect(where(door)).toEqual(['1,4'])
  })

  it('never to a corner nobody can walk to', () => {
    // The pocket top left is one step away, and shut in by crates.
    const w = drawn('########', '#.*o...#', '#oo....#', '#@.....#', '########')
    rollLootOut(w)
    expect(where(w)).not.toEqual(['1,1'])
    expect(where(w)).toEqual(['2,3'])
  })

  it('three from one crate find a tile each, and none lies down on what was there', () => {
    const w = drawn('#######', '#.$*$.#', '#..$..#', '#@....#', '#######')
    cash(w, 3, 1)
    cash(w, 3, 1)
    expect(rollLootOut(w)).toBe(3)
    expect(inFurniture(w)).toEqual([])
    expect(new Set(where(w)).size).toBe(6)
  })

  it('not onto the airlock, the lift or the foot of the stairs', () => {
    const w = drawn('#####', '#*@##', '#####')
    expect(rollLootOut(w)).toBe(0)
    const lift = drawn('######', '#*...#', '##.@##', '######')
    Object.assign(lift.level.exit, { x: 2, y: 1 })
    rollLootOut(lift)
    expect(where(lift)).toEqual(['2,2'])
  })

  it('a room full to the walls keeps its piece in the crate: better there than next door', () => {
    const w = drawn('#######', '#*oD..#', '#oo#.@#', '#######')
    expect(rollLootOut(w)).toBe(0)
    expect(where(w)).toEqual(['1,1'])
  })

  it('a crate already broken hides nothing', () => {
    const w = drawn('#######', '#..*..#', '#@....#', '#######')
    w.entities.find((e) => e.archetype === 'crate')!.dead = true
    expect(rollLootOut(w)).toBe(0)
  })

  it('and a second look finds nothing more to do', () => {
    const w = drawn('#######', '#.***.#', '#.....#', '#@....#', '#######')
    expect(rollLootOut(w)).toBe(3)
    expect(rollLootOut(w)).toBe(0)
  })
})

const FLOORS = [1, 2, 3, 5, 8].flatMap((floor) => Array.from({ length: 40 }, (_, i) => ({ seed: i * 7 + floor, floor })))
const made = (seed: number, floor: number): World => {
  const w = createWorld(seed, floor)
  populateWorld(w)
  setupFloor(w)
  return w
}

describe('on the floors the game makes', () => {
  it('nothing worth picking up lies in the furniture, on a wall or on the stairs', () => {
    for (const { seed, floor } of FLOORS) {
      const w = made(seed, floor)
      const label = `seed ${seed} floor ${floor}`
      expect(inFurniture(w).map((e) => e.archetype), label).toEqual([])
      const stairs = stairReservedKeys(w.level)
      for (const e of loot(w)) {
        expect(isSolidTile(w.level, Math.floor(e.pos.x), Math.floor(e.pos.y)), `${label} ${e.archetype}`).toBe(false)
        expect(stairs.has(at(w, e)), `${label} ${e.archetype}`).toBe(false)
      }
    }
  })

  it('it moves pieces and nothing else, and saved floors keep theirs where they lay', () => {
    for (const { seed, floor } of FLOORS.slice(0, 60)) {
      const w = made(seed, floor)
      // Back into the cupboards with three of them, the way they used to lie.
      const things = w.entities.filter((e) => e.archetype === 'cabinet' || e.archetype === 'crate' || e.archetype === 'bunk')
      const three = loot(w).slice(0, Math.min(3, things.length))
      three.forEach((e, i) => Object.assign(e.pos, things[i].pos))
      const saved = serializeWorld(w)
      expect(serializeWorld(deserializeWorld(saved))).toEqual(saved)
      const bones = (): string => {
        const j = JSON.parse(JSON.stringify(serializeWorld(w))) as { entities: { id: number; pos?: unknown; prevPos?: unknown }[] }
        for (const e of j.entities) {
          if (!three.some((t) => t.id === e.id)) continue
          delete e.pos
          delete e.prevPos
        }
        return JSON.stringify(j)
      }
      const before = bones()
      expect(rollLootOut(w), `seed ${seed} floor ${floor}`).toBe(three.length)
      expect(bones(), `seed ${seed} floor ${floor}`).toBe(before)
    }
  })

  it('and a player who steps beside the crate has it, without the crate', () => {
    const w = drawn('#######', '#..*..#', '#.....#', '#.....#', '#@....#', '#######')
    rollLootOut(w)
    const p = spawnPlayer(w, 0, 3.5, 4.5)
    const had = p.playerCtl!.cash
    runTicks(w, new Map([[0, { moveX: 0, moveY: -1 }]]), 30)
    expect(p.playerCtl!.cash).toBe(had + 7)
    expect(w.entities.some((e) => e.archetype === 'crate' && !e.dead)).toBe(true)
  })
})
