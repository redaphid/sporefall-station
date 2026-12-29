import { describe, expect, it } from 'vitest'
import type { Entity } from '../entity'
import { isSolidTile, type Building } from '../levelgen/level'
import { levelFromJson } from '../levelgen/levelText'
import { populateWorld } from '../populate'
import { createWorld, worldFromState, type World } from '../world'
import { setupFloor } from './missions'
import { spawnObject } from './objects'

// "Burn back the Spore Node," said the board. In the middle of the room stood a crate.
// They shot the lock, the hinges and, when it would not grow, each other's opinions.

const xy = (e: Entity): [number, number] => [Math.floor(e.pos.x), Math.floor(e.pos.y)]
const goalOf = (w: World): Entity => w.byId.get(w.mission.targetEntityId!)!
const sharesItsTile = (w: World, g: Entity): string[] =>
  w.entities.filter((e) => e !== g && !e.dead && (e.kind === 'interactable' || e.pickup) && String(xy(e)) === String(xy(g))).map((e) => e.archetype)

describe('the goal\'s node grows in the open', () => {
  // The heart of the lower room is 5,6.
  const ROWS = ['##########', '#.@......#', '#........#', '####.#####', '#........#', '#........#', '#........#', '#........#', '#........#', '##########']
  const BUILDINGS: Building[] = [
    { rect: { x: 0, y: 0, w: 10, h: 4 }, rooms: [{ x: 1, y: 1, w: 8, h: 2 }], doors: [{ x: 4, y: 3 }], role: 'quarters' },
    { rect: { x: 0, y: 3, w: 10, h: 7 }, rooms: [{ x: 1, y: 4, w: 8, h: 5 }], doors: [{ x: 4, y: 3 }], role: 'reactor', objectiveRoom: { x: 1, y: 4, w: 8, h: 5 } },
  ]
  const HEART: [number, number] = [5, 6]
  const furnished = (...crates: [number, number][]): World[] =>
    Array.from({ length: 24 }, (_, seed) => {
      const w = worldFromState({ level: levelFromJson({ rows: ROWS, buildings: BUILDINGS }), seed, floor: 5 })
      for (const [x, y] of crates) spawnObject(w, 'crate', x, y)
      setupFloor(w)
      return w
    }).filter((w) => w.mission.template === 'contain')

  it('at the heart of its room, if nothing stands there', () => {
    const ws = furnished([4, 6], [5, 5])
    expect(ws.length).toBeGreaterThan(4)
    for (const w of ws) expect(xy(goalOf(w))).toEqual(HEART)
  })

  it('beside the crate that does, and the crate stays', () => {
    for (const w of furnished(HEART)) {
      expect(xy(goalOf(w))).toEqual([5, 7])
      expect(sharesItsTile(w, goalOf(w))).toEqual([])
      expect(w.entities.filter((e) => e.archetype === 'crate').map(xy)).toEqual([HEART])
    }
  })

  it('past a row of them, but not where it would shut somebody in', () => {
    // The tile below the heart is the only way to the corner behind the lockers.
    for (const w of furnished(HEART, [5, 8], [6, 6], [7, 6], [8, 6])) expect(xy(goalOf(w))).not.toEqual([5, 7])
  })

  it('two steps off, with a crate on every side of the first', () => {
    for (const w of furnished(HEART, [5, 7], [6, 6], [4, 6], [5, 5])) {
      expect(sharesItsTile(w, goalOf(w))).toEqual([])
      expect(xy(goalOf(w))).toEqual([5, 8])
    }
  })

  it('with one tile left that is in somebody\'s way, on that one, sooner than in the crate', () => {
    const all: [number, number][] = []
    for (let y = 4; y <= 8; y++) for (let x = 1; x <= 8; x++) if (x !== 4 || y > 5) all.push([x, y])
    for (const w of furnished(...all)) expect(xy(goalOf(w))).toEqual([4, 5])
  })

  it('and never right before the door', () => {
    const all: [number, number][] = []
    for (let y = 4; y <= 8; y++) for (let x = 1; x <= 8; x++) if (y > 5 || x > 5) all.push([x, y])
    for (const w of furnished(...all)) {
      expect(sharesItsTile(w, goalOf(w))).toEqual([])
      expect(xy(goalOf(w))).not.toEqual([4, 4])
    }
  })

  it('a room full to the walls has it in the crate after all: there is a goal on every floor', () => {
    const all: [number, number][] = []
    for (let y = 4; y <= 8; y++) for (let x = 1; x <= 8; x++) all.push([x, y])
    for (const w of furnished(...all)) expect(xy(goalOf(w))).toEqual(HEART)
  })
})

describe('on the floors the game makes', () => {
  // Where it used to grow in a crate or a chair, and as many where it never did.
  const ONCE = [[4, 8], [17, 8], [73, 7], [75, 8], [106, 7], [137, 5], [141, 6], [150, 6], [162, 8], [168, 7], [172, 5], [192, 7]]
  const made = (seed: number, floor: number): World => {
    const w = createWorld(seed, floor)
    populateWorld(w)
    setupFloor(w)
    return w
  }

  it('it shares its tile with nothing, inside the room it is said to be in', () => {
    let nodes = 0
    for (const [seed, floor] of [...ONCE, ...Array.from({ length: 80 }, (_, i) => [i + 1, 5 + (i % 4)])]) {
      const w = made(seed, floor)
      const g = goalOf(w)
      if (w.mission.template !== 'contain') continue
      nodes++
      const [x, y] = xy(g)
      const label = `seed ${seed} floor ${floor}`
      expect(sharesItsTile(w, g).filter((a) => !a.startsWith('pickup') && !a.startsWith('mod')), label).toEqual([])
      expect(isSolidTile(w.level, x, y), label).toBe(false)
      const { rect } = w.level.buildings[w.mission.targetBuilding!]
      expect(x > rect.x && x < rect.x + rect.w - 1 && y > rect.y && y < rect.y + rect.h - 1, label).toBe(true)
    }
    expect(nodes).toBeGreaterThan(40)
  })
})
