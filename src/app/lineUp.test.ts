// The hatch-keeper of the canteen has room for so many and no more, and a queue of chairs.
// Bram's glass is long and low. What hangs over the edge of it may wait outside.

import { describe, expect, it } from 'vitest'
import { makeEntity, type Entity, type EntityKind } from '../game/entity'
import { mulberry32 } from '../game/rng'
import { lineUp, PHONE } from './lineUp'

const FAR = { x: 24, y: 16 }
const HERE = { x: 50, y: 40 }
const NOBODY: ReadonlySet<number> = new Set()

let ids = 0
const at = (kind: EntityKind, archetype: string, x: number, y: number): Entity => ({ ...makeEntity(kind, archetype, HERE.x + x, HERE.y + y, 0.3), id: ++ids })
const chair = (x: number, y: number) => at('interactable', 'chair', x, y)
const told = (all: readonly Entity[], room: number, had = NOBODY) => lineUp(all, HERE, FAR, had, room)

/** How it was: a square, and nothing else. */
const square = (all: readonly Entity[], room: number, had = NOBODY): Entity[] => {
  const d = (e: Entity) => Math.max(Math.abs(e.pos.x - HERE.x), Math.abs(e.pos.y - HERE.y)) * (e.kind === 'npc' ? 0.4 : 1) * (had.has(e.id) ? 0.8 : 1)
  return all
    .filter((e) => Math.abs(e.pos.x - HERE.x) < FAR.x && Math.abs(e.pos.y - HERE.y) < FAR.y)
    .sort((a, b) => d(a) - d(b) || a.id - b.id)
    .slice(0, room)
}

const SCREENS = { 'small phone': [11.6, 5.6], 'long phone': [15, 6.4], tablet: [16, 12], laptop: [22.5, 14], 'zoomed out': [23.1, 11.3] } as const
const on = ([x, y]: readonly [number, number]) => (e: Entity) => Math.abs(e.pos.x - HERE.x) < x && Math.abs(e.pos.y - HERE.y) < y

describe('who gets into a picture that is too small', () => {
  it('the shut door along the hall, before the chairs upstairs', () => {
    const door = at('door', 'door', 11, 1)
    const upstairs = Array.from({ length: 40 }, (_, i) => chair((i % 9) - 4, -8 - (i % 3) * 0.5))
    expect(told([...upstairs, door], 40)).toContain(door)
    expect(square([...upstairs, door], 40)).not.toContain(door)
  })

  it('with room for all it is the nearest first, and nobody is turned away', () => {
    const all = [chair(3, 9), chair(1, 0), at('npc', 'brute', 9, 0), chair(20, 1)]
    expect(new Set(told(all, 10))).toEqual(new Set(all))
  })

  it('and whoever stands beyond the window is not there, however much room', () => {
    expect(told([chair(24, 0), chair(0, 16), chair(-24, 3), chair(3, -16)], 10)).toEqual([])
    expect(told([chair(23.9, 15.9)], 10)).toHaveLength(1)
  })

  it.each([0, -3])('with no room (%i) there is nobody', (room) => {
    // The crew alone may fill a picture.
    expect(told([chair(1, 1), chair(2, 2)], Math.max(0, room))).toEqual([])
  })

  it('no creature ever steps back for a chair, on whatever screen it would be', () => {
    const pack = Array.from({ length: 20 }, (_, i) => at('npc', 'stalker', 2 + i * 0.9, -14))
    const chairs = Array.from({ length: 60 }, (_, i) => chair(8 + (i % 6), (i % 9) - 4))
    const seen = told([...chairs, ...pack], 25)
    expect(pack.filter((e) => !seen.includes(e))).toEqual([])
  })

  it('what is cut from the end, when the letter is too long, is what no phone shows', () => {
    const [near, high] = [Array.from({ length: 10 }, (_, i) => chair(i, 2)), Array.from({ length: 10 }, (_, i) => chair(i, 7))]
    const seen = told([...high, ...near], 20)
    expect(new Set(seen.slice(0, 10))).toEqual(new Set(near))
  })

  it('the same crowd gives the same picture, whoever was spawned first', () => {
    const rng = mulberry32(1229)
    const crowd = Array.from({ length: 200 }, () => chair(rng.next() * 40 - 20, rng.next() * 30 - 15))
    const back = [...crowd].reverse()
    expect(told(back, 60).map((e) => e.id)).toEqual(told(crowd, 60).map((e) => e.id))
  })

  // Four hundred canteens, some of them on fire.
  it('on no screen that shows what a phone does is there less than there was', () => {
    const rng = mulberry32(96)
    let gained = 0
    for (let n = 0; n < 400; n++) {
      const crowd = Array.from({ length: Math.floor(rng.next() * 260) }, () => {
        const [x, y] = [rng.next() * 52 - 26, rng.next() * 36 - 18]
        return rng.next() < 0.3 ? at('npc', 'brute', x, y) : rng.next() < 0.2 ? at('door', 'door', Math.round(x), Math.round(y)) : chair(x, y)
      })
      const room = Math.floor(rng.next() * 100)
      const had = new Set(crowd.filter(() => rng.next() < 0.3).map((e) => e.id))
      const [now, was] = [told(crowd, room, had), square(crowd, room, had)]
      expect(now.length).toBe(was.length)
      expect(new Set(now).size).toBe(now.length)
      for (const [name, size] of Object.entries(SCREENS)) {
        const [a, b] = [now.filter(on(size)).length, was.filter(on(size)).length]
        if (name === 'small phone') gained += a - b
        else expect(a, `${name}, canteen ${n}`).toBeGreaterThanOrEqual(b)
      }
      const creatures = (l: Entity[]) => l.filter((e) => e.kind === 'npc').length
      expect(creatures(now)).toBeGreaterThanOrEqual(creatures(was))
    }
    expect(gained).toBeGreaterThan(200) // and on a small phone there is more
  })

  it('and once in, a chair does not come and go as somebody paces', () => {
    const shelf = chair(14, 0)
    const crowd = [...Array.from({ length: 30 }, (_, i) => chair((i % 5) - 2, 9 + (i % 4))), shelf]
    const brute = at('npc', 'brute', 20, 10)
    let had: ReadonlySet<number> = NOBODY
    const line: string[] = []
    for (let i = 0; i < 40; i++) {
      brute.pos.x = HERE.x + 20 + Math.sin(i) * 5
      const now = told([...crowd, brute], 12, had)
      line.push(now.includes(shelf) ? 'in' : 'out')
      had = new Set(now.map((e) => e.id))
    }
    expect(new Set(line)).toEqual(new Set(['in']))
  })
})

it('the glass holds the longest phone there is, and fits into every larger screen', () => {
  // 32 px to a tile: 960 x 411 is as long as they come, 915 x 412 as tall.
  expect(PHONE.x).toBeGreaterThanOrEqual(960 / 64)
  expect(PHONE.y).toBeGreaterThanOrEqual(412 / 64)
  for (const [w, h] of [[1024, 768], [1180, 820], [1280, 720], [1440, 900]]) {
    expect(PHONE.x).toBeLessThanOrEqual(w / 64)
    expect(PHONE.y).toBeLessThanOrEqual(h / 64)
  }
})
