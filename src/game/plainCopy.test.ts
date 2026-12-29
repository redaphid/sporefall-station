// Every second somebody copied the whole station out by hand and read it back aloud to
// be sure. The copy was always right. It is now only right.

import { readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { loadFixture } from './fixtures'
import { plainCopy } from './plainCopy'
import { spawnPlayer } from './player'
import { populateWorld } from './populate'
import { mulberry32 } from './rng'
import { serializeWorld } from './serialize'
import { runTicks } from './testkit'
import { emptyInput, type InputCmd } from './types'
import { createWorld, type World } from './world'

const spoken = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

/** Same things, same keys, same order: as text and as objects. */
const same = (v: unknown): void => {
  const copy = plainCopy(v)
  expect(JSON.stringify(copy)).toBe(JSON.stringify(v))
  expect(copy).toStrictEqual(spoken(v))
}

const everyObject = (v: unknown, seen = new Set<object>()): Set<object> => {
  if (typeof v !== 'object' || v === null || seen.has(v)) return seen
  seen.add(v)
  for (const x of Object.values(v)) everyObject(x, seen)
  return seen
}

/** Everything in a world that a copy of it takes along. */
const partsOf = (w: World): unknown[] => [w.entities, w.events, w.annotations, w.director ?? null, w.groups ?? null, w.aside ?? null, w.satOut ?? null, w.calm ?? null]

describe('a copy of a station', () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8])('is the one JSON gave, all through a fight on floor %i', (floor) => {
    const w = createWorld(41 + floor, floor)
    populateWorld(w)
    const me = spawnPlayer(w, 0, w.level.spawn.x + 0.5, w.level.spawn.y + 0.5)
    delete w.calm
    const dice = mulberry32(floor)
    let cmd: InputCmd = emptyInput()
    for (let t = 0; t < 360; t++) {
      if (t % 12 === 0) cmd = { ...emptyInput(), moveX: dice.next() * 2 - 1, moveY: dice.next() * 2 - 1, aimX: dice.next() * 2 - 1, aimY: dice.next() * 2 - 1, attack: dice.next() < 0.6, roll: dice.next() < 0.1, interact: dice.next() < 0.3 }
      me.health!.hp = me.health!.max
      runTicks(w, new Map([[0, { ...cmd, seq: t + 1 }]]), 1)
      if (t % 20 === 0) for (const part of partsOf(w)) same(part)
    }
    expect(w.entities.length).toBeGreaterThan(20)
  })

  it('is the one JSON gave for every station we keep', () => {
    const names = readdirSync(new URL('./__fixtures__', import.meta.url)).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5))
    let worlds = 0
    for (const name of names) {
      let w: World
      try {
        w = loadFixture(name)
      } catch {
        continue // a recording, not a station
      }
      worlds++
      for (const part of partsOf(w)) same(part)
      expect(serializeWorld(w).entities).toStrictEqual(spoken(w.entities))
    }
    expect(worlds).toBeGreaterThan(20)
  })

  it('shares nothing with it: what happens to one does not happen to the other', () => {
    const w = createWorld(7, 3)
    populateWorld(w)
    const kept = serializeWorld(w)
    const mine = everyObject(w.entities)
    for (const o of everyObject(kept.entities)) expect(mine.has(o)).toBe(false)
  })
})

describe('a copy of anything odd', () => {
  it.each<[string, unknown]>([
    ['nothing at all', { a: undefined, b: null, c: [undefined, null] }],
    ['numbers JSON has no word for', { a: NaN, b: Infinity, c: -Infinity, d: [NaN], e: -0 }],
    ['numbers at the edge', [0.1 + 0.2, Number.MAX_VALUE, Number.MIN_VALUE, 2 ** 53 + 2, 1e21, -1e-7]],
    ['a function where a value should be', { a: () => 1, b: [() => 1], c: Symbol('x'), d: 1 }],
    ['a list with holes', [1, , 3] as unknown[]], // eslint-disable-line no-sparse-arrays
    ['keys that are numbers', { 10: 'b', 2: 'a', z: 1, '-1': 0 }],
    ['empty things', { a: {}, b: [], c: '', d: [[], {}] }],
    ['words with everything in them', { 'a"b\\': '\u2028\n\t"\\é🛰️', '': 1 }],
    ['what a thing has from elsewhere', Object.create({ inherited: 1 }, { own: { value: 2, enumerable: true }, hidden: { value: 3 } })],
    ['a deep nest', Array.from({ length: 200 }).reduce<unknown>((x) => ({ x: [x] }), 1)],
  ])('%s', (_, v) => same(v))

  it('one thing held twice becomes two, as it did', () => {
    const one = { hp: 3 }
    const v = { a: one, b: one, c: [one, one] }
    same(v)
    const copy = plainCopy(v)
    expect(new Set([copy.a, copy.b, ...copy.c, one]).size).toBe(5)
  })

  it('leaves no minus nought behind', () => {
    expect(Object.is(plainCopy({ a: -0 }).a, 0)).toBe(true)
  })

  it('keeps no key for what is not there', () => {
    expect(Object.keys(plainCopy({ a: undefined, b: 1 }))).toEqual(['b'])
  })

  it('takes no parentage from a link somebody made', () => {
    const copy = plainCopy(JSON.parse('{"id":1,"__proto__":{"health":{"hp":9999}}}') as Record<string, unknown>)
    expect(copy).toStrictEqual({ id: 1 })
    expect(copy.health).toBeUndefined()
    expect(Object.getPrototypeOf(copy)).toBe(Object.prototype)
  })

  it('says so when it cannot, as JSON does', () => {
    expect(() => plainCopy({ a: 1n })).toThrow(TypeError)
    const round: Record<string, unknown> = {}
    round.round = round
    expect(() => plainCopy(round)).toThrow(/circular/)
    expect(() => plainCopy({ a: [round, round] })).toThrow(/circular/)
  })
})
